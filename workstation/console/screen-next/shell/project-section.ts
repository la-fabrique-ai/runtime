// A section of the Project page: its small heading in capitals, a word at its right (what the section is about, or a gesture), and what it holds below. The heading has a fixed height, so
// nothing under it moves when the word at its right comes.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { COLORS } from "../theme.ts";

type Element = ReturnType<typeof div>;

export function section(id: string, title: string, side: Element[], children: Element[]) {
  return v_flex().id(id).flex_none().gap(8)
    .child(h_flex().flex_none().h(34).items_end().justify_between().gap(12).pb(4)
      .child(div().flex_none().text_size(11).font_semibold().text_color(COLORS.faint).child(title))
      .child(h_flex().flex_none().items_center().gap(12).text_size(12).text_color(COLORS.faint).children(side)))
    .children(children);
}
