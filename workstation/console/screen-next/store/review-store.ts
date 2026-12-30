// What the « Revue » tab keeps: for each ticket the step in hand, the slide of the row of steps, the files folded or open, how many lines of a file are drawn, and what the engine
// read of the code (the fetch of the branches, then one reading per sub-task of the step in hand, asked when the step is shown, never all at once). The steps seen are kept on this
// machine by ticket and by the commit of the walkthrough: a walkthrough redone at another commit starts them again. A seen step is the human's own mark: it decides no gesture and
// is no proof of a review. A refresh of the ticket changes none of this. No Herdr here: the engine is reached through `Reader`; what is kept goes out through `keep`.
import type { CodeFetchReply, CodeReadReply } from "../../../../shared/src/console-engine/code-diff.ts";
import { arrived, missed, type Loadable } from "../state/loadable.ts";
import type { ReviewReads } from "../ticket/review-model.ts";
import type { Reader } from "./shell-store.ts";

export type SeenKept = Record<string, { commit: string; seen: number[] }>;
export type KeepSeen = (kept: SeenKept) => void;
export type Want = { key: string; repository: string; subtask: string; files: string[] | undefined };

const MAX_TICKETS = 200;
const MAX_STEPS = 60;
export const LINES_PER_PAGE = 300;

const readKept = (value: unknown): SeenKept => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const out: SeenKept = {};
  for (const [k, v] of Object.entries(value)) {
    const e = v as { commit?: unknown; seen?: unknown } | null;
    if (k.length > 120 || typeof e !== "object" || e === null || typeof e.commit !== "string" || e.commit.length > 80 || !Array.isArray(e.seen)) continue;
    out[k] = { commit: e.commit, seen: e.seen.filter((n): n is number => Number.isSafeInteger(n) && n >= 0 && n < MAX_STEPS) };
  }
  return out;
};

type Fetched = { phase: "fetching" } | { phase: "done"; replies: Map<string, Loadable<CodeFetchReply>> };
type Per = { step: number; slide: number | null; fetched: Fetched | null; reads: Map<string, Loadable<CodeReadReply>>; folds: Map<string, boolean>; drawn: Map<string, number>; moved: boolean; kind: "tour" | "files" | null; filter: string; selected: { subtask: string; path: string } | null };

const failure = (error: unknown): string => (error instanceof Error ? error.message : "Lecture impossible.");

export class ReviewStore implements ReviewReads {
  private per = new Map<string, Per>();
  private kept: SeenKept;
  private banner = true;
  private chosen: "split" | "unified" | null = null;
  private keep: KeepSeen;
  private changed: () => void;
  private read: Reader;
  /** A fetch or a read that comes back after the ticket was left or fetched again is not taken for the present one. */
  private round = new Map<string, number>();

  constructor(read: Reader, kept: unknown, keep: KeepSeen, changed: () => void) { this.read = read; this.kept = readKept(kept); this.keep = keep; this.changed = changed; }

  private of(ticket: string): Per {
    let p = this.per.get(ticket);
    if (p === undefined) { p = { step: 0, slide: null, fetched: null, reads: new Map(), folds: new Map(), drawn: new Map(), moved: false, kind: null, filter: "", selected: null }; this.per.set(ticket, p); }
    return p;
  }

  // ---- what the model reads ------------------------------------------------------------------------------------------------------
  seenSteps(ticket: string, commit: string): ReadonlySet<number> { const e = this.kept[ticket]; return e !== undefined && e.commit === commit ? new Set(e.seen) : new Set(); }
  /** Steps were seen on another commit of the walkthrough: they are started again, and the tab says so. */
  seenReset(ticket: string, commit: string): boolean { const e = this.kept[ticket]; return e !== undefined && e.commit !== commit && e.seen.length > 0; }
  step(ticket: string): number { return this.of(ticket).step; }
  slide(ticket: string): number | null { return this.of(ticket).slide; }
  bannerOpen(): boolean { return this.banner; }
  mode(): "split" | "unified" | null { return this.chosen; }
  fetched(ticket: string): Fetched | null { return this.of(ticket).fetched; }
  readOf(ticket: string, key: string): Loadable<CodeReadReply> | undefined { return this.of(ticket).reads.get(key); }
  fileOpen(ticket: string, key: string, fallback: boolean): boolean { return this.of(ticket).folds.get(key) ?? fallback; }
  linesDrawn(ticket: string, key: string): number { return this.of(ticket).drawn.get(key) ?? LINES_PER_PAGE; }
  movedAccepted(ticket: string): boolean { return this.of(ticket).moved; }
  kind(ticket: string): "tour" | "files" | null { return this.of(ticket).kind; }
  filter(ticket: string): string { return this.of(ticket).filter; }
  selected(ticket: string): { subtask: string; path: string } | null { return this.of(ticket).selected; }

