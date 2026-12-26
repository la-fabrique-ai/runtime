// « Suivi »: the head block first, then the sub-tasks on the left and « Vos gestes et l’équipe » with « Commenter » on the right (under the sub-tasks at
// 960 px). At the pull-request stage and in the replacement only the head block is there. While the list or the detail is read, grey shapes of the size
// of what is coming hold the places: nothing moves when it arrives.
import { h_flex, v_flex } from "gpui-base";
import type { TextareaState } from "gpui-base";
import type { FollowModel } from "../ticket/follow-model.ts";
import type { ShellWidths } from "../state/widths.ts";
import { followHead, headShape, type HeadHandlers } from "./follow-head.ts";
import { followSide } from "./follow-side.ts";
import { followSubtasks, type SubtaskHandlers } from "./follow-subtasks.ts";

export type FollowView = {
  model: FollowModel; widths: ShellWidths; now: number; busy: string | null;
  answerField: TextareaState | null; commentField: TextareaState | null;
  head: HeadHandlers; subtasks: SubtaskHandlers; onComment(): void;
};

export function followPage(view: FollowView) {
  const { model } = view;
  const head = model.head === null ? headShape() : followHead(model.head, view.answerField, view.busy, view.head);
  if (model.plain) return v_flex().id("follow").flex_none().gap(16).child(head);
  const left = v_flex().flex_1().min_w_0().gap(18).child(head).child(followSubtasks(model.subtasks, view.widths, view.busy, view.subtasks));
  const side = followSide(model.journal, model.replacement, { show: model.comment, field: view.commentField, busy: view.busy === "comment", onSend: view.onComment }, view.now, !view.widths.sideBeside);
  return view.widths.sideBeside
    ? h_flex().id("follow").flex_none().gap(24).items_start().child(left).child(side)
    : v_flex().id("follow").flex_none().gap(18).child(left).child(side);
}
