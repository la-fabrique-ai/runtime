// « Voir la sortie »: the output of the last update, in the page, under the row that offers it, in a box of a fixed height that scrolls: opening it pushes what is below down and moves nothing above.
// The lines are the engine's, cleaned and bounded; they are drawn as text, never interpreted.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import type { HostOutput } from "../hosts/types.ts";
import { COLORS, MONO } from "../theme.ts";
import { WORDS } from "../words.ts";
import { wheelBox } from "./wheel.ts";

const W = WORDS.hostsPage.output;
export const OUTPUT_PX = 240;

export function hostOutput(host: string, output: HostOutput) {
  const lines = output.lines.length === 0 ? [div().text_size(12).text_color(COLORS.muted).child(W.empty)]
    : output.lines.map((line) => div().flex_none().text_size(12).font_family(MONO).text_color(COLORS.text).child(line === "" ? " " : line));
  return v_flex().id(`host-${host}-output`).flex_none().mx(16).mb(12).p(12).gap(8).rounded(8).bg("#0F1218").border_1().border_color(COLORS.lineSoft)
    .child(div().flex_none().text_size(11.5).text_color(COLORS.faint).child(output.head))
    .child(wheelBox(v_flex().id(`host-${host}-output-text`).flex_none().h(OUTPUT_PX - 40).overflow_y_scrollbar().children(lines),
      { axis: "vertical", boxPx: OUTPUT_PX - 40, rows: output.lines.length, rowPx: 19 }));
}
