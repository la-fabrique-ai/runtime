// What the page of a ticket knows: which ticket is open and which tab, what the engine read of it (the detail, kept on screen while a read is
// under way, marked old when one fails), the « Plus » menu and the priority list (open or not, the cursor), the panel of a gesture that asks
// first (cancel, pass now, wait, approve alone, change the version, decide the brief, withdraw, replace), and the Pilot's panel. No Herdr here:
// the engine is reached through `Reader` and `Writer`, so a test drives it with stand-ins. What is kept between pages goes out through `keep`.
import type { IssueDetail, IssueSummary, TicketOption } from "../../engine/contract.ts";
import { Writes } from "../engine/writes.ts";
import { arrived, missed, valueOf, type Loadable } from "../state/loadable.ts";
import { isTab, openingTab, tabLine, type Tab } from "../ticket/tabs.ts";
import { waitsOf } from "../ticket/waits.ts";
import { plusEntries, type PlusEntry, type PlusKind } from "../ticket/plus.ts";
import { stageOf, stateOf } from "../../../../shared/src/console-engine/ticket-state.ts";
import { WORDS } from "../words.ts";
import type { Reader, ShellStore } from "./shell-store.ts";
import { rowId } from "../you/rows.ts";

/** What a panel asks first: a line of « Plus », or the cancel of one sub-task. */
export type GestureKind = PlusKind | "cancel-subtask" | "unwait" | "chain";
export type Built = { action: string; payload: Record<string, unknown>; happened: (detail: IssueDetail) => boolean; done: string;
  /** T-247.3: for a gesture whose result is certain once the host said yes (a comment, a pause or resume, an answer): the page's reading with that result, shown at the return of the write when the reply carries no reading; the reading behind confirms or corrects it. */
  certain?: (detail: IssueDetail) => IssueDetail };
export const TICKET_NOTICE = "ticket-gesture";
const DETAIL_EVERY_MS = 6_000;
/** T-247.2: a reading of the ticket is « fresh » for a gesture, and not read again before it, when it is this young (and was started after the ticket's last gesture ended). */
export const FRESH_MS = 5_000;

export type Choice = { id: string; label: string };
/** A gesture that asks first: what it says, what it lets choose, whether it takes a text, and where it stands. */
export type Panel = {
  kind: GestureKind;
  /** The sub-task a « cancel-subtask » panel is about. */
  subtask?: string;
  title: string;
  lines: string[];
  choices: Choice[];
  chosen: string | null;
  text: boolean;
  yes: string;
  phase: "asking" | "reading" | "sending";
  /** The versions the host offered a change on when the panel opened: the change goes with the one named, and nothing is sent if the host offers another now. */
  versions: Partial<Record<"spec" | "split", number>>;
};
export type Kept = { ticket: Record<string, string>; tabs: Record<string, string>; pilot: { open: boolean; host: string | null; ticket: string | null } };
export type Keep = (kept: Kept) => void;

const failure = (error: unknown): string => (error instanceof Error ? error.message : "Lecture impossible.");
const asRecord = (value: unknown): Record<string, string> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([k, v]) => typeof v === "string" && k.length <= 80 && v.length <= 80)) as Record<string, string>;
};

export class TicketStore {
  /** The ticket the page shows; null: the page is « À vous ». */
  open: { host: string; key: string } | null = null;
  private tabs: Record<string, string>;
  /** The tab each ticket shows in this visit: the link's, the one the human chose, or the one the page opened on (T-226). Not kept from one visit to the next. */
  private shown = new Map<string, Tab>();
  /** The tickets whose opening tab is settled for this visit: it is settled once, when the detail arrives, never while drawing. */
  private settled = new Set<string>();
  private lastTicket: Record<string, string>;
  plusOpen = false;
  plusIndex = 0;
  priorityOpen = false;
  priorityIndex = 0;
  /** The « ⋯ » menu of a sub-task (T-228.2): the sub-task it is open on, and the line under the cursor. */
  subtaskMenu: { id: string; index: number } | null = null;
  panel: Panel | null = null;
  pilot: { open: boolean; host: string | null; ticket: string | null };
  /** The gesture under way (a priority too): the buttons wait for its issue. */
  busy: string | null = null;
  /** `at`: when the reading arrived; `from`: when it started (a reading that started before the last gesture of the ticket ended is not fresh). */
  private details = new Map<string, { loadable: Loadable<IssueDetail>; at: number; from: number; shown?: true }>();
  /** When the last write of each ticket ended: a reading started before it does not say what the write did. */
  private wrote = new Map<string, number>();
  private reading = new Map<string, Promise<void>>();
  /** T-248.2: the tickets whose last gesture the host wrote while the Pilot could not be told (`pilot-not-told` in the reply): the page says it in one line. The gesture is done; this is no error. */
  private untold = new Set<string>();
  /** The tickets whose last read the host answered « not found » to: only that says the ticket is missing. */
  private unknown = new Set<string>();
  readonly writes = new Writes();
  /** What a panel read from the host before its gesture (the effect of « faire passer »): kept for the confirmation. */
  private passRead: { host: string; key: string } | null = null;

