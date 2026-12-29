// What the page « Briefs » knows: whether it is the page shown, what the engine read of this machine's folder (`briefs.local`) and of the host (`briefs.deposited`), the view the human
// chose (tab, sort, search), the boxes ticked, and what the last deposit said brief by brief. Rules it keeps: a read never empties what is shown (the earlier list stays until the new one
// arrives, marked old when a read fails); the host is read again by itself, one read at a time, but **the folder of this machine only** when the page opens, after a deposit and when the
// human asks (« Relire le poste »), never at each refresh; **nothing is sent before « Déposer la sélection » or the « Envoyer » of a line**, a brief at a time, and a brief that failed stays ticked. No Herdr in it.
import type { BriefSearchReply, BriefsLocal, Results } from "../../engine/contract.ts";
import { Writes } from "../engine/writes.ts";
import { briefsModel, NOTHING_ORDER, SEARCH_MAX, SORTS, START, type BriefsModel, type Deposited, type SendResult, type SortId, type TabId, type View } from "../briefs/page-model.ts";
import { arrived, missed, type Loadable } from "../state/loadable.ts";
import { WORDS } from "../words.ts";
import type { Later } from "./tickets-store.ts";
import type { Reader, ShellStore } from "./shell-store.ts";

const READ_EVERY_MS = 6_000;
/** The silence after the last key before the search is asked: not a request at each key. */
export const SEARCH_AFTER_MS = 150;
const failure = (error: unknown): string => (error instanceof Error ? error.message : WORDS.briefs.readFailed);

export type Change = Results["briefs.diff"];
const NO_CHOICE: ReadonlyMap<string, boolean> = new Map();

export class BriefsStore {
  /** The page shown. */
  active: boolean;
  view: View = { ...START };
  searchError: string | null = null;
  /** What the last deposit said, brief by brief; kept until the next one. */
  sent: SendResult[] = [];
  sending = false;
  /** « Voir ce qui change »: the entry whose changes are open, and what was read of them. */
  change: { name: string; read: Loadable<Change> } | null = null;

  private locals = new Map<string, Loadable<BriefsLocal>>();
  private deposits = new Map<string, Loadable<Deposited>>();
  private chosen = new Map<string, Map<string, boolean>>();
  private answer: { host: string; reply: BriefSearchReply } | null = null;
  private requests = 0;
  private cancelWait: (() => void) | null = null;
  private order = NOTHING_ORDER;
  /** The names of the boxes ticked in what is on screen: the deposit sends these and no others. */
  private ticked: string[] = [];
  private readingLocal = new Set<string>();
  private readingHost = false;
  private readAt = new Map<string, number>();
  private writes = new Writes();
  private unsettled: string | null = null;

  private shell: ShellStore;
  private read: Reader;
  private write: Reader;
  private now: () => number;
  private changed: () => void;
  private keep: (active: boolean) => void;
  private later: Later;

  constructor(shell: ShellStore, read: Reader, write: Reader, now: () => number, changed: () => void, active = false, keep: (active: boolean) => void = () => {}, later: Later = () => () => {}) {
    this.shell = shell; this.read = read; this.write = write; this.now = now; this.changed = changed; this.active = active; this.keep = keep; this.later = later;
  }

  /** The page opens (the menu's « Briefs »): the folder of this machine and the host are read at once. */
  open(): void {
    this.active = true;
    this.keep(true);
    this.changed();
    this.readFolder();
    this.refreshHost(true);
  }

  close(): void {
    if (!this.active) return;
    this.active = false;
    this.keep(false);
    this.changed();
  }

  /** One turn of the timer: only the host is read again, when it is due; the folder is read once for a host the page has not read yet (the page was opened on another). */
  tick(): void {
    if (!this.active) return;
    const host = this.shell.host;
    if (host !== null && !this.locals.has(host)) this.readFolder();
    this.refreshHost(false);
  }

  /** The host's list is read now (after a brief was removed from its page). */
  readHostNow(): void { this.refreshHost(true); }

  /** « Relire le poste ». */
  reread(): void { this.readFolder(); }

  private refreshHost(force: boolean): void {
    const host = this.shell.host;
    if (host === null || this.readingHost) return;
    if (!force && this.now() - (this.readAt.get(host) ?? -Infinity) < READ_EVERY_MS) return;
    void this.readHost(host);
  }

  private async readHost(host: string): Promise<void> {
    this.readingHost = true;
    this.readAt.set(host, this.now());
    try {
      const reply = await this.read("briefs.deposited", { host });
      this.deposits.set(host, "data" in reply ? arrived(reply.data as Deposited) : missed(this.deposits.get(host), reply.error.message));
    } catch (error) {
      this.deposits.set(host, missed(this.deposits.get(host), failure(error)));
    } finally {
      this.readingHost = false;
    }
    this.changed();
    // The search ranks what was last read: it is asked again over the new reading.
    if (this.view.search !== "") this.ask();
  }

  private readFolder(): void {
    const host = this.shell.host;
    if (host === null || this.readingLocal.has(host)) return;
    void this.readLocal(host);
  }

