// What the page of a deposited brief knows (T-197): which brief is open, what the engine read of it (`briefs.page`, kept on screen while a read is under way, marked old
// when one fails), the file chosen and the files read (`briefs.pageFile`, each kept by its path), the folded card and the menus that are open, the confirmation a gesture asks
// first (remove the brief, tick or clear an option), and what the last gesture said. No Herdr in it: the engine is reached through `Reader`, so a test drives it with stand-ins.
// Rules it keeps: **a refresh keeps the file chosen** and the files already read (a file is read again only when its weight changed); **the next preparation is opened only when
// the host still offers it** (the engine reads the ticket first); **an option is applied ticket by ticket, one at a time, after a « Oui »**, and a ticket the host refuses says its
// own sentence without undoing the others; **a « Non » sends nothing**; the host's sentence of a refusal is shown as it came.
import type { BriefPage, BriefPageFileRead, DepositedBrief, PrepareResult } from "../../engine/contract.ts";
import { PAGE_OPTIONS, type PageOption } from "../../../../shared/src/console-engine/brief-page.ts";
import { Writes } from "../engine/writes.ts";
import { arrived, missed, valueOf, type Loadable } from "../state/loadable.ts";
import { WORDS } from "../words.ts";
import type { Reader, ShellStore } from "./shell-store.ts";

const READ_EVERY_MS = 8_000;
/** The folded cards of the 960 px band: one open at a time. */
export type CardId = "tickets" | "options" | "versions";
export type OpenBrief = { host: string; set: string; entry: string };
/** What a gesture asks first. */
export type Confirm =
  | { kind: "remove"; phase: "asking" | "sending" }
  | { kind: "option"; option: PageOption; on: boolean; tickets: string[]; version: number | null; phase: "asking" | "sending" };
/** What the last gesture of the card said: a line each (ticket by ticket for an option). */
export type Said = { card: CardId | "page"; lines: { text: string; ok: boolean }[] } | null;

const PREFIX = "brief:";
const failure = (error: unknown): string => (error instanceof Error ? error.message : WORDS.briefs.readFailed);

/** The shared page key of a brief page (`next.page`): `brief:<set>/<entry>`. */
export const pageKeyOf = (set: string, entry: string): string => `${PREFIX}${set}/${entry}`;
/** The brief a kept page key names; null for any other value (the names are those of a set's root: no `..`, no `.forge`). */
export function parsePageKey(value: unknown): { set: string; entry: string } | null {
  if (typeof value !== "string" || !value.startsWith(PREFIX) || value.length > 400) return null;
  const rest = value.slice(PREFIX.length);
  const cut = rest.indexOf("/");
  if (cut <= 0) return null;
  const set = rest.slice(0, cut), entry = rest.slice(cut + 1);
  const bad = (n: string) => n === "" || n === "." || n === ".." || n.startsWith(".") || n.includes("/") || n.includes("\\") || n.includes("\u0000");
  return bad(set) || bad(entry) ? null : { set, entry };
}

export class BriefPageStore {
  open: OpenBrief | null = null;
  card: CardId | null = null;
  fileMenu = false;
  plusMenu = false;
  /** The cursor of the open list (the files, or « Plus »). */
  menuIndex = 0;
  confirm: Confirm | null = null;
  /** The gesture under way: the buttons wait for its issue. */
  busy: "prepare" | "option" | "remove" | "request" | "withdraw" | null = null;
  /** T-214: the human's word for the Pilot (what the field holds; one line, cleaned and bounded by the engine and the host). */
  note = "";
  /** T-214: the options ticked for the tickets to create; they are written with the request, and only if the human touched a box (the console cannot read what a `forge briefs push` left). */
  ticked: PageOption[] = [];
  private touched = false;
  /** T-214: a request was sent from this screen for this brief; the options written with it. */
  sent = false;
  posed = false;
  /** T-214: the folded tickets card (960 px) opens by itself until the human picks a card or a menu. */
  autoCard = true;
  /** The card the page shows folded open (the model's `card`, set by the screen at each draw): what the chip of an automatically opened card closes. */
  shownCard: CardId | null = null;
  said: Said = null;
  /** The host's sentence when it refused the removal. */
  refusal: string | null = null;

