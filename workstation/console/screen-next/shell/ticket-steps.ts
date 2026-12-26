// The thread of steps, from « Demande » to « Terminé »: ticked when past (with the version of the spec and of the plan when the engine gives it),
// marked and in a colour when current (with where it stands), plain when to come. It wraps onto a second line when the room is short, and its
// labels are there from the first drawing: nothing moves when the data arrive.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { StepView } from "../ticket/stages.ts";
import { COLORS, TONES } from "../theme.ts";
import { icon } from "./icon.ts";

function step(s: StepView) {
  const current = s.status === "current";
  const color: `#${string}` = current ? TONES.held.fg : s.status === "done" ? COLORS.text : COLORS.faint;
  const mark = s.status === "done" ? icon("check", 12, TONES.review.fg)
    : div().flex_none().w(8).h(8).rounded(4).m(2).bg(current ? TONES.held.fg : "#00000000").border_1().border_color(current ? TONES.held.fg : COLORS.faint);
  return h_flex().id(`step-${s.id}`).flex_none().h(28).px(10).gap(8).items_center().rounded(14).border_1().border_color(current ? TONES.held.fg : "#00000000")
    .bg(current ? TONES.held.bg : "#00000000")
    .child(mark)
    .child(div().text_size(13).font_semibold().text_color(color).child(s.label))
    .children(s.note === null ? [] : [div().text_size(12).text_color(current ? TONES.held.fg : COLORS.muted).child(s.note)]);
}

export function ticketSteps(steps: StepView[]) {
  return h_flex().id("ticket-steps").flex_none().flex_wrap().px(20).py(10).gap_x(4).gap_y(4).items_center().children(steps.map(step));
}