  private async readLocal(host: string): Promise<void> {
    this.readingLocal.add(host);
    this.changed();
    try {
      const reply = await this.read("briefs.local", { host });
      this.locals.set(host, "data" in reply ? arrived(reply.data as BriefsLocal) : missed(this.locals.get(host), reply.error.message));
    } catch (error) {
      this.locals.set(host, missed(this.locals.get(host), failure(error)));
    } finally {
      this.readingLocal.delete(host);
    }
    this.changed();
    if (this.view.search !== "") this.ask();
  }

  /** True while the folder of this machine is being read (« Relire le poste » shows it). */
  get rereading(): boolean { const host = this.shell.host; return host !== null && this.readingLocal.has(host); }

  /** The page's data for the shown host; computing it keeps the order shown and notes which boxes are ticked, which is why it is a method. */
  model(): BriefsModel {
    const model = this.compute(this.view);
    this.order = model.order;
    this.ticked = model.local.kind === "ready" ? model.local.rows.filter((r) => r.checked).map((r) => r.name) : [];
    return model;
  }

  /** The briefs of the host that cite the brief `entry` of `set` by file name, with their title (the page of a reference lists them); empty when none, or when the host does not say. Keeps nothing: it does not touch the order shown. */
  citingBriefs(set: string, entry: string): { set: string; name: string; kind: "file" | "folder"; title: string }[] {
    const m = this.compute({ ...START, tab: "all" });
    if (m.deposited.kind !== "ready") return [];
    const me = m.deposited.rows.find((r) => r.set === set && r.name === entry);
    if (me === undefined || me.citedBy === null) return [];
    const all = new Map(m.deposited.rows.map((r) => [r.key, r]));
    return me.citedBy.by.flatMap((k) => { const r = all.get(k); return r === undefined ? [] : [{ set: r.set, name: r.name, kind: r.kind, title: r.title }]; })
      .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  }

  private compute(view: View): BriefsModel {
    const host = this.shell.host;
    const answer = this.answer !== null && this.answer.host === host && view === this.view ? this.answer.reply : null;
    return briefsModel({
      local: host === null ? undefined : this.locals.get(host), deposited: host === null ? undefined : this.deposits.get(host), view, answer,
      chosen: host === null ? NO_CHOICE : this.chosen.get(host) ?? NO_CHOICE, sent: this.sent, sending: this.sending, order: this.order, host,
    });
  }

  // ---- the human's choices -------------------------------------------------------------------------------------------------------

  setTab(tab: TabId): void { this.view = { ...this.view, tab }; this.changed(); }
  setSort(sort: SortId): void { this.view = { ...this.view, sort }; this.menu = false; this.changed(); }

  /** The sort menu (« Tri »): open or not, and the line the cursor is on. */
  menu = false;
  menuIndex = 0;
  toggleMenu(): void { this.menu = !this.menu; this.menuIndex = Math.max(0, SORTS.indexOf(this.view.sort)); this.changed(); }
  closeMenu(): void { if (this.menu) { this.menu = false; this.changed(); } }

  /** A box ticked or cleared; only a new or modified entry has one (the model says which). */
  toggle(name: string): void {
    const host = this.shell.host;
    if (host === null || this.sending) return;
    const row = this.lastRows().find((r) => r.name === name);
    if (row === undefined || !row.selectable) return;
    const map = this.chosen.get(host) ?? new Map<string, boolean>();
    map.set(name, !row.checked);
    this.chosen.set(host, map);
    this.changed();
  }

  /** The box « tout cocher » of the block: ticks the new entries; when they are all ticked already, clears them. A modified entry is never touched: it is ticked one by one. */
  toggleAllNew(): void {
    const host = this.shell.host;
    if (host === null || this.sending) return;
    const news = this.lastRows().filter((r) => r.selectable && r.state === "new");
    if (news.length === 0) return;
    const on = !news.every((r) => r.checked);
    const map = this.chosen.get(host) ?? new Map<string, boolean>();
    for (const r of news) map.set(r.name, on);
    this.chosen.set(host, map);
    this.changed();
  }

  private lastRows() { const m = this.model(); return m.local.kind === "ready" ? m.local.rows : []; }

  typeSearch(text: string): void {
    const typed = text.slice(0, SEARCH_MAX).trim();
    if (typed === this.view.search) return;
    this.cancelWait?.(); this.cancelWait = null;
    this.requests++; // an answer for the older text, still on its way, is ignored
    if (typed === "") return this.clearSearch();
    this.view = { ...this.view, search: typed };
    this.cancelWait = this.later(SEARCH_AFTER_MS, () => { this.cancelWait = null; this.ask(); });
    this.changed();
  }

  /** « Effacer »: the plain list comes back, in the order it had. */
  clearSearch(): void {
    this.cancelWait?.(); this.cancelWait = null;
    this.requests++;
    this.answer = null; this.searchError = null;
    this.view = { ...this.view, search: "" };
    this.changed();
  }

