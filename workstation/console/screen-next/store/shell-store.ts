// What the shell knows of the forge: the hosts, how many things wait for the human on each, and how many observations wait in the
// notebook of the chosen one. All of it comes from the engine by `Reader`; nothing here calls Herdr, so a test drives it with a stand-in.
// The rules it keeps: a read never empties what is shown (the earlier value stays until the new one arrives, marked old when a read fails);
// one host that cannot be read says so and leaves the others as they are.
import type { IssueSummary, Project } from "../../engine/contract.ts";
import type { Reply } from "../engine/writes.ts";
import { HELD_REASONS } from "../state/held.ts";
import { arrived, LOADING, missed, type Loadable } from "../state/loadable.ts";
import { WORDS } from "../words.ts";
import { keepOrder } from "../state/stable-order.ts";
import { stateOf } from "../../../../shared/src/console-engine/ticket-state.ts";

export type Reader = (action: string, payload: unknown) => Promise<Reply>;

/** What waits for the human on one host: the tickets whose state is « à vous » (the host's, else the console's fallback), the ones the human holds back among them, the oldest wait, and how many tickets have no state at all. */
export type YouSummary = { count: number; held: number; oldest: string | null; unknown: number };

const ENGINE_STALE = "projects-stale";
export const POLL_EVERY = 2; // the lists are read again every second tick (the tick is 3 s)
export const NOTEBOOK_EVERY_MS = 30_000;

/** The tickets still open, from the whole list: by `phase` (forge's own status), never by `status`, which is the French label. The host's order is kept. */
export function openOf(whole: IssueSummary[]): IssueSummary[] {
  return whole.filter((issue) => issue.phase !== "done" && issue.phase !== "cancelled");
}

export function summarize(issues: IssueSummary[]): YouSummary {
  let count = 0, held = 0, unknown = 0, oldest: string | null = null;
  for (const issue of issues) {
    const view = stateOf(issue);
    if (view.source === "unknown") unknown++;
    if (view.state !== "you") continue;
    count++;
    if (view.reason && HELD_REASONS.has(view.reason.code)) held++;
    const since = view.since;
    if (since && !Number.isNaN(Date.parse(since)) && (oldest === null || Date.parse(since) < Date.parse(oldest))) oldest = since;
  }
  return { count, held, oldest, unknown };
}

export class ShellStore {
  projects: Loadable<Project[]> = LOADING;
  you = new Map<string, Loadable<YouSummary>>();
  /** The tickets of each host as the last read gave them (« À vous » draws its rows from them); a failed read keeps the earlier list, marked old. */
  issues = new Map<string, Loadable<IssueSummary[]>>();
  /** The hosts in the order they were first shown: a new host is added after the others. */
  order: string[] = [];
  /** The observations waiting for a consolidation, by host; null: the host does not say. */
  notebook = new Map<string, Loadable<number | null>>();
  /** The host the human chose on the rail (null: none yet, the first one is shown). */
  chosen: string | null;
  /** Messages for every screen, by id (the slot of the shell shows the first). */
  private notes = new Map<string, { text: string; tone: "info" | "warning" }>();
  private ticks = 0;
  private reading = { projects: false, you: new Set<string>(), notebook: new Set<string>() };
  private notebookAt = new Map<string, number>();
  /** Says whether the page « Tickets » is shown: while it is, it reads the whole list of the shown host and gives it here (`takeWhole`), so this store does not read its own. */
  private wholeFed: () => boolean = () => false;

  private read: Reader;
  private now: () => number;
  private changed: () => void;
  private persist: (host: string) => void;

  constructor(read: Reader, now: () => number, changed: () => void, chosen: string | null, persist: (host: string) => void = () => {}) {
    this.read = read;
    this.now = now;
    this.changed = changed;
    this.chosen = chosen;
    this.persist = persist;
  }

  /** The page « Tickets » says how to know it is shown. */
  feedFrom(shown: () => boolean): void { this.wholeFed = shown; }

  /** A whole list the page « Tickets » has read (all statuses): the open list is derived from it, as a read of the open list would have given it. */
  takeWhole(host: string, whole: IssueSummary[]): void {
    const open = openOf(whole);
    this.issues.set(host, arrived(open));
    this.you.set(host, arrived(summarize(open)));
    this.changed();
  }

  /** The whole list the page « Tickets » read failed: what is shown stays, marked old. */
  missedWhole(host: string, why: string): void {
    this.issues.set(host, missed(this.issues.get(host), why));
    this.you.set(host, missed(this.you.get(host), why));
    this.changed();
  }

  /** A priority the host accepted: the ticket's line changes now, in the lists held; the next read of the lists confirms or corrects it. */
  setPriority(host: string, key: string, priority: number): void {
    { const lists = this.issues;
      const held = lists.get(host);
      if (held?.phase === "ready") lists.set(host, { ...held, value: held.value.map((i) => (i.key === key ? { ...i, priority } : i)) });
    }
    this.changed();
  }