  private page: Loadable<BriefPage> = { phase: "loading" };
  private chosen: string | null = null;
  private files = new Map<string, Loadable<BriefPageFileRead>>();
  private fileReading = new Set<string>();
  private readingPage = false;
  private readAt = -Infinity;
  private writes = new Writes();
  private shell: ShellStore;
  private read: Reader;
  private write: Reader;
  private now: () => number;
  private changed: () => void;
  private keep: (key: string | null) => void;
  private leave: () => void;

  constructor(shell: ShellStore, read: Reader, write: Reader, now: () => number, changed: () => void, keep: (key: string | null) => void, leave: () => void = () => {}) {
    this.shell = shell; this.read = read; this.write = write; this.now = now; this.changed = changed; this.keep = keep; this.leave = leave;
  }

  // ---- what is shown -------------------------------------------------------------------------------------------------------------

  /** The page as the engine gave it (old while a read fails). */
  get loaded(): Loadable<BriefPage> { return this.page; }

  /** The files read, by path. */
  fileRead(path: string): Loadable<BriefPageFileRead> | undefined { return this.files.get(path); }

  /** The file shown: the human's choice when the brief still has it, else the main text, else the first file. */
  get shown(): string | null {
    const page = valueOf(this.page);
    if (page === undefined) return this.chosen;
    if (this.chosen !== null && page.files.some((f) => f.path === this.chosen)) return this.chosen;
    return page.main !== null && page.files.some((f) => f.path === page.main) ? page.main : page.files[0]?.path ?? null;
  }

  // ---- entering and leaving ------------------------------------------------------------------------------------------------------

  /** A line of « Déposés » opens the page: the page of another brief is emptied (nothing of it is shown under the new title). */
  openBrief(host: string, set: string, entry: string): void {
    const same = this.open !== null && this.open.host === host && this.open.set === set && this.open.entry === entry;
    this.open = { host, set, entry };
    if (!same) { this.note = ""; this.ticked = []; this.touched = false; this.sent = false; this.posed = false; this.autoCard = true; this.page = { phase: "loading" }; this.chosen = null; this.files.clear(); this.fileReading.clear(); this.said = null; this.refusal = null; this.confirm = null; this.busy = null; }
    this.closeMenus();
    // `closeMenus` ends the automatic opening; a brief just opened starts with it.
    if (!same) this.autoCard = true;
    this.keep(pageKeyOf(set, entry));
    this.changed();
    void this.refresh(true);
  }

  /** « Retour »: to the list of briefs. */
  close(): void {
    if (this.open === null) return;
    this.open = null; this.confirm = null; this.said = null; this.refusal = null; this.closeMenus();
    this.keep(null);
    this.changed();
    this.leave();
  }

  /** The console closed on a brief's page: it opens again as if it had just been opened (the host is the one shown). */
  restore(set: string, entry: string): void {
    const host = this.shell.host;
    if (host !== null) this.openBrief(host, set, entry);
    else this.pending = { set, entry };
  }
  private pending: { set: string; entry: string } | null = null;

  closeMenus(): void { this.card = null; this.fileMenu = false; this.plusMenu = false; this.autoCard = false; }

  toggleCard(id: CardId): void { const open = (this.card ?? (this.autoCard ? this.shownCard : null)) === id; this.closeMenus(); this.card = open ? null : id; this.changed(); }
  toggleFileMenu(current: number): void { const open = this.fileMenu; this.closeMenus(); this.fileMenu = !open; this.menuIndex = current; this.changed(); }
  togglePlus(): void { const open = this.plusMenu; this.closeMenus(); this.plusMenu = !open; this.menuIndex = 0; this.changed(); }

  /** A file chosen in the list: it is read when not read yet. */
  chooseFile(path: string): void {
    this.chosen = path;
    this.fileMenu = false;
    this.changed();
    void this.readFile();
  }

  // ---- reading -------------------------------------------------------------------------------------------------------------------

