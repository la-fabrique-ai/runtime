// A switch of two or more positions (« Fractionné » / « Unifié », and the two views of the page « Équipe »): a row of segments in one frame, the selected one filled. A segment with
// no handler is off (dimmed). Taken out of the « Revue » tab so another page can draw one.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { COLORS } from "../theme.ts";

export function segment(id: string, label: string, selected: boolean, onPress: (() => void) | null, title?: string) {
  const base = h_flex().id(id).flex_none().h(28).px(12).items_center().text_size(12.5).font_semibold().bg(selected ? COLORS.accent : "#00000000").text_color(selected ? "#FFFFFF" : COLORS.text);
  const titled = title === undefined ? base : base.tooltip(title);
  return onPress === null ? titled.opacity(selected ? 1 : 0.45).child(div().child(label)) : titled.cursor_pointer().on_click(() => onPress()).child(div().child(label));
}
export const segmented = (id: string, children: ReturnType<typeof segment>[]) => h_flex().id(id).flex_none().rounded(8).border_1().border_color(COLORS.line).overflow_hidden().children(children);