  private shell: ShellStore;
  private read: Reader;
  private write: Reader;
  private now: () => number;
  readonly changed: () => void;
  private keep: Keep;
  readonly notice: (text: string, tone: "info" | "warning") => void;

  constructor(shell: ShellStore, read: Reader, write: Reader, now: () => number, changed: () => void, kept: unknown, keep: Keep, notice: (text: string, tone: "info" | "warning") => void) {
    this.shell = shell; this.read = read; this.write = write; this.now = now; this.changed = changed; this.keep = keep; this.notice = notice;
    const k = (typeof kept === "object" && kept !== null ? kept : {}) as Partial<Record<keyof Kept, unknown>>;
    this.lastTicket = asRecord(k.ticket);
    this.tabs = asRecord(k.tabs);
    const p = (typeof k.pilot === "object" && k.pilot !== null ? k.pilot : {}) as { open?: unknown; host?: unknown; ticket?: unknown };
    this.pilot = { open: p.open === true, host: typeof p.host === "string" ? p.host : null, ticket: typeof p.ticket === "string" ? p.ticket : null };
  }

  private persist(): void { this.keep({ ticket: this.lastTicket, tabs: this.tabs, pilot: this.pilot }); }

  /** The last ticket opened on this host, if one was kept: the menu names it. */
  lastOf(host: string | null): string | null { return host === null ? null : this.lastTicket[host] ?? null; }

  get tab(): Tab {
    const o = this.open;
    const kept = o === null ? undefined : this.tabs[rowId(o.host, o.key)];
    const now = o === null ? undefined : this.shown.get(rowId(o.host, o.key));
    return now ?? (isTab(kept) ? kept : "follow");
  }

  /**
   * The page opens on what waits: the first yellow tab of the line, else the tab kept from an earlier visit, else « Suivi »; a link that names a tab wins.
   * Settled once per visit, when the detail first arrives (the line needs it); the human's own click is never taken back.
   */
  private settle(): void {
    const o = this.open;
    if (o === null) return;
    const id = rowId(o.host, o.key);
    if (this.settled.has(id) || valueOf(this.details.get(id)?.loadable) === undefined) return;
    this.settled.add(id);
    if (this.shown.has(id)) return;
    const kept = this.tabs[id];
    this.shown.set(id, openingTab(tabLine(this.summary(), valueOf(this.details.get(id)?.loadable)), kept));
  }

  setTab(tab: Tab): void {
    const o = this.open;
    if (o === null) return;
    this.tabs[rowId(o.host, o.key)] = tab;
    this.shown.set(rowId(o.host, o.key), tab);
    this.settled.add(rowId(o.host, o.key));
    this.persist();
    this.changed();
  }

  /** Opens the ticket; `tab` (one of the page's) is set in the same render. Without it, the tab the ticket last had. */
  openTicket(host: string, key: string, tab?: Tab): void {
    this.open = { host, key };
    const id = rowId(host, key);
    // A new visit: the opening tab is worked out again; a link that names a tab sets it now and wins.
    this.shown.delete(id); this.settled.delete(id);
    if (tab !== undefined && isTab(tab)) { this.tabs[id] = tab; this.shown.set(id, tab); this.settled.add(id); }
    this.lastTicket[host] = key;
    this.closeMenus();
    this.panel = null;
    this.persist();
    this.changed();
    void this.readDetail(true);
  }

  /** Back to « À vous »; the ticket stays the last one opened. */
  close(): void { this.open = null; this.shown.clear(); this.settled.clear(); this.closeMenus(); this.panel = null; this.changed(); }

  /** Whether the ticket shown is still `o`: a gesture started for it is not sent once the screen shows another. */
  private is(o: { host: string; key: string }): boolean { return this.open !== null && this.open.host === o.host && this.open.key === o.key; }

  /** What closes the approval menu (the chain's, `store/chain-store.ts`): the page keeps one menu open. */
  onCloseChainMenu: (() => void) | null = null;

  closeMenus(): void { this.plusOpen = false; this.priorityOpen = false; this.subtaskMenu = null; this.onCloseChainMenu?.(); }

  // ---- what is read -------------------------------------------------------------------------------------------------------------

