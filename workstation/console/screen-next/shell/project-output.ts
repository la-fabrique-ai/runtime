// « Voir la sortie »: the output of the preparation of one executor, in the page, under the card of the executors. One executor at a time (a row of names to choose from); the text is
// the end of the output, in a box of a fixed height that scrolls, so opening it pushes what is below it down and moves nothing above. Drawn as text, never interpreted.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { OutputModel } from "../project/types.ts";
import { COLORS, MONO } from "../theme.ts";
import { WORDS } from "../words.ts";
import { shape } from "./skeleton.ts";
import { wheelBox } from "./wheel.ts";

const W = WORDS.projectPage.output;
export const OUTPUT_PX = 240;

const executorTab = (e: OutputModel["executors"][number], onPick: (name: string) => void) =>
  div().id(`output-executor-${e.name}`).flex_none().h(26).px(10).rounded(6).flex().items_center().text_size(12).cursor_pointer()
    .border_1().border_color(e.selected ? COLORS.accent : COLORS.line).bg(e.selected ? COLORS.accentSoft : "#00000000").text_color(e.selected ? COLORS.accentText : e.state === "failed" ? COLORS.warning : COLORS.muted)
    .on_click(() => onPick(e.name)).child(e.state === null ? e.name : `${e.name} · ${W.state[e.state] ?? e.state}`);

function body(model: OutputModel) {
  const b = model.body;
  if (b.kind === "none") return [div().h(OUTPUT_PX).text_size(12.5).text_color(COLORS.muted).child(W.none)];
  if (b.kind === "reading") return [v_flex().h(OUTPUT_PX).gap(8).child(shape(420, 10)).child(shape(300, 10)).child(shape(360, 10))];
  if (b.kind === "failed") return [div().h(OUTPUT_PX).text_size(12.5).text_color(COLORS.warning).child(`${W.failed} ${b.error}`)];
  const lines = b.lines.length === 0 ? [div().text_size(12).text_color(COLORS.muted).child(W.empty)]
    : b.lines.map((line) => div().flex_none().text_size(12).font_family(MONO).text_color(COLORS.text).child(line === "" ? " " : line));
  return [
    div().flex_none().text_size(11.5).text_color(COLORS.faint).child(b.head),
    wheelBox(v_flex().id("output-text").flex_none().h(OUTPUT_PX - 20).p(10).rounded(8).bg("#0F1218").border_1().border_color(COLORS.lineSoft).overflow_y_scrollbar()
      .children(b.clipped > 0 ? [div().flex_none().text_size(11.5).text_color(COLORS.faint).child(W.clipped(b.clipped))] : []).children(lines),
      { axis: "vertical", boxPx: OUTPUT_PX - 40, rows: b.lines.length + (b.clipped > 0 ? 1 : 0), rowPx: 19 }),
  ];
}

export function outputPanel(model: OutputModel, onPick: (name: string) => void) {
  return v_flex().id("project-output").flex_none().mt(8).p(14).gap(10).rounded(12).border_1().border_color(COLORS.line).bg(COLORS.card)
    .children(model.executors.length === 0 ? [] : [h_flex().flex_none().gap(8).items_center().flex_wrap().child(div().flex_none().text_size(12).text_color(COLORS.faint).child(W.executors)).children(model.executors.map((e) => executorTab(e, onPick)))])
    .children(body(model));
}