  /** The projects in the order shown. */
  get shownProjects(): Project[] {
    if (this.projects.phase !== "ready") return [];
    const byHost = new Map(this.projects.value.map((p) => [p.host, p]));
    return this.order.flatMap((host) => byHost.get(host) ?? []);
  }

  /** The host shown: the one chosen while it is still offered, else the first. */
  get host(): string | null {
    const hosts = this.shownProjects.map((p) => p.host);
    if (this.chosen !== null && hosts.includes(this.chosen)) return this.chosen;
    return hosts[0] ?? this.chosen;
  }

  choose(host: string): void {
    if (this.chosen === host) return;
    this.chosen = host;
    this.persist(host);
    this.changed();
    void this.readNotebook(host);
  }

  /** A message visible from every screen: set by id, removed by id (`clearMessage`); the slot shows the first one set. */
  setMessage(id: string, text: string, tone: "info" | "warning" = "warning"): void {
    const before = this.notes.get(id);
    if (before?.text === text && before.tone === tone) return;
    this.notes.set(id, { text, tone });
    this.changed();
  }

  clearMessage(id: string): void {
    if (this.notes.delete(id)) this.changed();
  }

  get message(): { id: string; text: string; tone: "info" | "warning" } | null {
    for (const [id, note] of this.notes) return { id, ...note };
    return null;
  }

  /** One turn of the timer: the lists are read the first time and then every second turn; the notebook at most every 30 s. */
  tick(): void {
    const first = this.ticks === 0;
    this.ticks++;
    if (first || this.ticks % POLL_EVERY === 0) void this.refresh(true);
    const host = this.host;
    if (host !== null && this.now() - (this.notebookAt.get(host) ?? -Infinity) >= NOTEBOOK_EVERY_MS) void this.readNotebook(host);
  }

  /** `onTick`: the timer's turn, which may leave to the page « Tickets » the list it feeds; a gesture's refresh always reads, since it decides on what it reads. */
  async refresh(onTick = false): Promise<void> {
    if (this.reading.projects) return;
    this.reading.projects = true;
    try {
      const reply = await this.read("projects.list", {});
      if ("data" in reply) {
        this.clearMessage(ENGINE_STALE);
        this.projects = arrived(reply.data as Project[]);
        this.order = keepOrder(this.order, (reply.data as Project[]).map((p) => p.host));
      } else this.projects = missed(this.projects, reply.error.message);
    } catch (error) {
      this.projects = missed(this.projects, error instanceof Error ? error.message : "Lecture impossible.");
    } finally {
      this.reading.projects = false;
    }
    // A read that failed after one that came: the hosts shown are the last known, and the band says so.
    if (this.projects.phase === "ready" && this.projects.stale) this.setMessage(ENGINE_STALE, WORDS.hostsStale, "warning");
    this.changed();
    if (this.projects.phase !== "ready") return;
    const hosts = this.projects.value.map((p) => p.host);
    for (const gone of [...this.you.keys()]) if (!hosts.includes(gone)) { this.you.delete(gone); this.issues.delete(gone); this.notebook.delete(gone); this.notebookAt.delete(gone); }
    await Promise.all(hosts.map((host) => this.readYou(host, onTick)));
    const host = this.host;
    if (host !== null && !this.notebook.has(host)) await this.readNotebook(host);
  }

  private async readYou(host: string, onTick: boolean): Promise<void> {
    if (this.reading.you.has(host)) return;
    if (onTick && host === this.host && this.wholeFed()) return; // the page « Tickets » reads this host's whole list every 6 s and feeds it
    this.reading.you.add(host);
    try {
      const reply = await this.read("issues.list", { host });
      if ("data" in reply) {
        this.issues.set(host, arrived(reply.data as IssueSummary[]));
        this.you.set(host, arrived(summarize(reply.data as IssueSummary[])));
      } else {
        this.issues.set(host, missed(this.issues.get(host), reply.error.message));
        this.you.set(host, missed(this.you.get(host), reply.error.message));
      }
    } catch (error) {
      const why = error instanceof Error ? error.message : "Lecture impossible.";
      this.issues.set(host, missed(this.issues.get(host), why));
      this.you.set(host, missed(this.you.get(host), why));
    } finally {
      this.reading.you.delete(host);
    }
    this.changed();
  }

  private async readNotebook(host: string): Promise<void> {
    if (this.reading.notebook.has(host)) return;
    this.reading.notebook.add(host);
    this.notebookAt.set(host, this.now());
    try {
      const reply = await this.read("notebook.read", { host });
      if ("data" in reply) {
        const pending = (reply.data as { pending?: string[] }).pending;
        this.notebook.set(host, arrived(Array.isArray(pending) ? pending.length : null));
      } else this.notebook.set(host, missed(this.notebook.get(host), reply.error.message));
    } catch (error) {
      this.notebook.set(host, missed(this.notebook.get(host), error instanceof Error ? error.message : "Lecture impossible."));
    } finally {
      this.reading.notebook.delete(host);
    }
    this.changed();
  }
}
