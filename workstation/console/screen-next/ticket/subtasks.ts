// The sub-tasks of « Suivi », one line each: its number and title, the repository, the executor, the duration the host's runs give, its state, the report
// the forge filed under it, and « Annuler la sous-tâche » when the host offers it. No count of commits (the host does not give it). A title is shown as
// data: it decides no label, no gesture, no colour.
import type { CancellableSubtask, IssueDetail, SubtaskLine } from "../../engine/contract.ts";
import type { Tone } from "../theme.ts";
import { ageWords } from "../state/since.ts";
import { WORDS } from "../words.ts";

export type SubtaskRow = {
  id: string; title: string; repository: string; executor: string | null; duration: string | null; state: string; tone: Tone;
  kind: string | null; resolves: string | null;
  /** T-221.3: « pull request à fermer… » or « pull request fermée »; null: nothing to say (also from an older host). */
  pr: string | null;
  /** The report the forge filed under it; null: none (the comment thread may hold it). */
  report: { at: string; text: string } | null;
  /** « Annuler la sous-tâche » and what the host says of its consequences; null: the host does not offer it. */
  cancel: CancellableSubtask | null;
};

const TONE: Record<string, Tone> = { ready: "neutral", "in-dev": "question", done: "merge" };

function durationOf(line: SubtaskLine, now: number): string | null {
  const open = line.since === undefined ? null : Date.parse(line.since);
  const running = open === null || Number.isNaN(open) ? 0 : Math.max(0, now - open);
  if (line.seconds === undefined && open === null) return null;
  const total = (line.seconds ?? 0) * 1000 + running;
  return total <= 0 ? null : ageWords(total);
}

export function subtaskRows(detail: IssueDetail | undefined, now: number): SubtaskRow[] {
  const mission = detail?.mission;
  const cancellable = new Map((mission?.gestures?.cancelSubtasks ?? []).map((c) => [c.subtask, c]));
  return (mission?.subtaskLines ?? []).map((s) => ({
    id: s.id, title: s.title, repository: s.repository, executor: s.executor ?? null, duration: durationOf(s, now),
    state: WORDS.follow.subtasks.state[s.status] ?? s.status, tone: TONE[s.status] ?? "neutral",
    kind: WORDS.follow.subtasks.kind[s.kind] ?? null, resolves: s.resolves === undefined ? null : WORDS.follow.subtasks.resolves(s.resolves),
    pr: s.pr === undefined ? null : WORDS.follow.subtasks.pr[s.pr] ?? null,
    report: s.report ?? null, cancel: cancellable.get(s.id) ?? null,
  }));
}