  summary(): IssueSummary | undefined {
    const o = this.open;
    if (o === null) return undefined;
    const list = this.shell.issues.get(o.host);
    const listed = list?.phase === "ready" ? list.value.find((i) => i.key === o.key) : undefined;
    // The frame's list leaves out a finished or cancelled ticket: its detail (an issue too, read or old) stands in, without the list's counts.
    if (listed !== undefined) return listed;
    const read = valueOf(this.details.get(rowId(o.host, o.key))?.loadable);
    if (read === undefined || read.subtasks !== undefined) return read;
    // The detail has no counts of sub-tasks (a list's field): the lines of its mission give them, and without those none is made up.
    const lines = read.mission?.subtaskLines;
    if (lines === undefined) return read;
    const n = (s: string) => lines.filter((l) => l.status === s).length;
    return { ...read, subtasks: { ready: n("ready"), inDev: n("in-dev"), done: n("done"), cancelled: n("cancelled") } };
  }

  /** Whether the host said it does not know the open ticket (its last read of it). */
  missing(): boolean {
    const o = this.open;
    return o !== null && this.unknown.has(rowId(o.host, o.key));
  }

  list(): readonly IssueSummary[] {
    const o = this.open;
    const list = o === null ? undefined : this.shell.issues.get(o.host);
    return list?.phase === "ready" ? list.value : [];
  }

  /** The detail of the open ticket: `loading` until the first read; the old one stays while a read is under way or after one that failed. */
  detail(): Loadable<IssueDetail> {
    const o = this.open;
    return (o === null ? undefined : this.details.get(rowId(o.host, o.key))?.loadable) ?? { phase: "loading" };
  }

  tick(): void {
    if (this.open !== null) void this.readDetail(false);
  }

  /** One read of the open ticket's detail at a time: a second ask waits for the one under way. */
  readDetail(force: boolean): Promise<void> {
    const o = this.open;
    if (o === null) return Promise.resolve();
    const id = rowId(o.host, o.key);
    const under = this.reading.get(id);
    if (under !== undefined) return under;
    const held = this.details.get(id);
    if (!force && held !== undefined && this.now() - held.at < DETAIL_EVERY_MS) return Promise.resolve();
    const one = this.fetchDetail(o.host, o.key, id, held?.loadable, this.now()).finally(() => { this.reading.delete(id); });
    this.reading.set(id, one);
    return one;
  }

  private async fetchDetail(host: string, key: string, id: string, held: Loadable<IssueDetail> | undefined, from: number): Promise<void> {
    try {
      const reply = await this.read("issues.show", { host, key });
      if ("data" in reply || reply.error.code !== "ticket_not_found") this.unknown.delete(id); else this.unknown.add(id);
      this.details.set(id, { loadable: "data" in reply ? arrived(reply.data as IssueDetail) : missed(held, reply.error.message), at: this.now(), from });
    } catch (error) {
      this.unknown.delete(id);
      this.details.set(id, { loadable: missed(held, failure(error)), at: this.now(), from });
    }
    this.settle();
    this.changed();
  }

  async reread(host: string, key: string): Promise<IssueDetail | null> {
    // A reading for a gesture: the engine starts its own, joined to no read under way (T-209.2).
    const from = this.now();
    const reply = await this.read("issues.show", { host, key, fresh: true });
    if (!("data" in reply)) return null;
    this.details.set(rowId(host, key), { loadable: arrived(reply.data as IssueDetail), at: this.now(), from });
    return reply.data as IssueDetail;
  }

  /** The reading a gesture goes on: the one the screen holds when it is fresh (T-247.2), else one read. The revision it carries still goes to the host, which refuses an old one. */
  async before(host: string, key: string): Promise<IssueDetail | null> {
    return this.held(host, key) ?? await this.reread(host, key);
  }

  /** The held reading, if it is fresh: ready, not marked old, young, and started after the ticket's last write ended. Null otherwise. */
  held(host: string, key: string): IssueDetail | null {
    const id = rowId(host, key);
    const h = this.details.get(id);
    if (h === undefined || h.loadable.phase !== "ready" || h.loadable.stale || h.shown === true) return null;
    if (this.now() - h.at >= FRESH_MS || h.from < (this.wrote.get(id) ?? -Infinity)) return null;
    return h.loadable.value;
  }

  /** What the engine read back after a write, taken as the page's reading: the screen does not read it again. Null when the reply carries none. */
  private take(host: string, key: string, reply: { read?: unknown }): boolean {
    const read = reply.read;
    if (typeof read !== "object" || read === null || (read as IssueDetail).key !== key) return false;
    const at = this.now();
    this.details.set(rowId(host, key), { loadable: arrived(read as IssueDetail), at, from: at });
    return true;
  }

  private wroteNow(host: string, key: string): void { this.wrote.set(rowId(host, key), this.now()); }

