// What « Suivi » draws, as data: the head block, the sub-tasks, the journal and « Commenter ». At the pull-request stage and in the replacement, « Suivi » loses
// the sub-tasks, the journal and « Commenter » (the mock-ups of those two steps show the head block alone): the model says so by leaving them out.
import { stateOf } from "../../../../shared/src/console-engine/ticket-state.ts";
import type { IssueDetail, IssueSummary } from "../../engine/contract.ts";
import { headBlockOf, type HeadBlock } from "./head-block.ts";
import { fateRows, type FateRow } from "./plan-change.ts";
import { journalOf, type JournalLine } from "./journal.ts";
import { stackModel, type StackModel } from "./stack.ts";
import { stageOf } from "./stages.ts";
import { subtaskRows, type SubtaskRow } from "./subtasks.ts";
import { waitsOf, type WaitsModel } from "./waits.ts";

export type FollowModel = {
  head: HeadBlock | null;
  /** The pull-request stage and the replacement: « Suivi » has the head block alone. */
  plain: boolean;
  /** null: not part of « Suivi » at this step, or not read yet. */
  subtasks: SubtaskRow[] | null;
  journal: JournalLine[] | null;
  /** What the ticket waits for from other tickets; null: it waits for none (no block). */
  waits: WaitsModel | null;
  /** The waits block takes the place of the head block: nothing waits for the human and tickets are awaited. */
  waitsAsHead: boolean;
  /** The fate of each sub-task of a changed plan, if the human approves; null: no changed plan (the sub-tasks are listed as usual). */
  fates: FateRow[] | null;
  /** The pull-request stage and the replacement: the stack block under the head block (the pull requests from the base up, or the replacement's state). */
  stack: StackModel | null;
  /** The label of the journal (the replacement's mock-up says « Ce qui s’est passé »). */
  replacement: boolean;
  comment: boolean;
  /** The detail is read: the sub-tasks and the journal may be drawn; before it they are grey shapes. */
  ready: boolean;
};

export function followModel(summary: IssueSummary | undefined, detail: IssueDetail | undefined, now: number, list: readonly IssueSummary[] = []): FollowModel {
  const stage = stageOf(summary ?? ({} as IssueSummary));
  const replacement = (summary !== undefined && stateOf(summary).state === "replacement") || (detail?.mission?.replacement !== undefined && detail.mission.replacement.state !== "none");
  const plain = stage === "pull-request" || replacement;
  const head = headBlockOf(summary, detail, now);
  const waits = plain ? null : waitsOf(summary, detail, list, now);
  return {
    head, plain, waits, stack: plain ? stackModel(replacement ? "replacement" : "pull-request", summary, detail) : null, waitsAsHead: waits !== null && waits.unsatisfied > 0 && head !== null && !head.asking,
    fates: plain ? null : fateRows(detail, now),
    subtasks: plain || detail === undefined ? null : subtaskRows(detail, now),
    journal: plain || detail === undefined ? null : journalOf(detail),
    replacement,
    comment: !plain && detail?.mission?.gestures?.comment === true,
    ready: detail !== undefined,
  };
}