  // ---- the human's moves ---------------------------------------------------------------------------------------------------------
  /** A step in hand: the row is centred on it again. */
  goTo(ticket: string, step: number, total: number): void {
    const p = this.of(ticket);
    p.step = Math.min(Math.max(step, 0), Math.max(total - 1, 0)); p.slide = null;
    this.changed();
  }
  /** An arrow: the row slides to start at `first`; the step in hand stays. */
  slideTo(ticket: string, first: number): void { this.of(ticket).slide = Math.max(0, first); this.changed(); }
  /** « Visite / Fichiers ». */
  setKind(ticket: string, kind: "tour" | "files"): void { this.of(ticket).kind = kind; this.changed(); }
  /** The filter of « Fichiers »: kept as typed (bounded), compared as plain text by the model. */
  setFilter(ticket: string, text: string): void { const p = this.of(ticket); if (p.filter === text) return; p.filter = text.slice(0, 200); this.changed(); }
  /** A click on a file of the list opens its diff; a click on the open one closes it. Which file is the human's own pick of a path the engine listed. */
  selectFile(ticket: string, subtask: string, path: string): void {
    const p = this.of(ticket);
    p.selected = p.selected !== null && p.selected.subtask === subtask && p.selected.path === path ? null : { subtask, path };
    this.changed();
  }
  toggleBanner(): void { this.banner = !this.banner; this.changed(); }
  setMode(mode: "split" | "unified"): void { this.chosen = mode; this.changed(); }
  toggleFile(ticket: string, key: string, now: boolean): void { this.of(ticket).folds.set(key, !now); this.changed(); }
  moreLines(ticket: string, key: string): void { const p = this.of(ticket); p.drawn.set(key, (p.drawn.get(key) ?? LINES_PER_PAGE) + LINES_PER_PAGE); this.changed(); }
  /** « Relire ce qui est là »: the branches the clone holds are read although the ticket moved since the QA's commit. */
  acceptMoved(ticket: string): void { this.of(ticket).moved = true; this.changed(); }

  /** Mark one step seen. A walkthrough at another commit than the one kept replaces it (the old marks are gone). */
  markSeen(ticket: string, commit: string, step: number): void {
    const now = new Set(this.seenSteps(ticket, commit));
    if (now.has(step)) return;
    now.add(step);
    delete this.kept[ticket]; // put back last: the oldest tickets are the ones dropped past the bound
    this.kept[ticket] = { commit, seen: [...now].sort((a, b) => a - b) };
    for (const old of Object.keys(this.kept).slice(0, Math.max(0, Object.keys(this.kept).length - MAX_TICKETS))) delete this.kept[old];
    this.keep(this.kept);
    this.changed();
  }

  // ---- what the engine is asked --------------------------------------------------------------------------------------------------
  /** Leaving the tab: the next opening fetches the branches again (the step, the folds and the marks stay). Silent: it is called while drawing. */
  leave(ticket: string): void {
    const p = this.per.get(ticket);
    if (p === undefined || p.fetched === null) return;
    p.fetched = null; p.reads = new Map(); p.moved = false;
    this.round.set(ticket, (this.round.get(ticket) ?? 0) + 1);
  }

  /** Opening the tab: the branches of the ticket are fetched (one answer per repository) before anything is read; asked once per opening. Called while drawing: it notifies only when an answer comes. */
  bringBranches(host: string, ticket: string, issueKey: string, repositories: readonly string[]): void {
    const p = this.of(ticket);
    if (p.fetched !== null) return;
    p.fetched = { phase: "fetching" };
    const round = (this.round.get(ticket) ?? 0) + 1;
    this.round.set(ticket, round);
    const replies = new Map<string, Loadable<CodeFetchReply>>();
    void (async () => {
      for (const repository of repositories) {
        try {
          const reply = await this.read("code.fetch", { host, issueKey, repository });
          replies.set(repository, "data" in reply ? arrived(reply.data as CodeFetchReply) : missed(undefined, reply.error.message));
        } catch (error) { replies.set(repository, missed(undefined, failure(error))); }
      }
      if (this.round.get(ticket) !== round) return;
      p.fetched = { phase: "done", replies };
      p.reads = new Map();
      this.changed();
    })();
  }

  /** « Récupérer de nouveau »: the one thing, with the opening of the tab, that fetches. Nothing is asked while a fetch is out. */
  refetch(host: string, ticket: string, issueKey: string, repositories: readonly string[]): void {
    const p = this.of(ticket);
    if (p.fetched === null || p.fetched.phase === "fetching") return;
    p.fetched = null; p.reads = new Map(); p.moved = false;
    this.bringBranches(host, ticket, issueKey, repositories);
    this.changed();
  }

  /** The readings of the step in hand that are not asked yet: one request per sub-task, each once (a failed one is read again only when the tab is opened again). */
  want(host: string, ticket: string, issueKey: string, wants: readonly Want[]): void {
    const p = this.of(ticket);
    if (p.fetched?.phase !== "done") return;
    const round = this.round.get(ticket) ?? 0;
    for (const w of wants) {
      if (p.reads.has(w.key)) continue;
      p.reads.set(w.key, { phase: "loading" });
      void (async () => {
        let loaded: Loadable<CodeReadReply>;
        try {
          const reply = await this.read("code.read", { host, issueKey, repository: w.repository, subtask: w.subtask, ...(w.files === undefined ? {} : { files: w.files }) });
          loaded = "data" in reply ? arrived(reply.data as CodeReadReply) : missed(undefined, reply.error.message);
        } catch (error) { loaded = missed(undefined, failure(error)); }
        if (this.round.get(ticket) !== round) return;
        p.reads.set(w.key, loaded);
        this.changed();
      })();
    }
  }
}