  /** After a write that went through: the reply's reading is the page's; else the certain result of the gesture, read again behind; else (a verb that reads nothing back) one read. Never grey while it reads. */
  private async after(o: { host: string; key: string }, outcome: Awaited<ReturnType<Writes["send"]>>, certain?: (detail: IssueDetail) => IssueDetail): Promise<void> {
    this.wroteNow(o.host, o.key);
    // An unknown outcome settled by a reading: that reading is already the page's.
    if (outcome.kind === "settled") return;
    if (outcome.kind === "done" && this.take(o.host, o.key, outcome.reply as { read?: unknown })) return;
    if (outcome.kind === "done" && certain !== undefined && this.show(o.host, o.key, certain)) { this.quiet(o); return; }
    await this.reread(o.host, o.key).catch(() => null);
  }

  /** The certain result of a gesture on the page's reading, marked as not read from the host: it is never a base for the next gesture. */
  private show(host: string, key: string, certain: (detail: IssueDetail) => IssueDetail): boolean {
    const id = rowId(host, key), h = this.details.get(id);
    if (h?.loadable.phase !== "ready") return false;
    this.details.set(id, { ...h, loadable: { ...h.loadable, value: certain(h.loadable.value) }, shown: true });
    return true;
  }

  /** A reading behind a write: nothing is greyed and the page is drawn again only when it arrives; it confirms or corrects what the page shows, and a failure leaves the page as it is. */
  private quiet(o: { host: string; key: string }): void {
    void this.reread(o.host, o.key).then(() => { if (this.is(o)) this.changed(); }).catch(() => undefined);
  }

  /** A read of the engine made for the page (the older versions): the same reader as the detail's. */
  readOf(action: string, payload: unknown): ReturnType<Reader> { return this.read(action, payload); }

  entries(): PlusEntry[] {
    const summary = this.summary();
    const d = this.detail();
    return summary === undefined || d.phase !== "ready" ? [] : plusEntries(summary, d.value);
  }

  // ---- the menus ----------------------------------------------------------------------------------------------------------------

  toggleSubtaskMenu(id: string): void { const was = this.subtaskMenu?.id === id; this.closeMenus(); this.subtaskMenu = was ? null : { id, index: 0 }; this.changed(); }
  togglePlus(): void { this.priorityOpen = false; this.subtaskMenu = null; this.onCloseChainMenu?.(); this.plusOpen = !this.plusOpen; this.plusIndex = 0; this.changed(); }
  togglePriority(current: number | null): void { this.plusOpen = false; this.subtaskMenu = null; this.onCloseChainMenu?.(); this.priorityOpen = !this.priorityOpen; this.priorityIndex = current ?? 0; this.changed(); }

  // ---- the Pilot's panel (its content comes with a later piece: here it opens, closes and keeps its state) ---------------------------

  setPilot(open: boolean, ticket: string | null): void {
    const host = this.open?.host ?? this.shell.host;
    this.pilot = { open, host: open ? host : this.pilot.host, ticket: open ? ticket : this.pilot.ticket };
    this.persist();
    this.changed();
  }
  togglePilot(): void { this.setPilot(!this.pilot.open, this.open?.key ?? null); }
  /** « Demander des correctifs »: the panel opens on this ticket and creates nothing. */
  askFixes(): void { this.setPilot(true, this.open?.key ?? null); }

  // ---- the gestures ---------------------------------------------------------------------------------------------------------------

  /** A line of the « Plus » menu was chosen: a gesture with nothing to ask goes now; the others open their panel. */
  choose(kind: PlusKind, preferred?: "spec" | "split"): void {
    const o = this.open, summary = this.summary(), d = this.detail();
    this.closeMenus();
    if (o === null || summary === undefined || d.phase !== "ready") return this.changed();
    const m = WORDS.ticket.panel;
    const base = { kind, choices: [] as Choice[], chosen: null, text: false, yes: m.yes, phase: "asking" as const, versions: {} as Panel["versions"] };
    switch (kind) {
      case "pause": case "resume": this.panel = null; void this.send(kind, {}); return;
      case "cancel": {
        const counts = summary.subtasks;
        const live = counts ? counts.ready + counts.inDev : 0;
        this.panel = { ...base, title: m.cancelTitle(o.key), lines: [m.cancelLost(live)] };
        break;
      }
      case "pass": this.panel = { ...base, title: m.passTitle(o.key), lines: [m.passRead], phase: "reading" }; void this.readPass(); break;
      case "approve-spec": case "approve-plan": case "approve-launch": {
        const what = WORDS.ticket.options[kind === "approve-spec" ? "spec" : kind === "approve-plan" ? "split" : "launch"]!;
        this.panel = { ...base, title: m.approveTitle(what), lines: [m.approveLine] };
        break;
      }
      case "wait": {
        const others = this.list().filter((i) => i.key !== o.key && !["done", "cancelled"].includes(stageOf(i) ?? ""));
        this.panel = { ...base, title: m.waitTitle, lines: others.length === 0 ? [m.waitNone] : [], choices: others.slice(0, 40).map((i) => ({ id: i.key, label: `${i.key} · ${i.title}` })), yes: m.waitSend };
        break;
      }
      case "change": {
        const offered = d.value.mission?.gestures?.change ?? {};
        const choices = (["spec", "split"] as const).flatMap((file) => offered[file] === undefined ? [] : [{ id: file, label: m.version(file, offered[file]!) }]);
        this.panel = { ...base, title: m.changeTitle, lines: [m.changeWhich], choices, chosen: choices.find((c) => c.id === preferred)?.id ?? choices[0]?.id ?? null, text: true, yes: m.changeSend, versions: { ...offered } };
        break;
      }
      case "brief": this.panel = { ...base, title: m.briefTitle, lines: [m.briefLine], yes: m.briefYes }; break;
      case "withdraw": this.panel = { ...base, title: m.withdrawTitle, lines: [m.withdrawLine] }; break;
      case "replace": this.panel = { ...base, title: m.replaceTitle, lines: [m.replaceLine] }; break;
    }
    this.changed();
  }

