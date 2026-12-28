// A box to tick: the one of the screen (the QA tab's boxes are drawn in place and stay so). A box that cannot be ticked is drawn dim and has no handler.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { COLORS } from "../theme.ts";
import { icon } from "./icon.ts";

/** `partial`: some of what the box stands for is on (a bar, not a tick): only drawn when the box is not checked. */
export function checkbox(id: string, checked: boolean, enabled: boolean, label: string, onToggle: () => void, partial = false) {
  const box = h_flex().id(id).flex_none().w(18).h(18).rounded(4).items_center().justify_center().border_1()
    .border_color(checked || partial ? COLORS.accent : COLORS.faint).bg(checked ? COLORS.accent : "#00000000").tooltip(label)
    .child(checked ? icon("check", 12, "#FFFFFF") : partial ? div().w(10).h(2).rounded(1).bg(COLORS.accent) : div().w(12).h(12));
  return enabled ? box.cursor_pointer().on_click(() => onToggle()) : box.opacity(0.35);
}
