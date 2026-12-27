// A page and the Pilot's panel: the panel is beside the page where the window leaves the page room (`panelOver` false), and over it, at its right and as high
// as the page, where it does not. Over, the page keeps its whole width underneath, so closing the panel replaces nothing.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";

export function pageWithPanel(id: string, main: ReturnType<typeof h_flex>, panel: ReturnType<typeof div> | null, over: boolean) {
  const row = h_flex().id(id).flex_1().min_h_0().child(main);
  if (panel === null) return row;
  return over ? row.relative().child(div().absolute().top(0).right(0).h_full().shadow_lg().child(panel)) : row.child(panel);
}
