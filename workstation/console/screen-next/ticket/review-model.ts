// « Revue », the walkthrough as data (no Herdr): the row of steps (a carousel, one line), the banner of the step in hand, the code of the step (the files of each sub-task it touches, as the
// engine read them in this machine's clone), the foot. What is shown is what was read: the steps are the QA's walkthrough as the host gives it (`qaFolder.visit`), the code is the engine's
// reading (`code.fetch`, `code.read`), the sensitivity is the host's own word. Nothing a text says decides a label, a colour or a gesture. Without a walkthrough the tab opens on the
// ticket's files, one block per sub-task, and says so. A state that is not the plain reading (no clone, a ticket that moved since the QA, an incomplete walkthrough, steps started again) is a
// note at the head, never a silence.
import type { CodeFetchReply, CodeReadReply, DiffLine, FileView } from "../../../../shared/src/console-engine/code-diff.ts";
import type { IssueDetail, VisitStepView } from "../../engine/contract.ts";
import type { Loadable } from "../state/loadable.ts";
import { PILOT_PANEL_PX, type ShellWidths } from "../state/widths.ts";
import type { Want } from "../store/review-store.ts";
import { carousel, pillWidth, type Carousel } from "./carousel.ts";
import { splitRows, type SplitRow } from "./diff-columns.ts";

/** What the model reads of the store. */
export type ReviewReads = {
  seenSteps(ticket: string, commit: string): ReadonlySet<number>;
  seenReset(ticket: string, commit: string): boolean;
  step(ticket: string): number;
  slide(ticket: string): number | null;
  bannerOpen(): boolean;
  mode(): "split" | "unified" | null;
  fetched(ticket: string): { phase: "fetching" } | { phase: "done"; replies: Map<string, Loadable<CodeFetchReply>> } | null;
  readOf(ticket: string, key: string): Loadable<CodeReadReply> | undefined;
  fileOpen(ticket: string, key: string, fallback: boolean): boolean;
  linesDrawn(ticket: string, key: string): number;
  movedAccepted(ticket: string): boolean;
  /** « Visite » or « Fichiers »: the human's choice, null before any. */
  kind(ticket: string): "tour" | "files" | null;
  /** What the human typed in the filter of « Fichiers »: text, never a pattern. */
  filter(ticket: string): string;
  /** The file opened from the list: its sub-task and its path. */
  selected(ticket: string): { subtask: string; path: string } | null;
};
export const NO_REVIEW_READS: ReviewReads = {
  seenSteps: () => new Set(), seenReset: () => false, step: () => 0, slide: () => null, bannerOpen: () => true, mode: () => null, fetched: () => null,
  readOf: () => undefined, fileOpen: (_t, _k, fallback) => fallback, linesDrawn: () => 300, movedAccepted: () => false,
  kind: () => null, filter: () => "", selected: () => null,
};

export type Pill = { index: number; n: number; title: string; sensitivity: "high" | "normal" | "low" | null; seen: boolean; current: boolean; generated: boolean };
export type Banner = { n: number; title: string; generated: boolean; sensitivity: "high" | "normal" | "low" | null; subtasks: string[]; files: number; text: string; reason: string; open: boolean };
/** A note at the head of the tab. */
export type Note =
  | { kind: "incomplete" }
  | { kind: "reset" }
  | { kind: "no-visit" }
  | { kind: "moved" }
  | { kind: "fetch-failed"; why: "timeout" | "failed"; gesture: "retry" }
  | { kind: "omitted-steps"; n: number };
/** Why no code is drawn for a repository: no clone set (the project's setting says where), the clone never fetched this team, or the ticket moved and the human has not asked for what is there. */
/** `gesture`: what the tab offers for the reason (`reopen`: the Hosts page's « Rouvrir »; `project`: the project's setting; `retry`: « Récupérer de nouveau »; null: nothing the console can do). `manual`: the last resort, `forge fetch <ticket>` in a terminal, is given too. The reason is from the engine's closed list, never a text of git or of the host. */
export type Blocked =
  | { kind: "no-clone"; why: "not-set" | "not-a-clone"; repository: string; gesture: "project"; manual: false }
  | { kind: "no-remote"; repository: string; gesture: null; manual: true }
  | { kind: "connection-closed"; gesture: "reopen"; manual: false }
  | { kind: "fetch-failed"; gesture: "retry"; manual: true }
  | { kind: "moved" };

