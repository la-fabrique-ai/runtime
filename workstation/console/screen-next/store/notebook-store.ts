// What the page « Carnet » knows: whether it is the page shown, what the engine read of the host's notebook (when the page opens and every 30 s, like the menu's count), the view the
// human chose (tab, sort, filters, the subject opened) and « Consolider maintenant ». A read never empties the page (the earlier notebook stays, marked old when a read fails). The only
// write is `notebook.consolidate`; nothing else is sent. T-213.2: the search text (bounded, sent after a short silence, a late answer dropped), « Charger la suite » (the next page of
// `notebook.read`, the verb of T-212) and the engine's answer to `notebook.search` are kept here too. No Herdr in it.
import type { NotebookEntryView, Results } from "../../engine/contract.ts";
import type { NotebookSearchReply } from "../../engine/notebook-search.ts";
import { Writes } from "../engine/writes.ts";
import { notebookModel, SEARCH_MAX, START, type NotebookData, type NotebookInput, type NotebookModel, type TabId, type View } from "../notebook/page-model.ts";
import type { Importance, SortId } from "../notebook/subjects.ts";
import { arrived, missed, type Loadable } from "../state/loadable.ts";
import { WORDS } from "../words.ts";
import { NOTEBOOK_EVERY_MS, type Reader, type ShellStore } from "./shell-store.ts";

/** The silence after the last key before the search is asked: not a request at each key. */
export const NOTEBOOK_SEARCH_AFTER_MS = 150;
/** The size of the page « Charger la suite » asks (the host's largest). */
export const MORE_PAGE = 100;
/** Runs `fn` after `ms` and gives back what cancels it (the app's timer: the screen has no `setTimeout`). */
export type Later = (ms: number, fn: () => void) => () => void;
const failure = (error: unknown): string => (error instanceof Error ? error.message : WORDS.notebookPage.failed);

type HostState = {
  read: Loadable<NotebookData> | undefined; outdated: boolean; readAt: number; reading: boolean;
  /** The observations « Charger la suite » read past the first page, and whether the host had nothing more to give. */
  extra: NotebookEntryView[]; exhausted: boolean; loadingMore: boolean;
};

/** What the first read gave and what « Charger la suite » added under it: one list, the next pages after the first, and what is still missing counted down. */
function whole(first: NotebookData, one: HostState): NotebookData {
  if (one.extra.length === 0 && !one.exhausted) return first;
  const known = new Set(first.entries.map((e) => e.id));
  const added = one.extra.filter((e) => !known.has(e.id));
  const missing = one.exhausted ? 0 : Math.max(0, (first.notReturned ?? 0) - added.length);
  return { ...first, entries: [...first.entries, ...added], notReturned: missing, truncated: missing > 0 };
}

export class NotebookStore {
  /** The page shown (else another page of the new console). */
  active: boolean;
  view: View = { ...START };
  /** The one line the last « Consolider maintenant » left (a refusal of the host, an unknown outcome), until the next gesture. */
  said: string | null = null;
  asking = false;
  /** A search that failed, or a « Charger la suite » that did (the message), shown under the controls while the page stays. */
  searchError: string | null = null;

  /** The engine's last answer to a search, with the host it is for; only the newest request's answer is ever kept. */
  private answer: { host: string; reply: NotebookSearchReply } | null = null;
  private requests = 0;
  private cancelWait: (() => void) | null = null;
  private later: Later;
  private hosts = new Map<string, HostState>();
  private writes = new Writes();
  private shell: ShellStore;
  private read: Reader;
  private write: Reader;
  private now: () => number;
  private changed: () => void;
  private keep: (active: boolean) => void;

  constructor(shell: ShellStore, read: Reader, write: Reader, now: () => number, changed: () => void, active = false, keep: (active: boolean) => void = () => {}, later: Later = () => () => {}) {
    this.shell = shell; this.read = read; this.write = write; this.now = now; this.changed = changed; this.active = active; this.keep = keep; this.later = later;
  }

  private of(host: string): HostState {
    let one = this.hosts.get(host);
    if (one === undefined) { one = { read: undefined, outdated: false, readAt: -Infinity, reading: false, extra: [], exhausted: false, loadingMore: false }; this.hosts.set(host, one); }
    return one;
  }

  open(): void {
    this.active = true; this.keep(true); this.view = { ...START }; this.said = null;
    this.cancelWait?.(); this.cancelWait = null; this.requests++; this.answer = null; this.searchError = null;
    this.changed(); this.refresh(true);
  }
  close(): void { if (!this.active) return; this.active = false; this.keep(false); this.changed(); }
  /** One turn of the timer: while the page is shown the notebook is read again every 30 s (and the first time, for a host the page was not opened on). */
  tick(): void { if (this.active) this.refresh(false); }

  private refresh(force: boolean): void {
    const host = this.shell.host;
    if (host === null) return;
    const one = this.of(host);
    if (one.reading || (!force && this.now() - one.readAt < NOTEBOOK_EVERY_MS)) return;
    void this.readHost(host);
  }

  private async readHost(host: string): Promise<void> {
    const one = this.of(host);
    one.reading = true;
    one.readAt = this.now();
    try {
      const reply = await this.read("notebook.read", { host });
      if ("data" in reply) { one.outdated = false; one.read = arrived(reply.data as NotebookData); }
      else if (reply.error.code === "host_outdated") { one.outdated = true; }
      else { one.outdated = false; one.read = missed(one.read, reply.error.message); }
    } catch (error) {
      one.outdated = false;
      one.read = missed(one.read, failure(error));
    } finally {
      one.reading = false;
    }
    this.changed();
  }

