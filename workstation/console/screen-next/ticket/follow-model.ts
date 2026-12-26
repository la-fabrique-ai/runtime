// What « Suivi » draws, as data: the head block, the sub-tasks, the journal and « Commenter ». At the pull-request stage and in the replacement, « Suivi » loses
// the sub-tasks, the journal and « Commenter » (the mock-ups of those two steps show the head block alone): the model says so by leaving them out.
import type { IssueDetail, IssueSummary } from "../../engine/contract.ts";
import { headBlockOf, type HeadBlock } from "./head-block.ts";
import { journalOf, type JournalLine } from "./journal.ts";
import { stageOf } from "./stages.ts";
import { subtaskRows, type SubtaskRow } from "./subtasks.ts";

export type FollowModel = {
  head: HeadBlock | null;
  /** The pull-request stage and the replacement: « Suivi » has the head block alone. */
  plain: boolean;
  /** null: not part of « Suivi » at this step, or not read yet. */
  subtasks: SubtaskRow[] | null;
  journal: JournalLine[] | null;
  /** The label of the journal (the replacement's mock-up says « Ce qui s’est passé »). */
  replacement: boolean;
  comment: boolean;
  /** The detail is read: the sub-tasks and the journal may be drawn; before it they are grey shapes. */
  ready: boolean;
};

export function followModel(summary: IssueSummary | undefined, detail: IssueDetail | undefined, now: number): FollowModel {
  const stage = stageOf(summary ?? ({} as IssueSummary));
  const replacement = summary?.ticketState === "replacement" || (detail?.mission?.replacement !== undefined && detail.mission.replacement.state !== "none");
  const plain = stage === "pull-request" || replacement;
  return {
    head: headBlockOf(summary, detail, now), plain,
    subtasks: plain || detail === undefined ? null : subtaskRows(detail, now),
    journal: plain || detail === undefined ? null : journalOf(detail),
    replacement,
    comment: !plain && detail?.mission?.gestures?.comment === true,
    ready: detail !== undefined,
  };
}