/** One line of the list of « Fichiers »: a file the ticket changes, in a sub-task, with the numbers of the steps that name it. */
export type FileRow = { subtask: string; path: string; status: FileView["status"]; added: number | null; removed: number | null; state: FileView["state"]; steps: number[]; selected: boolean };
export type FileGroup = { repository: string; subtasks: { id: string; title: string; state: "loading" | "ready" | "blocked"; rows: FileRow[]; /** Rows that match and are not listed (the list is bounded, never cut in silence). */ more: number }[] };
export type FilesModel = { filter: string; groups: FileGroup[]; matching: number; total: number; selected: { subtask: string; path: string } | null };
/** The most rows listed for one sub-task: the rest is said. */
export const MAX_ROWS = 200;
/** The most characters of a filter that count. */
export const MAX_FILTER = 100;

export type FileCard = {
  key: string; path: string; oldPath: string | null; status: FileView["status"]; added: number | null; removed: number | null; state: FileView["state"];
  open: boolean;
  /** The lines drawn (`unified`) or the rows (`split`), the first `drawn` of them; `more`: how many are not drawn yet (a button draws more, never a silent cut). */
  rows: { unified: DiffLine[] | null; split: SplitRow[] | null };
  total: number;
  more: number;
  /** A line was cut at the engine's bound. */
  cut: boolean;
};
export type CodeBlock = {
  subtask: string; title: string | null;
  state: "loading" | "ready" | "blocked" | "failed";
  files: FileCard[];
  /** The engine's own words about the reading, as codes: a named bound reached, the branch not in the clone. */
  hit: string[];
  missing: string | null;
  error: string | null;
};
export type ReviewModel = {
  reading: boolean;
  /** The branches are being fetched into this machine's clone. */
  fetching: boolean;
  /** The repositories of the finished sub-tasks: what « Récupérer de nouveau » fetches. */
  repositories: string[];
  ticket: string;
  notes: Note[];
  /** `tour`: the QA's walkthrough; `files`: no walkthrough, the ticket's files by sub-task. */
  mode: "tour" | "files";
  /** The walkthrough exists: « Visite » can be chosen. */
  canVisit: boolean;
  /** « Fichiers »: the ticket's files by repository and sub-task; null in the walkthrough. */
  files: FilesModel | null;
  pills: Pill[];
  row: Carousel;
  current: number;
  banner: Banner | null;
  blocked: Blocked | null;
  blocks: CodeBlock[];
  /** `split` (« côte à côte ») or `unified`: the human's choice, else split on a wide window and unified on a narrow one. */
  view: "split" | "unified";
  foot: { canPrev: boolean; canNext: boolean; canMark: boolean; seen: number; total: number; atLast: boolean; busy: boolean };
  /** What the engine must be asked now; main.ts hands it to the store. */
  wants: { fetch: string[] | null; reads: Want[] };
  commit: string | null;
};

const unwrap = <T>(l: Loadable<T> | undefined): T | undefined => (l?.phase === "ready" ? l.value : undefined);
const SPLIT_FROM_PX = 1000;

/** The pixels a pill row may take: the window less the rail, the menu, the Pilot's panel when open and the page's margins. */
export const rowRoom = (width: number, widths: ShellWidths, pilotOpen: boolean): number => Math.max(300, width - widths.railPx - widths.menuPx - (pilotOpen && !widths.panelOver ? PILOT_PANEL_PX : 0) - 48);