  /** One turn of the timer: the page is read again when it is due (the shown file and the cards keep their place while it is). */
  tick(): void {
    if (this.open === null) {
      if (this.pending !== null && this.shell.host !== null) { const p = this.pending; this.pending = null; this.openBrief(this.shell.host, p.set, p.entry); }
      return;
    }
    // The rail now shows another host: the page of the earlier one is left.
    if (this.shell.host !== null && this.shell.host !== this.open.host) return this.close();
    void this.refresh(false);
  }

  async refresh(force: boolean): Promise<void> {
    const o = this.open;
    if (o === null || this.readingPage) return;
    if (!force && this.now() - this.readAt < READ_EVERY_MS) return;
    this.readingPage = true;
    this.readAt = this.now();
    try {
      const reply = await this.read("briefs.page", { host: o.host, set: o.set, entry: o.entry });
      if (!this.isOpen(o)) return;
      this.page = "data" in reply ? arrived(reply.data as BriefPage) : missed(this.page.phase === "loading" ? undefined : this.page, reply.error.message);
    } catch (error) {
      if (!this.isOpen(o)) return;
      this.page = missed(this.page.phase === "loading" ? undefined : this.page, failure(error));
    } finally {
      this.readingPage = false;
    }
    this.changed();
    void this.readFile();
  }

  private isOpen(o: OpenBrief): boolean { return this.open !== null && this.open.host === o.host && this.open.set === o.set && this.open.entry === o.entry; }

  /** The shown file, read when it was not, or again when its weight changed since (the brief was changed on the host). */
  private async readFile(): Promise<void> {
    const o = this.open, path = this.shown, page = valueOf(this.page);
    if (o === null || path === null || page === undefined || this.fileReading.has(path)) return;
    const have = this.files.get(path);
    const info = page.files.find((f) => f.path === path);
    if (have?.phase === "ready" && !have.stale && have.value.bytes === info?.bytes) return;
    this.fileReading.add(path);
    try {
      const reply = await this.read("briefs.pageFile", { host: o.host, set: o.set, entry: o.entry, path });
      if (!this.isOpen(o)) return;
      this.files.set(path, "data" in reply ? arrived(reply.data as BriefPageFileRead) : missed(have, reply.error.message));
    } catch (error) {
      if (!this.isOpen(o)) return;
      this.files.set(path, missed(have, failure(error)));
    } finally {
      this.fileReading.delete(path);
    }
    this.changed();
  }

  // ---- « Créer les tickets » (T-214) --------------------------------------------------------------------------------------------

  /** Whether the card offers the request now: a brief without ticket (and none the host could not read) on a host that takes the request, with none queued or running. */
  get canRequest(): boolean {
    const page = valueOf(this.page);
    if (page === undefined || page.request === undefined || !page.request.supported || page.tickets.length > 0 || page.unread > 0) return false;
    return page.request.view.state === "none" || page.request.view.state === "done";
  }

  /** The field of the word: what is typed is kept as it is (the engine cleans and refuses above 300). Nothing is sent. */
  setNote(text: string): void { this.note = text; this.changed(); }

  /** A box ticked or cleared before the creation: kept here, written with the request. Nothing is sent. */
  tickOption(option: PageOption): void {
    if (!this.canRequest || this.busy !== null || !(PAGE_OPTIONS as readonly string[]).includes(option)) return;
    this.ticked = PAGE_OPTIONS.filter((o) => (o === option ? !this.ticked.includes(o) : this.ticked.includes(o)));
    this.touched = true;
    this.changed();
  }

