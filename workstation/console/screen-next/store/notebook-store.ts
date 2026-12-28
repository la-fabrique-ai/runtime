// What the page « Carnet » knows: whether it is the page shown, what the engine read of the host's notebook (when the page opens and every 30 s, like the menu's count), the view the
// human chose (tab, sort, filters, the subject opened) and « Consolider maintenant ». A read never empties the page (the earlier notebook stays, marked old when a read fails). The only
// write is `notebook.consolidate`; nothing else is sent. No Herdr in it.
import type { Results } from "../../engine/contract.ts";
import { Writes } from "../engine/writes.ts";
import { notebookModel, START, type NotebookData, type NotebookInput, type NotebookModel, type TabId, type View } from "../notebook/page-model.ts";
import type { Importance, SortId } from "../notebook/subjects.ts";
import { arrived, missed, type Loadable } from "../state/loadable.ts";
import { WORDS } from "../words.ts";
import { NOTEBOOK_EVERY_MS, type Reader, type ShellStore } from "./shell-store.ts";

const failure = (error: unknown): string => (error instanceof Error ? error.message : WORDS.notebookPage.failed);

type HostState = { read: Loadable<NotebookData> | undefined; outdated: boolean; readAt: number; reading: boolean };

export class NotebookStore {
  /** The page shown (else another page of the new console). */
  active: boolean;
  view: View = { ...START };
  /** The one line the last « Consolider maintenant » left (a refusal of the host, an unknown outcome), until the next gesture. */
  said: string | null = null;
  asking = false;

  private hosts = new Map<string, HostState>();
  private writes = new Writes();
  private shell: ShellStore;
  private read: Reader;
  private write: Reader;
  private now: () => number;
  private changed: () => void;
  private keep: (active: boolean) => void;

  constructor(shell: ShellStore, read: Reader, write: Reader, now: () => number, changed: () => void, active = false, keep: (active: boolean) => void = () => {}) {
    this.shell = shell; this.read = read; this.write = write; this.now = now; this.changed = changed; this.active = active; this.keep = keep;
  }

  private of(host: string): HostState {
    let one = this.hosts.get(host);
    if (one === undefined) { one = { read: undefined, outdated: false, readAt: -Infinity, reading: false }; this.hosts.set(host, one); }
    return one;
  }

  open(): void { this.active = true; this.keep(true); this.view = { ...START }; this.said = null; this.changed(); this.refresh(true); }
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
    const input: NotebookInput = one?.outdated === true ? { phase: "outdated" }
      : read === undefined || read.phase === "loading" ? { phase: "loading" }
      : read.phase === "failed" ? { phase: "failed", error: read.error }
      : { phase: "ready", data: read.value, stale: read.stale, ...(read.error === undefined ? {} : { error: read.error }) };
    return notebookModel(input, this.view, this.asking, this.now());
  }

  private set(change: Partial<View>): void { this.view = { ...this.view, ...change }; this.changed(); }
  setTab(tab: TabId): void { this.set({ tab }); }
  setSort(sort: SortId): void { this.set({ sort }); }
  setKind(kind: string | null): void { this.set({ kind }); }
  setImportance(importance: Importance | null): void { this.set({ importance }); }
  /** A click opens a subject under its line; a second click closes it. */
  toggleSubject(id: string): void { this.set({ opened: this.view.opened === id ? null : id }); }
  /** « Tout afficher » of an open subject. */
  showAll(id: string): void { this.set({ shownAll: new Set([...this.view.shownAll, id]) }); }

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
