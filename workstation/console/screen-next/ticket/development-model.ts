// « Développement », as data (no Herdr): the sub-tasks and their reports, which « Suivi » no longer lists (never two lists in one tab), or, when the plan
// the human is about to approve changed, the fate of each sub-task. The rows come from the host's lines (`subtasks.ts`, `plan-change.ts`), never from a text.
import type { IssueDetail, IssueSummary } from "../../engine/contract.ts";
import { fateRows, type FateRow } from "./plan-change.ts";
import { subtaskRows, type SubtaskRow } from "./subtasks.ts";

export type DevelopmentModel = {
  /** null: the detail is not read yet (grey shapes hold the places). */
  subtasks: SubtaskRow[] | null;
  /** The fate of each sub-task of a changed plan; null: no changed plan (the sub-tasks are listed as usual). */
  fates: FateRow[] | null;
};

export function developmentModel(_summary: IssueSummary | undefined, detail: IssueDetail | undefined, now: number): DevelopmentModel {
  return { fates: fateRows(detail, now), subtasks: detail === undefined ? null : subtaskRows(detail, now) };
}