export function reviewModel(detail: IssueDetail | undefined, key: string, reads: ReviewReads, width: number, widths: ShellWidths, pilotOpen: boolean): ReviewModel {
  const mission = detail?.mission;
  const visit = mission?.qaFolder?.visit ?? null;
  const lines = mission?.subtaskLines ?? [];
  const live = lines.filter((l) => l.status !== "cancelled" && l.kind !== "fix");
  const done = live.filter((l) => l.status === "done");
  const view = reads.mode() ?? (width >= SPLIT_FROM_PX && widths.sideBeside ? "split" : "unified");
  const empty: ReviewModel = {
    reading: detail === undefined, fetching: false, repositories: [], ticket: key, notes: [], mode: "tour", canVisit: false, files: null, pills: [], row: carousel([], 0, 0, null), current: 0, banner: null, blocked: null, blocks: [], view,
    foot: { canPrev: false, canNext: false, canMark: false, seen: 0, total: 0, atLast: false, busy: true }, wants: { fetch: null, reads: [] }, commit: null,
  };
  if (detail === undefined) return empty;
  const steps: VisitStepView[] = visit?.steps ?? [];
  const mode: "tour" | "files" = steps.length > 0 ? reads.kind(key) ?? "tour" : "files";
  const tourSteps = steps.length;
  const commit = visit?.commit ?? null;
  const seen = commit === null ? new Set<number>() : reads.seenSteps(key, commit);
  const current = Math.min(reads.step(key), Math.max(steps.length - 1, 0));
  const pills: Pill[] = steps.map((s, i) => ({ index: i, n: i + 1, title: s.generated ? "" : s.title, sensitivity: s.sensitivity, seen: seen.has(i), current: i === current, generated: s.generated }));
  const row = carousel(pills.map((p) => pillWidth(p.generated ? "Divers" : p.title, p.seen)), rowRoom(width, widths, pilotOpen), current, reads.slide(key));

  const notes: Note[] = [];
  if (tourSteps === 0) notes.push({ kind: "no-visit" });
  if (visit !== null && !visit.complete) notes.push({ kind: "incomplete" });
  if (commit !== null && reads.seenReset(key, commit)) notes.push({ kind: "reset" });
  if (visit !== null && visit.omittedSteps > 0) notes.push({ kind: "omitted-steps", n: visit.omittedSteps });

  // The sub-tasks the step reads (a fix shares the branch of the sub-task it fixes: its commits are read there): those the host computed for it (and that exist), else every finished sub-task of the ticket. Without a walkthrough, all of them, one block each.
  const step = steps[current];
  const ids = new Set(done.map((l) => l.id));
  const named = (step?.subtasks ?? []).filter((id) => ids.has(id));
  const shown = mode === "files" ? done : done.filter((l) => (named.length > 0 ? named.includes(l.id) : true));
  const repositories = [...new Set(done.map((l) => l.repository))];
  const fetched = reads.fetched(key);
  const fetching = repositories.length > 0 && (fetched === null || fetched.phase === "fetching");
  const replies = fetched?.phase === "done" ? fetched.replies : new Map<string, Loadable<CodeFetchReply>>();
  let blocked: Blocked | null = null;
  let moved = false;
  for (const repository of repositories) {
    const reply = replies.get(repository);
    if (reply === undefined) continue;
    if (reply.phase === "failed") { blocked ??= { kind: "fetch-failed", gesture: "retry", manual: true }; continue; }
    if (reply.phase !== "ready") continue;
    const v = reply.value;
    if (v.state === "no-clone") blocked ??= { kind: "no-clone", why: v.why, repository, gesture: "project", manual: false };
    else if (v.state === "no-remote") blocked ??= { kind: "no-remote", repository, gesture: null, manual: true };
    else if (v.state === "connection-closed") blocked ??= { kind: "connection-closed", gesture: "reopen", manual: false };
    else {
      if (v.fetchError !== null) notes.push({ kind: "fetch-failed", why: v.fetchError, gesture: "retry" });
      if (v.atTour === false) moved = true;
    }
  }
  if (moved && !reads.movedAccepted(key) && blocked === null) blocked = { kind: "moved" };
  if (moved) notes.push({ kind: "moved" });

  const files = mode === "files" || steps.length === 0 || (step?.files.length ?? 0) === 0 ? undefined : step!.files;
  const picked = mode === "files" ? reads.selected(key) : null;
  const needle = mode === "files" ? reads.filter(key).slice(0, MAX_FILTER).toLowerCase() : "";
  const rows: { line: (typeof shown)[number]; reply: Loadable<CodeReadReply> | undefined }[] = [];
  const wants: Want[] = [];
  const blocks: CodeBlock[] = shown.map((line) => {
    const readKey = `${line.id}|${files === undefined ? "*" : files.join("\n")}`;
    const title = shown.length === 1 && mode === "tour" ? null : `${line.id} · ${line.title}`;
    if (blocked !== null || fetching) return { subtask: line.id, title, state: blocked !== null ? "blocked" : "loading", files: [], hit: [], missing: null, error: null } as CodeBlock;
    const loaded = reads.readOf(key, readKey);
    rows.push({ line, reply: loaded });
    if (loaded === undefined) wants.push({ key: readKey, repository: line.repository, subtask: line.id, files });
    const reply = unwrap(loaded);
    if (loaded?.phase === "failed") return { subtask: line.id, title, state: "failed", files: [], hit: [], missing: null, error: loaded.error } as CodeBlock;
    if (reply === undefined) return { subtask: line.id, title, state: "loading", files: [], hit: [], missing: null, error: null } as CodeBlock;
    if (reply.state !== "read") return { subtask: line.id, title, state: reply.state === "not-fetched" ? "ready" : "blocked", files: [], hit: [], missing: reply.state === "not-fetched" ? reply.missing : null, error: null } as CodeBlock;
    const listed = mode === "files" ? reply.files.filter((f) => picked !== null && picked.subtask === line.id && picked.path === f.path) : reply.files;
    const cards = listed.map((f, i): FileCard => {
      const fileKey = `${key}|${readKey}|${f.path}`;
      const open = reads.fileOpen(key, fileKey, i === 0);
      const drawn = reads.linesDrawn(key, fileKey);
      const total = f.state === "shown" ? (view === "split" ? splitRows(f.lines).length : f.lines.length) : 0;
      const slice = open && f.state === "shown";
      return {
        key: fileKey, path: f.path, oldPath: f.oldPath, status: f.status, added: f.added, removed: f.removed, state: f.state, open,
        rows: { unified: slice && view === "unified" ? f.lines.slice(0, drawn) : null, split: slice && view === "split" ? splitRows(f.lines).slice(0, drawn) : null },
        total, more: slice ? Math.max(0, total - drawn) : 0, cut: f.lines.some((l) => l.cut === true),
      };
    });
    return { subtask: line.id, title, state: "ready", files: cards, hit: reply.hit, missing: null, error: null } as CodeBlock;
  });

  const busy = fetching || blocks.some((b) => b.state === "loading");
  const total = steps.length;
  return {
    reading: false, fetching, repositories, ticket: key, notes, mode, canVisit: tourSteps > 0, files: mode === "files" ? filesModel(shown, steps, rows, reads.filter(key).slice(0, MAX_FILTER), needle, picked, blocked !== null || fetching) : null, pills, row, current,
    banner: step === undefined || mode === "files" ? null : {
      n: current + 1, title: step.generated ? "" : step.title, generated: step.generated, sensitivity: step.sensitivity, subtasks: step.subtasks, files: step.files.length,
      text: step.text, reason: step.reason, open: reads.bannerOpen(),
    },
    blocked, blocks, view,
    foot: { canPrev: mode === "tour" && current > 0 && !busy, canNext: mode === "tour" && current < total - 1, canMark: mode === "tour" && !busy, seen: seen.size, total, atLast: current >= total - 1, busy },
    wants: { fetch: fetched === null && repositories.length > 0 ? repositories : null, reads: wants },
    commit,
  };
}

