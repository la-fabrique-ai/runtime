// A small button: a label, a look (the main gesture of a row, or a quiet one), and, when it cannot be pressed now, no handler.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { COLORS } from "../theme.ts";

export type ButtonLook = { primary?: boolean; disabled?: boolean; title?: string; wide?: boolean; /** A least width, so a label that changes (a request in flight) leaves the button where it was. */ minWidth?: number };

export function button(id: string, label: string, look: ButtonLook, onPress: () => void) {
  const base = h_flex().id(id).flex_none().h(30).px(12).rounded(8).items_center().justify_center().text_size(13).font_semibold()
    .border_1().border_color(look.primary ? COLORS.accent : COLORS.line)
    .bg(look.primary ? COLORS.accent : "#00000000").text_color(look.primary ? "#FFFFFF" : COLORS.text);
  const wided = look.wide === true ? base.w_full() : base;
  const sized = look.minWidth === undefined ? wided : wided.min_w(look.minWidth);
  const titled = look.title === undefined ? sized : sized.tooltip(look.title);
  if (look.disabled) return titled.opacity(0.5).child(div().child(label));
  return titled.cursor_pointer().hover((style) => style.bg(look.primary ? "#6E6EF5" : COLORS.card)).on_click(() => onPress()).child(div().child(label));
}