  /** What the page draws for the shown host. */
  model(): NotebookModel {
    const host = this.shell.host;
    const one = host === null ? undefined : this.hosts.get(host);
    const read = one?.read;
    const answer = this.answer !== null && this.answer.host === host ? this.answer.reply : null;
    const input: NotebookInput = one?.outdated === true ? { phase: "outdated" }
      : read === undefined || read.phase === "loading" ? { phase: "loading" }
      : read.phase === "failed" ? { phase: "failed", error: read.error }
      : { phase: "ready", data: whole(read.value, one!), stale: read.stale, answer, ...(read.error === undefined ? {} : { error: read.error }) };
    return notebookModel(input, this.view, this.asking, this.now());
  }

  private set(change: Partial<View>): void { this.view = { ...this.view, ...change }; this.changed(); }
  setTab(tab: TabId): void { this.set({ tab }); }
  setSort(sort: SortId): void { this.set({ sort }); }
  // A filter chosen during a search asks again at once (the answer stays until the new one is there; the lines are filtered on the page meanwhile).
  setKind(kind: string | null): void { this.set({ kind }); if (this.view.search !== "") this.ask(); }
  setImportance(importance: Importance | null): void { this.set({ importance }); if (this.view.search !== "") this.ask(); }
  /** A click opens a subject under its line; a second click closes it. */
  toggleSubject(id: string): void { this.set({ opened: this.view.opened === id ? null : id }); }
  /** « Tout afficher » of an open subject. */
  showAll(id: string): void { this.set({ shownAll: new Set([...this.view.shownAll, id]) }); }

  /**
   * The text of the search field changed. Nothing is asked at each key: the request leaves after a short silence. An empty text gives back the page as it was,
   * at once, and any answer still to come is ignored.
   */
  typeSearch(text: string): void {
    const typed = text.slice(0, SEARCH_MAX).trim();
    if (typed === this.view.search) return;
    this.cancelWait?.(); this.cancelWait = null;
    this.requests++; // an answer for the older text, still on its way, is ignored
    if (typed === "") return this.clearSearch();
    this.view = { ...this.view, search: typed };
    this.cancelWait = this.later(NOTEBOOK_SEARCH_AFTER_MS, () => { this.cancelWait = null; this.ask(); });
    this.changed();
  }

  /** « Effacer »: the page as the host gave it comes back. */
  clearSearch(): void {
    this.cancelWait?.(); this.cancelWait = null;
    this.requests++;
    this.answer = null; this.searchError = null;
    this.set({ search: "" });
  }

  /** The request: only the newest one counts, an answer that comes after a more recent request is dropped. */
  private ask(): void {
    const host = this.shell.host;
    if (host === null || this.view.search === "") return;
    const mine = ++this.requests;
    const { search: text, kind, importance } = this.view;
    void this.read("notebook.search", { host, text, kind, importance }).then((reply) => {
      if (mine !== this.requests) return;
      if ("data" in reply) { this.answer = { host, reply: reply.data as NotebookSearchReply }; this.searchError = null; }
      else this.searchError = reply.error.message;
      this.changed();
    }, (error) => {
      if (mine !== this.requests) return;
      this.searchError = failure(error);
      this.changed();
    });
  }

  /** « Charger la suite »: the next page of observations, asked of the host with the offset of what the page holds; what it gives is added under the others. */
  async loadMore(): Promise<void> {
    const host = this.shell.host;
    if (host === null || this.view.search !== "") return;
    const one = this.of(host);
    const data = one.read?.phase === "ready" ? whole(one.read.value, one) : undefined;
    if (data === undefined || !data.canPage || one.loadingMore || (data.notReturned ?? 0) === 0) return;
    one.loadingMore = true;
    this.searchError = null;
    this.changed();
    try {
      const reply = await this.read("notebook.read", { host, offset: data.entries.length, limit: MORE_PAGE });
      if ("data" in reply) {
        const known = new Set(data.entries.map((e) => e.id));
        const fresh = (reply.data as NotebookData).entries.filter((e) => !known.has(e.id));
        if (fresh.length === 0) one.exhausted = true; else one.extra = [...one.extra, ...fresh];
      } else this.searchError = WORDS.notebookPage.moreFailed(reply.error.message);
    } catch (error) {
      this.searchError = WORDS.notebookPage.moreFailed(failure(error));
    } finally {
      one.loadingMore = false;
    }
    this.changed();
  }

  /** Whether a next page is being read, for the button. */
  get loadingMore(): boolean { const host = this.shell.host; return host !== null && this.hosts.get(host)?.loadingMore === true; }

  /** « Consolider maintenant » (and « Réessayer »): the same request. The host answers `already` when one waits; a refusal is one line. */
  async consolidate(): Promise<void> {
    const host = this.shell.host;
    if (host === null || this.asking) return;
    this.asking = true;
    this.said = null;
    this.changed();
    try {
      const outcome = await this.writes.send({
        send: () => this.write("notebook.consolidate", { host }),
        // Read back: the request happened when the host now says one is waiting or running.
        settle: async () => {
          try {
            const reply = await this.read("notebook.read", { host });
            if (!("data" in reply)) return null;
            const c = (reply.data as Results["notebook.read"]).consolidation;
            return c === undefined ? null : c.requested || c.running;
          } catch { return null; }
        },
      });
      if (outcome.kind === "refused") this.said = WORDS.notebookPage.refused(outcome.message);
      else if (outcome.kind === "unknown") this.said = WORDS.notebookPage.unknownOutcome;
      else if (outcome.kind === "done" && "data" in outcome.reply && (outcome.reply.data as Results["notebook.consolidate"]).already) this.said = WORDS.notebookPage.already;
    } finally {
      this.asking = false;
    }
    this.changed();
    this.refresh(true);
  }
}