  /** Only the newest request counts; the list on screen stays until its answer is there, and stays when the search fails. */
  private ask(): void {
    const host = this.shell.host;
    if (host === null || this.view.search === "") return;
    const mine = ++this.requests;
    void this.read("briefs.search", { host, text: this.view.search }).then((reply) => {
      if (mine !== this.requests) return;
      if ("data" in reply) { this.answer = { host, reply: reply.data as BriefSearchReply }; this.searchError = null; }
      else this.searchError = reply.error.message;
      this.changed();
    }, (error) => {
      if (mine !== this.requests) return;
      this.searchError = failure(error);
      this.changed();
    });
  }

  // ---- « Voir ce qui change » ----------------------------------------------------------------------------------------------------

  async showChange(name: string): Promise<void> {
    const host = this.shell.host;
    if (host === null) return;
    if (this.change?.name === name) { this.change = null; return this.changed(); }
    this.change = { name, read: { phase: "loading" } };
    this.changed();
    let read: Loadable<Change>;
    try {
      const reply = await this.read("briefs.diff", { host, brief: name });
      read = "data" in reply ? arrived(reply.data as Change) : { phase: "failed", error: reply.error.message };
    } catch (error) { read = { phase: "failed", error: failure(error) }; }
    // The human may have closed it or opened another meanwhile.
    if (this.change?.name !== name) return;
    this.change = { name, read };
    this.changed();
  }

  // ---- « Déposer la sélection » --------------------------------------------------------------------------------------------------

  /**
   * The gesture that sends (the foot button, or one line's « Envoyer » with `only`): the briefs ticked in what is on screen, one at a time, each by its own action. « Déposer la sélection » sends nothing with nothing ticked; with `only`, that one brief is sent, ticked or not, and the other ticks stay as they are. A brief that failed stays ticked;
   * an outcome that is not known stops the rest (read back first). The result of each brief is kept in `sent`; the folder is read again after.
   */
  async sendSelection(only?: string): Promise<void> {
    const host = this.shell.host;
    // « Envoyer » on a line sends that one brief, ticked or not, through the same path as the selection.
    // The selection is read again now, from the boxes themselves: nothing leaves on a list seen earlier.
    if (only === undefined) this.model();
    const names = only === undefined ? [...this.ticked] : [only];
    if (host === null || this.sending || names.length === 0) return;
    this.sending = true;
    this.sent = [];
    this.changed();
    const results: SendResult[] = [];
    const map = this.chosen.get(host) ?? new Map<string, boolean>();
    let stopped: string | null = null;
    for (const name of names) {
      if (stopped === null && this.shell.host !== host) stopped = WORDS.briefs.moved;
      if (stopped !== null) { results.push({ name, ok: false, text: stopped }); continue; }
      const outcome = await this.writes.send({
        send: () => this.write("briefs.push", { host, brief: name }),
        settle: async () => this.settle(host, name),
      });
      switch (outcome.kind) {
        case "done": {
          const data = (outcome.reply as { data: { pilotNotified?: false } }).data;
          results.push({ name, ok: true, text: data.pilotNotified === false ? WORDS.briefs.sentNoPilot : WORDS.briefs.sent });
          map.set(name, false); // sent: unticked even if the folder, read again, still lists it (nothing to send)
          break;
        }
        case "refused": results.push({ name, ok: false, text: outcome.message }); map.set(name, true); break;
        case "unknown":
          // The doubt stays with the first brief: when an earlier one is still unsettled, this one was not sent (its turn only read the earlier one back).
          if (this.unsettled === null) { this.unsettled = name; results.push({ name, ok: false, text: WORDS.briefs.unknown }); }
          else results.push({ name, ok: false, text: WORDS.briefs.notSentAfter });
          map.set(name, true); stopped = WORDS.briefs.notSentAfter; break;
        case "settled": {
          // An earlier deposit's outcome was read back: it is told for that brief, and this one waits for the next click.
          const earlier = this.unsettled ?? name;
          this.unsettled = null;
          if (outcome.happened) map.set(earlier, false);
          results.push({ name: earlier, ok: outcome.happened, text: outcome.happened ? WORDS.briefs.settledSent : WORDS.briefs.settledNot });
          if (earlier !== name) results.push({ name, ok: false, text: WORDS.briefs.notSentAfter });
          stopped = WORDS.briefs.notSentAfter;
          break;
        }
        case "busy": results.push({ name, ok: false, text: WORDS.briefs.notSentAfter }); stopped = WORDS.briefs.notSentAfter; break;
      }
    }
    this.chosen.set(host, map);
    this.sent = results;
    this.sending = false;
    this.changed();
    // The folder is read again after a deposit (what was sent is now at the host's version), and the host too.
    this.readFolder();
    this.refreshHost(true);
  }

  /** Whether the brief reached the host, read back from the comparison: no longer to send (true), still to send (false), not readable (null). */
  private async settle(host: string, name: string): Promise<boolean | null> {
    try {
      const reply = await this.read("briefs.local", { host });
      if (!("data" in reply)) return null;
      const value = reply.data as BriefsLocal;
      if (value.status !== "ok") return null;
      return !value.entries.some((e) => e.name === name && (e.state === "new" || e.state === "modified"));
    } catch { return null; }
  }
}