  pick(id: string): void {
    if (this.panel === null || this.panel.phase !== "asking") return;
    this.panel = { ...this.panel, chosen: id };
    this.changed();
  }

  /** « Non » or « Fermer »: nothing was sent, nothing is. */
  no(): void { this.panel = null; this.passRead = null; this.changed(); }

  /** « Oui »: the panel's gesture, for the version and the ticket the screen shows. */
  async yes(text: string): Promise<void> {
    const panel = this.panel;
    if (panel === null || panel.phase !== "asking") return;
    if (panel.kind === "wait" && panel.chosen === null) return;
    if (panel.kind === "change" && (panel.chosen === null || text.trim() === "")) return;
    if (panel.kind === "cancel-subtask" && text.trim() === "") return;
    if ((panel.kind === "pass" || panel.kind === "chain") && panel.yes === WORDS.ticket.panel.close) return this.no();
    this.panel = { ...panel, phase: "sending" };
    this.changed();
    await this.send(panel.kind, { chosen: panel.chosen, text });
  }

  /** « Faire passer maintenant »: the host first says what it would do (a read, nothing written); the panel shows it before the « Oui ». */
  private async readPass(): Promise<void> {
    const o = this.open;
    if (o === null) return;
    this.passRead = { host: o.host, key: o.key };
    await this.readEffect("tickets.pass", { host: o.host, issueKey: o.key, on: true }, "pass");
  }

  /** What the host says it would do (a read, nothing written), shown in the panel of `kind` before the « Oui »; no word from it means nothing is sent. */
  private async readEffect(action: "tickets.pass" | "tickets.chain", payload: Record<string, unknown>, kind: "pass" | "chain"): Promise<void> {
    const asked = { host: payload.host, key: payload.issueKey };
    const reply = await this.read(action, payload).catch(() => null);
    // A late reply belongs to the ticket it was asked for: if another one is open now, it is dropped and that ticket's panel stays as it is.
    if (this.open?.host !== asked.host || this.open?.key !== asked.key) return;
    const effect = reply !== null && "data" in reply ? (reply.data as { effect?: unknown }).effect : undefined;
    if (this.panel?.kind !== kind) return;
    const unread = kind === "pass" ? WORDS.ticket.panel.passUnread : WORDS.follow.waits.chainUnread;
    this.panel = typeof effect === "string" && effect.trim() !== "" ? { ...this.panel, lines: [effect.trim().slice(0, 600)], phase: "asking" } : { ...this.panel, lines: [unread], phase: "asking", yes: WORDS.ticket.panel.close };
    this.changed();
  }

  /** The priority, from the list: one write, then the lists are read again. */
  async setPriority(value: number): Promise<void> {
    const o = this.open;
    this.priorityOpen = false;
    if (o === null || this.busy !== null) return this.changed();
    this.busy = "priority";
    this.changed();
    const since = this.now();
    try {
      const outcome = await this.writes.send({
        send: () => this.write("tickets.priority", { host: o.host, issueKey: o.key, priority: value }),
        settle: async () => { await this.shell.refresh(); const s = this.summary(); return s === undefined ? null : s.priority === value; },
      });
      this.say(outcome, WORDS.ticket.panel.doneWords.priority ?? "");
      // T-247.2: the line changes when the host has said yes; the lists of the hosts are read behind, and the button does not wait for the slowest.
      if (outcome.kind === "done") { this.wroteNow(o.host, o.key); this.shell.setPriority(o.host, o.key, value); this.patchPriority(o.host, o.key, value); void this.shell.refresh(); }
    } finally { this.busy = null; this.changed(); this.released("tickets.priority", since, o.host); }
  }