/** The list of « Fichiers »: every file the ticket changes as the engine read them, by repository then by sub-task, with the numbers of the steps that name the file. The filter is a lower-case piece of text a path must contain, never a pattern. */
function filesModel(
  shown: { id: string; title: string; repository: string }[], steps: VisitStepView[],
  rows: { line: { id: string }; reply: Loadable<CodeReadReply> | undefined }[], filter: string, needle: string, picked: { subtask: string; path: string } | null, waiting: boolean,
): FilesModel {
  const inSteps = new Map<string, number[]>();
  steps.forEach((st, i) => { for (const path of st.files) inSteps.set(path, [...(inSteps.get(path) ?? []), i + 1]); });
  const byRepository = new Map<string, FileGroup["subtasks"]>();
  let matching = 0, total = 0;
  for (const line of shown) {
    const reply = rows.find((r) => r.line.id === line.id)?.reply;
    const read = reply?.phase === "ready" && reply.value.state === "read" ? reply.value : null;
    const all = read === null ? [] : read.files;
    const found = all.filter((f) => needle === "" || f.path.toLowerCase().includes(needle));
    total += all.length; matching += found.length;
    const state = read !== null ? "ready" : waiting || reply === undefined || reply.phase === "loading" ? "loading" : reply.phase === "ready" && reply.value.state === "not-fetched" ? "ready" : "blocked";
    const entry = {
      id: line.id, title: line.title, state: state as "loading" | "ready" | "blocked", more: Math.max(0, found.length - MAX_ROWS),
      rows: found.slice(0, MAX_ROWS).map((f): FileRow => ({ subtask: line.id, path: f.path, status: f.status, added: f.added, removed: f.removed, state: f.state, steps: inSteps.get(f.path) ?? [],
        selected: picked !== null && picked.subtask === line.id && picked.path === f.path })),
    };
    byRepository.set(line.repository, [...(byRepository.get(line.repository) ?? []), entry]);
  }
  return { filter, groups: [...byRepository].map(([repository, subtasks]) => ({ repository, subtasks })), matching, total, selected: picked };
}