  /**
   * « Créer les tickets »: one request, from the click. A second click while one is under way, or while a request is queued or running, sends nothing. The ticked options are written
   * first by the engine and a failed write stops the gesture; a request whose outcome is unknown is read back before any other goes.
   */
  async requestTickets(): Promise<void> {
    const o = this.open;
    if (o === null || this.busy !== null || !this.canRequest) return;
    this.busy = "request";
    this.said = null;
    this.changed();
    // A request that ended earlier (`done`) still reads « done » after a click that never arrived: the date of the one read before tells them apart.
    const before = valueOf(this.page)?.request?.view;
    const earlier = before?.state === "done" ? before.at : undefined;
    try {
      const note = this.note.trim();
      const outcome = await this.writes.send({
        send: () => this.write("briefs.requestTickets", { host: o.host, set: o.set, entry: o.entry, ...(note === "" ? {} : { note }), ...(this.touched ? { options: [...this.ticked] } : {}) }),
        // Read back from the host: a request now queued, running or done is what the click did.
        settle: async () => {
          const again = await this.readPage(o);
          if (again?.request === undefined || again.request.view.state === "unread") return null;
          const view = again.request.view;
          return view.state === "none" ? false : view.state === "done" && earlier !== undefined ? view.at !== earlier : true;
        },
      });
      const w = WORDS.briefs.page.request;
      if (outcome.kind === "done") {
        this.sent = true; this.posed = this.touched && this.ticked.length > 0; this.note = "";
        this.say("tickets", [{ text: w.sentOk, ok: true }]);
      } else this.sayOutcome("tickets", outcome);
      await this.refresh(true);
    } finally {
      this.busy = null;
      this.changed();
    }
  }

  /** « Retirer la demande »: only a request still queued; the host says `already begun` otherwise, in its own sentence. */
  async withdraw(): Promise<void> {
    const o = this.open, page = valueOf(this.page);
    if (o === null || page === undefined || this.busy !== null || page.request?.view.state !== "queued") return;
    this.busy = "withdraw";
    this.said = null;
    this.changed();
    try {
      const outcome = await this.writes.send({
        send: () => this.write("briefs.requestWithdraw", { host: o.host, set: o.set, entry: o.entry }),
        settle: async () => {
          const again = await this.readPage(o);
          if (again?.request === undefined || again.request.view.state === "unread") return null;
          return again.request.view.state !== "queued";
        },
      });
      if (outcome.kind === "done") this.say("tickets", [{ text: WORDS.briefs.page.request.withdrawn, ok: true }]);
      else this.sayOutcome("tickets", outcome);
      await this.refresh(true);
    } finally {
      this.busy = null;
      this.changed();
    }
  }

  // ---- « Ouvrir la préparation du suivant » -------------------------------------------------------------------------------------

  /** Opens the preparation of the ticket the page named as next, if the host still offers it (the engine reads the ticket first and sends nothing otherwise). */
  async prepareNext(): Promise<void> {
    const o = this.open, page = valueOf(this.page);
    if (o === null || page === undefined || this.busy !== null || page.next.state !== "ready") return;
    const key = page.next.key;
    this.busy = "prepare";
    this.said = null;
    this.changed();
    try {
      const outcome = await this.writes.send({
        send: () => this.write("tickets.prepare", { host: o.host, issueKey: key }),
        settle: async () => {
          const again = await this.readPage(o);
          const t = again?.tickets.find((x) => x.key === key);
          return t === undefined ? null : t.preparing !== null;
        },
      });
      const w = WORDS.briefs.page.tickets;
      if (outcome.kind === "done") {
        const r = (outcome.reply as { data: PrepareResult }).data;
        this.say("tickets", [{ text: r.already ? w.already(key) : w.opened(key), ok: true }, ...(r.pilot === "not told" ? [{ text: w.notTold, ok: false }] : [])]);
      } else this.sayOutcome("tickets", outcome);
      await this.refresh(true);
    } finally {
      this.busy = null;
      this.changed();
    }
  }

  private async readPage(o: OpenBrief): Promise<BriefPage | null> {
    try {
      const reply = await this.read("briefs.page", { host: o.host, set: o.set, entry: o.entry });
      return "data" in reply ? (reply.data as BriefPage) : null;
    } catch { return null; }
  }

  private say(card: CardId | "page", lines: { text: string; ok: boolean }[]): void { this.said = { card, lines }; }

  private sayOutcome(card: CardId | "page", outcome: Awaited<ReturnType<Writes["send"]>>): void {
    switch (outcome.kind) {
      case "refused": return this.say(card, [{ text: outcome.message, ok: false }]);
      case "unknown": return this.say(card, [{ text: WORDS.briefs.page.options.unknown, ok: false }]);
      case "busy": return this.say(card, [{ text: WORDS.gesture.busy, ok: false }]);
      case "settled": return this.say(card, [{ text: outcome.happened ? WORDS.gesture.settledYes : WORDS.gesture.settledNo, ok: outcome.happened }]);
      case "done": return;
    }
  }