  /** The priority the host accepted, on the ticket's reading held by the page. */
  private patchPriority(host: string, key: string, value: number): void {
    const id = rowId(host, key), h = this.details.get(id);
    if (h?.loadable.phase === "ready") this.details.set(id, { ...h, loadable: { ...h.loadable, value: { ...h.loadable.value, priority: value } } });
  }

  /** The reply of a gesture that is done: `pilot-not-told` among its warnings puts the line on this ticket's page, any other reply (the Pilot told, or "pending") takes it off. */
  private markPilot(reply: unknown): void {
    const o = this.open;
    if (o === null) return;
    const warnings = (reply as { warnings?: unknown }).warnings;
    const told = !Array.isArray(warnings) || !warnings.some((w) => (w as { code?: unknown } | null)?.code === "pilot-not-told");
    const id = rowId(o.host, o.key);
    if (told) this.untold.delete(id); else this.untold.add(id);
  }

  /** Whether the open ticket's last gesture was written without the Pilot told: the line and its gesture are shown. */
  pilotUntold(): boolean { const o = this.open; return o !== null && this.untold.has(rowId(o.host, o.key)); }

  /** The human went to the Pilot (« Relancer le Pilote »): the line goes. */
  dismissUntold(): void { const o = this.open; if (o !== null && this.untold.delete(rowId(o.host, o.key))) this.changed(); }

  private say(outcome: Awaited<ReturnType<Writes["send"]>>, done: string): void {
    const m = WORDS.ticket.panel;
    const key = this.open?.key ?? "";
    switch (outcome.kind) {
      case "done": this.markPilot(outcome.reply); return this.notice(m.done(done, key), "info");
      case "refused": return this.notice(m.refused(outcome.message), "warning");
      case "unknown": return this.notice(m.unknown, "warning");
      case "busy": return this.notice(WORDS.gesture.busy, "warning");
      case "settled": return this.notice(outcome.happened ? WORDS.gesture.settledYes : WORDS.gesture.settledNo, "info");
    }
  }

  /** The payload and the engine action of a gesture; null: nothing to send (a version that changed, a choice missing). */
  private async prepare(kind: GestureKind, detail: IssueDetail, more: { chosen?: string | null; text?: string }, o: { host: string; key: string }): Promise<{ action: string; payload: Record<string, unknown>; subtask?: string } | "changed" | null> {
    const base = { host: o.host, issueKey: o.key };
    const g = detail.mission?.gestures;
    switch (kind) {
      case "pause": return g?.pause === true ? { action: "tickets.pause", payload: { ...base, quick: true } } : "changed";
      case "resume": return g?.resume === true ? { action: "tickets.resume", payload: { ...base, quick: true } } : "changed";
      case "cancel": return g?.cancel === true ? { action: "tickets.cancel", payload: base } : "changed";
      case "pass": return g?.pass?.on === true ? { action: "tickets.pass", payload: { ...base, on: true, confirm: true } } : "changed";
      case "unwait": {
        // The wait is stopped only where the host accepts it: a ticket not launched, or a wait for a cancelled ticket.
        const key = more.chosen ?? "", row = waitsOf(detail, detail, this.list(), this.now())?.rows.find((r) => r.key === key);
        return row?.canStop === true ? { action: "tickets.undepend", payload: { ...base, on: key } } : "changed";
      }
      case "chain": {
        const on = more.chosen === "on";
        return g?.chain?.on === on ? { action: "tickets.chain", payload: { ...base, on, confirm: true } } : "changed";
      }
      case "cancel-subtask": {
        const sub = this.panel?.subtask, offered = (g?.cancelSubtasks ?? []).find((c) => c.subtask === sub);
        const reason = (more.text ?? "").trim();
        if (sub === undefined || offered === undefined) return "changed";
        return reason === "" ? null : { action: "tickets.cancelSubtask", payload: { ...base, subtask: sub, reason, ...(offered.confirm === true ? { confirm: true } : {}) }, subtask: sub };
      }
      case "replace": return g?.replace === true ? { action: "tickets.replace", payload: base } : "changed";
      case "withdraw": return g?.withdrawChange === true ? { action: "tickets.withdrawChange", payload: base } : "changed";
      case "brief": return g?.decideBrief === true ? { action: "tickets.decideBrief", payload: { ...base, decision: "continue" } } : "changed";
      case "wait": return more.chosen ? { action: "tickets.depend", payload: { ...base, on: more.chosen } } : null;
      case "approve-spec": case "approve-plan": case "approve-launch": {
        const option: TicketOption = kind === "approve-spec" ? "approve-spec" : kind === "approve-plan" ? "approve-plan" : "launch";
        return { action: "plan.option", payload: { ...base, option, on: true } };
      }
      case "change": {
        // The change goes with the version the panel named: if the host offers another one now, nothing is sent.
        const file = more.chosen === "spec" || more.chosen === "split" ? more.chosen : null;
        const revision = file === null ? undefined : g?.change?.[file];
        const shown = file === null ? undefined : this.panel?.versions[file];
        if (file === null || revision === undefined || shown !== revision) return "changed";
        return { action: file === "spec" ? "spec.change" : "plan.change", payload: { ...base, text: more.text ?? "", revision } };
      }
    }
  }

