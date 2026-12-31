// « Suivi »: the head block first, then the plan in cards (the detailed sub-tasks and their reports are in « Développement »), then the thread of gestures on the left and « Vos gestes et l’équipe » with « Commenter » on the right (under the sub-tasks at
// 960 px). At the pull-request stage and in the replacement only the head block is there. While the list or the detail is read, grey shapes of the size
// of what is coming hold the places: nothing moves when it arrives.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import type { TextareaState } from "gpui-base";
import type { FollowModel } from "../ticket/follow-model.ts";
import type { ShellWidths } from "../state/widths.ts";
import { followWaits, type WaitsHandlers } from "./follow-waits.ts";
import { followHead, headShape, type HeadHandlers } from "./follow-head.ts";
import { followSide } from "./follow-side.ts";
import { followPlan, type PlanHandlers } from "./follow-plan.ts";
import { followStack, type StackHandlers } from "./follow-stack.ts";
import type { SubtaskHandlers } from "./follow-subtasks.ts";

export type FollowView = {
  model: FollowModel; widths: ShellWidths; now: number; busy: string | null;
  answerField: TextareaState | null; commentField: TextareaState | null;
  /** T-248.2: the gesture is written and the Pilot could not be told (a warning, not an error), with the way to relaunch him. */
  pilotUntold: boolean; onRelaunchPilot(): void;
  head: HeadHandlers; stack: StackHandlers; subtasks: SubtaskHandlers; plan: PlanHandlers; waits: WaitsHandlers; onComment(): void;
};

/** The one line of a Pilot not told, in the warning colours: the gesture is done, so it is no alert and says nothing of a failure. */
const untoldLine = (onRelaunch: () => void) => h_flex().id("follow-pilot-untold").flex_none().gap(12).items_center().px(14).py(8).rounded(10).border_1().border_color(TONES.held.fg).bg(TONES.held.bg)
  .child(div().flex_1().text_size(13).text_color(TONES.held.fg).child(WORDS.follow.pilotUntold.line))
  .child(button("follow-pilot-relaunch", WORDS.follow.pilotUntold.relaunch, { primary: false, disabled: false }, onRelaunch));

export function followPage(view: FollowView) {
  if (view.pilotUntold) return v_flex().id("follow-with-warning").flex_none().gap(12).child(untoldLine(view.onRelaunchPilot)).child(followBody(view));
  return followBody(view);
}

function followBody(view: FollowView) {
  const { model } = view;
  const head = model.head === null ? headShape() : followHead(model.head, view.answerField, view.busy, view.head);
  if (model.plain) return v_flex().id("follow").flex_none().gap(16).child(head).children(model.stack === null || !model.ready ? [] : [followStack(model.stack, view.stack)]);
  const waits = model.waits === null ? [] : [followWaits(model.waits, model.waitsAsHead, view.busy, view.waits)];
  // The waits block is the head when nothing waits for the human; else it comes under it.
  const top = model.waitsAsHead ? waits : [head, ...waits];
  const plan = followPlan(model.ready ? model.plan : null, view.plan);
  const left = v_flex().flex_1().min_w_0().gap(18).children([...top, plan]);
  const side = followSide(model.journal, model.replacement, { show: model.comment, field: view.commentField, busy: view.busy === "comment", onSend: view.onComment }, view.now, !view.widths.sideBeside);
  return view.widths.sideBeside
    ? h_flex().id("follow").flex_none().gap(24).items_start().child(left).child(side)
    : v_flex().id("follow").flex_none().gap(18).child(left).child(side);
}