  // ---- the options -----------------------------------------------------------------------------------------------------------------

  /** A box of the options card pressed: a confirmation that names the tickets touched. It sends nothing. */
  askOption(option: PageOption, on: boolean): void {
    const page = valueOf(this.page);
    if (page === undefined || this.busy !== null || page.options.state !== "ready") return;
    const box = page.options.options[option];
    const tickets = on ? box.off : box.on;
    if (tickets.length === 0) return;
    this.closeMenus();
    this.said = null;
    this.confirm = { kind: "option", option, on, tickets: [...tickets], version: page.version, phase: "asking" };
    this.changed();
  }

  askRemove(): void {
    const page = valueOf(this.page);
    if (page === undefined || page.removable !== true || this.busy !== null) return;
    this.closeMenus();
    this.refusal = null;
    this.confirm = { kind: "remove", phase: "asking" };
    this.changed();
  }

  /** « Non »: nothing is sent. */
  decline(): void {
    if (this.confirm === null || this.confirm.phase !== "asking") return;
    this.confirm = null;
    this.changed();
  }

  /** « Oui »: the gesture is sent. */
  async accept(): Promise<void> {
    const c = this.confirm;
    if (c === null || c.phase !== "asking" || this.busy !== null) return;
    c.phase = "sending";
    this.busy = c.kind === "remove" ? "remove" : "option";
    this.changed();
    try {
      if (c.kind === "remove") await this.remove();
      else await this.applyOption(c);
    } finally {
      this.confirm = null;
      this.busy = null;
      this.changed();
    }
  }

  /** One ticket at a time; an unknown outcome stops the rest; the page is read again after. */
  private async applyOption(c: Extract<Confirm, { kind: "option" }>): Promise<void> {
    const o = this.open;
    if (o === null) return;
    const w = WORDS.briefs.page.options;
    const lines: { text: string; ok: boolean }[] = [];
    let done = 0;
    for (const key of c.tickets) {
      if (!this.isOpen(o)) break;
      const outcome = await this.writes.send({
        send: () => this.write("plan.option", { host: o.host, issueKey: key, option: c.option, on: c.on }),
        settle: async () => {
          const again = await this.readPage(o);
          const t = again?.tickets.find((x) => x.key === key);
          return t === undefined || t.options === null ? null : t.options.includes(c.option) === c.on;
        },
      });
      if (outcome.kind === "done") { done++; continue; }
      if (outcome.kind === "refused") { lines.push({ text: w.refused(key, outcome.message), ok: false }); continue; }
      if (outcome.kind === "settled") { if (outcome.happened) done++; else lines.push({ text: w.refused(key, WORDS.gesture.settledNo), ok: false }); break; }
      lines.push({ text: outcome.kind === "unknown" ? w.unknown : WORDS.gesture.busy, ok: false });
      break;
    }
    if (done > 0) lines.unshift({ text: w.done(done), ok: true });
    this.say("options", lines);
    await this.refresh(true);
  }

  private async remove(): Promise<void> {
    const o = this.open;
    if (o === null) return;
    const outcome = await this.writes.send({
      send: () => this.write("briefs.remove", { host: o.host, set: o.set, brief: o.entry }),
      // Read back from the host's list: the brief is gone (true) or still there (false).
      settle: async () => {
        try {
          const reply = await this.read("briefs.deposited", { host: o.host });
          if (!("data" in reply)) return null;
          const entries = (reply.data as { entries: DepositedBrief[] }).entries;
          return !entries.some((e) => e.set === o.set && e.name === o.entry);
        } catch { return null; }
      },
    });
    if (outcome.kind === "done" || (outcome.kind === "settled" && outcome.happened)) {
      this.open = null; this.keep(null); this.closeMenus();
      this.leave();
      return;
    }
    this.refusal = outcome.kind === "refused" ? outcome.message : outcome.kind === "settled" ? WORDS.gesture.settledNo : outcome.kind === "busy" ? WORDS.gesture.busy : WORDS.briefs.page.confirmRemove.unknown;
  }
}