  /** The cross of a wait line: asks first, because stopping the last wait that is not satisfied launches the ticket. Sends nothing until « Oui ». */
  askUnwait(key: string): void {
    const o = this.open, d = this.detail();
    if (o === null || d.phase !== "ready") return;
    const m = WORDS.follow.waits;
    this.closeMenus();
    this.panel = { kind: "unwait", title: m.stopTitle(key), lines: [m.stopLine], choices: [], chosen: key, text: false, yes: m.stop, phase: "asking", versions: {} };
    this.changed();
  }

  /** « Poser / Retirer l'option enchaîner »: the host first says what it would do (a read, nothing written); the panel shows it before the « Oui ». */
  askChain(on: boolean): void {
    const o = this.open, d = this.detail();
    if (o === null || d.phase !== "ready" || d.value.mission?.gestures?.chain?.on !== on) return;
    const m = WORDS.follow.waits;
    this.closeMenus();
    this.panel = { kind: "chain", title: m.chainTitle(on), lines: [m.chainRead], choices: [], chosen: on ? "on" : "off", text: false, yes: WORDS.ticket.panel.yes, phase: "reading", versions: {} };
    this.passRead = { host: o.host, key: o.key };
    this.changed();
    void this.readEffect("tickets.chain", { host: o.host, issueKey: o.key, on }, "chain");
  }

  /** « Annuler la sous-tâche »: the panel names what the host says is lost (the sub-tasks stacked on it, its pull request, its partial work) and asks for the reason; « Non » sends nothing. */
  askCancelSubtask(subtask: string): void {
    const g = this.detail().phase === "ready" ? (this.detail() as { value: IssueDetail }).value.mission?.gestures : undefined;
    const offered = (g?.cancelSubtasks ?? []).find((c) => c.subtask === subtask);
    if (offered === undefined || this.busy !== null) return;
    const f = WORDS.follow.subtasks;
    const lines = [f.cancelLine, ...(offered.stacked && offered.stacked.length > 0 ? [f.cancelStacked(offered.stacked)] : []), ...(offered.pr !== undefined ? [f.cancelPr(offered.pr)] : []),
      ...(offered.partial && offered.partial.length > 0 ? [f.cancelPartial(offered.partial)] : []), ...(offered.confirm === true ? [f.cancelConfirm] : []), f.cancelReason];
    this.closeMenus();
    this.panel = { kind: "cancel-subtask", subtask, title: f.cancelTitle(subtask), lines, choices: [], chosen: null, text: true, yes: f.cancelYes, phase: "asking", versions: {} };
    this.changed();
  }

  /**
   * One gesture of the page, for the ticket and the version it shows: the ticket is read again first and `build` decides from what the host offers now
   * (`"changed"`: it no longer does, nothing is sent and the screen has the new reading; null: nothing to send). One at a time; an unknown outcome is read
   * back first. Returns whether it was done.
   */
  async runGesture(kind: string, build: (fresh: IssueDetail, at: { host: string; key: string }) => Built | "changed" | null, changedWord: string = WORDS.gesture.changed, held?: string): Promise<boolean> {
    const o = this.open;
    if (o === null) return false;
    // `held`: the state a chain of gestures already holds (`store/chain-store.ts`): this one runs inside it and leaves it to its owner to release.
    const mine = held === undefined || this.busy !== held;
    if (this.busy !== null && mine) { this.notice(WORDS.gesture.busy, "warning"); return false; }
    if (mine) this.busy = kind;
    this.changed();
    const since = this.now();
    let sent: string | null = null;
    try {
      const fresh = await this.before(o.host, o.key).catch(() => null);
      if (fresh === null) { this.notice(WORDS.gesture.unreadable, "warning"); return false; }
      // The ticket was changed during the read: the gesture was for the other one, nothing is sent.
      if (!this.is(o)) return false;
      const built = build(fresh, { host: o.host, key: o.key });
      if (built === null) return false;
      if (built === "changed") { this.notice(changedWord, "warning"); return false; }
      sent = built.action;
      const outcome = await this.writes.send({
        send: () => this.write(built.action, built.payload),
        settle: async () => { const again = await this.reread(o.host, o.key).catch(() => null); return again === null ? null : built.happened(again); },
      });
      this.say(outcome, built.done);
      if (outcome.kind === "done" || outcome.kind === "settled") { await this.after(o, outcome, built.certain); void this.shell.refresh(); }
      // A refusal (a version that changed under the screen) reads the ticket again, so the page says what it is now.
      else if (outcome.kind === "refused") this.quiet(o);
      return outcome.kind === "done" || (outcome.kind === "settled" && outcome.happened);
    } finally {
      if (mine) this.busy = null;
      this.changed();
      if (mine && sent !== null) this.released(sent, since, o.host);
    }
  }

