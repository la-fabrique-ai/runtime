// A card of lines, each saying what is in place with its gesture at the right. A gesture that opens the terminal ends with « › »; one that acts on the page does not. The page's lines are
// all of one shape: a label column, the value (and under it, smaller, what it means), the gestures. A line being read keeps that shape in grey.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { Gesture, Row } from "../project/types.ts";
import { COLORS, MONO } from "../theme.ts";
import { ciEditor, type CiHandlers } from "./project-ci-field.ts";
import { shape } from "./skeleton.ts";

type Element = ReturnType<typeof div>;
export type RowHandlers = { onGesture(gesture: Gesture): void; ci?: CiHandlers };

const LABEL_PX = 150;
const TONE = { normal: COLORS.text, missing: COLORS.warning, quiet: COLORS.muted } as const;

/** A gesture: accent text, with « › » when it opens the terminal. */
export function gestureLink(gesture: Gesture, handlers: RowHandlers) {
  return div().id(`gesture-${gesture.id}`).flex_none().text_size(12.5).text_color(COLORS.accentText).cursor_pointer().hover((style) => style.text_color(COLORS.text))
    .tooltip(gesture.kind === "terminal" ? "forge project" : gesture.label).on_click(() => handlers.onGesture(gesture)).child(gesture.kind === "terminal" ? `${gesture.label} ›` : gesture.label);
}

export function cardRow(row: Row, handlers: RowHandlers, last: boolean) {
  const line = (el: Element) => (last ? el : el.border_b_1().border_color(COLORS.lineSoft));
  const label = div().flex_none().w(LABEL_PX).text_size(12.5).text_color(COLORS.muted).child(row.label);
  if (row.reading) {
    return line(h_flex().id(`row-${row.id}`).flex_none().min_h(56).px(16).py(10).gap(16).items_center())
      .child(label).child(v_flex().flex_1().gap(6).child(shape(220, 14)).child(shape(320, 10)));
  }
  if (row.editor !== undefined && handlers.ci !== undefined) return line(h_flex().id(`row-${row.id}`).flex_none().min_h(56).px(16).py(10).gap(16).items_center()).child(label).child(ciEditor(row.editor, handlers.ci));
  const value = div().text_size(14).font_semibold().text_color(TONE[row.tone]).child(row.value);
  return line(h_flex().id(`row-${row.id}`).flex_none().min_h(56).px(16).py(10).gap(16).items_center())
    .child(label)
    .child(v_flex().flex_1().min_w_0().gap(2).child(row.mono ? value.font_family(MONO).text_size(13) : value)
      .children(row.detail === null ? [] : [div().text_size(12).text_color(row.detailTone === "missing" ? COLORS.warning : COLORS.muted).child(row.detail)]))
    .child(h_flex().flex_none().gap(14).items_center().children(row.gestures.map((g) => gestureLink(g, handlers))));
}

/** The card: a frame and the rows under an optional head (a repository's name and pills). A line separates the rows, none under the last. */
export function card(id: string, head: Element | null, rows: Row[], handlers: RowHandlers, under: { after: number; el: Element }[] = [], first: Element[] = []) {
  const body = rows.flatMap((row, i) => [cardRow(row, handlers, i === rows.length - 1), ...under.filter((u) => u.after === i).map((u) => u.el)]);
  return v_flex().id(id).flex_none().rounded(12).border_1().border_color(COLORS.line).bg(COLORS.card).overflow_hidden()
    .children(head === null ? [] : [head]).children(first).children(body);
}