  /** T-247.1: how long the button stayed grey, given to the engine for the measure tool (the gesture's action name and a number; nothing is waited for, nothing is shown). */
  private released(action: string, since: number, host: string): void {
    void Promise.resolve().then(() => this.write("gesture.released", { host, gesture: action, ms: Math.max(0, Math.round(this.now() - since)) })).catch(() => undefined);
  }

  /** One gesture, for the ticket and the version shown: the ticket is read again first; a gesture the host no longer offers sends nothing. One at a time; an unknown outcome is read back first. */
  async send(kind: GestureKind, more: { chosen?: string | null; text?: string }): Promise<void> {
    const o = this.open;
    if (o === null) return;
    if (this.busy !== null) return this.notice(WORDS.gesture.busy, "warning");
    this.busy = kind;
    this.changed();
    const m = WORDS.ticket.panel;
    const since = this.now();
    let sent: string | null = null;
    try {
      const reread = await this.before(o.host, o.key).catch(() => null);
      if (reread === null) { this.panel = null; return this.notice(WORDS.gesture.unreadable, "warning"); }
      if (!this.is(o)) return;
      const prepared = await this.prepare(kind, reread, more, o);
      if (prepared === null) { this.panel = null; return; }
      if (prepared === "changed") { this.panel = null; return this.notice(kind === "change" ? m.staleVersion : WORDS.gesture.changed, "warning"); }
      sent = prepared.action;
      const outcome = await this.writes.send({
        send: () => this.write(prepared.action, prepared.payload),
        settle: async () => { const again = await this.reread(o.host, o.key).catch(() => null); return again === null ? null : happened(kind, this.panel?.subtask ?? prepared.subtask, again, more); },
      });
      if (this.is(o)) this.panel = null;
      this.say(outcome, m.doneWords[kind === "cancel-subtask" ? "cancelSubtask" : kind === "approve-spec" || kind === "approve-plan" || kind === "approve-launch" ? "option" : kind] ?? "");
      if (outcome.kind === "done" || outcome.kind === "settled") { await this.after(o, outcome, certainOf(kind)); void this.shell.refresh(); }
    } finally {
      this.busy = null;
      this.changed();
      if (sent !== null) this.released(sent, since, o.host);
    }
  }
}

/** Whether a gesture happened, from the ticket read back: the offer it used is gone, or its mark is there. */
export function happened(kind: GestureKind, subtask: string | undefined, detail: IssueDetail, more: { chosen?: string | null }): boolean {
  const g = detail.mission?.gestures ?? {};
  switch (kind) {
    case "pause": return stateOf(detail).state === "paused" || g.resume === true;
    case "resume": return g.pause === true || stateOf(detail).state !== "paused";
    case "cancel": return stageOf(detail) === "cancelled";
    case "pass": return g.pass?.on === false;
    case "wait": return (detail.dependsOn ?? []).some((d) => d.key === more.chosen);
    case "unwait": return !(detail.dependsOn ?? []).some((d) => d.key === more.chosen);
    case "chain": return g.chain?.on !== (more.chosen === "on");
    case "approve-spec": return (detail.mission?.options ?? []).some((o) => o.option === "approve-spec");
    case "approve-plan": return (detail.mission?.options ?? []).some((o) => o.option === "approve-plan");
    case "approve-launch": return (detail.mission?.options ?? []).some((o) => o.option === "launch");
    case "change": return g.withdrawChange === true;
    case "withdraw": return g.withdrawChange !== true;
    case "brief": return g.decideBrief !== true;
    case "replace": return g.replace !== true;
    case "cancel-subtask": return !(g.cancelSubtasks ?? []).some((c) => c.subtask === subtask);
  }
}

/** The certain result of a pause or a resume once the host said yes, on the ticket as the page holds it; other gestures show what the engine read back. */
function certainOf(kind: GestureKind): ((detail: IssueDetail) => IssueDetail) | undefined {
  if (kind !== "pause" && kind !== "resume") return undefined;
  return (d) => {
    if (d.mission === undefined) return d;
    const { pause: _p, resume: _r, ...rest } = d.mission.gestures ?? {};
    const gestures = kind === "pause" ? { ...rest, resume: true as const } : { ...rest, pause: true as const };
    if (kind === "resume") { const { ticketState: _s, ...held } = d; return { ...held, mission: { ...d.mission, gestures } }; }
    return { ...d, ticketState: "paused", mission: { ...d.mission, gestures } };
  };
}
