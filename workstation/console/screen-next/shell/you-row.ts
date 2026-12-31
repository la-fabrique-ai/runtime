// One row of « À vous »: a tile in the colour of what is asked, what is asked in words, the ticket and its title, the sentence of context in a
// place reserved for two lines, the stage and since when, and the gestures (on the right; below the text when the page is narrow).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { Gesture } from "../you/gestures.ts";
import type { YouRow } from "../you/rows.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { icon } from "./icon.ts";
import { shape } from "./skeleton.ts";
import { titleText } from "./inline-text.ts";

export const CONTEXT_PX = 36;
export type RowHandlers = { onGesture(row: YouRow, gesture: Gesture): void; /** A click on the row's text (not on a gesture) opens the ticket's page. */ onOpen(row: YouRow): void; busy: { id: string; kind: string } | null };

export function gestureLabel(row: YouRow, gesture: Gesture): string {
  if (gesture.kind === "start") return WORDS.gestures.start(row.key, row.version);
  if (gesture.kind === "resume") return WORDS.gestures.resume(row.key, row.version);
  return WORDS.gestures[gesture.kind];
}

function gestureButton(row: YouRow, gesture: Gesture, handlers: RowHandlers) {
  const here = gesture.where === "here";
  const busy = handlers.busy !== null;
  const mine = handlers.busy?.id === row.id && handlers.busy.kind === gesture.kind;
  const title = gesture.kind === "start" ? WORDS.gestures.startTitle(row.key, row.version) : gesture.kind === "resume" ? WORDS.gestures.resumeTitle(row.key, row.version) : undefined;
  return button(`gesture-${row.id}-${gesture.kind}`, mine ? WORDS.gestures.busy : gestureLabel(row, gesture), { primary: gesture.primary, disabled: here && busy, ...(title === undefined ? {} : { title }) }, () => handlers.onGesture(row, gesture));
}

export function youRow(row: YouRow, below: boolean, handlers: RowHandlers) {
  const tone = TONES[row.tone];
  const context = row.context.kind === "reading"
    ? v_flex().h(CONTEXT_PX).gap(6).pt(3).child(shape(380, 10)).child(shape(260, 10))
    : div().h(CONTEXT_PX).overflow_hidden().text_size(12.5).text_color(COLORS.muted).child(row.context.kind === "text" ? row.context.text : "");
  const gestures = h_flex().flex_none().gap(8).items_center().children(row.gestures.map((g) => gestureButton(row, g, handlers)));
  const text = v_flex().id(`row-open-${row.id}`).flex_1().min_w_0().gap(4).cursor_pointer().on_click(() => handlers.onOpen(row))
    .child(h_flex().gap(8).items_center()
      .child(div().flex_none().text_size(12).font_semibold().text_color(tone.fg).child(row.verb))
      .child(div().flex_none().text_size(12).text_color(COLORS.faint).child(row.key))
      .child(div().min_w_0().truncate().text_size(12).text_color(COLORS.faint).child(row.stage === null ? "" : `· ${WORDS.stage[row.stage] ?? row.stage}`))
      .children(row.screenUnseen ? [div().id(`row-unseen-${row.id}`).flex_none().text_size(12).font_semibold().text_color(TONES.alert.fg).tooltip(WORDS.qa.screenUnseenTitle).child(WORDS.qa.screenUnseen)] : []))
    .child(div().h(20).truncate().text_size(14.5).font_semibold().text_color(COLORS.text).child(titleText(row.title)))
    .child(context)
    .child(div().h(16).text_size(11.5).text_color(row.long ? COLORS.alert : COLORS.faint).child(row.since));
  const tile = h_flex().flex_none().w(36).h(36).rounded(10).items_center().justify_center().bg(tone.bg).child(icon(row.icon, 18, tone.fg));
  const head = h_flex().gap(14).items_start().child(tile).child(text).children(below ? [] : [gestures]);
  return v_flex().id(`row-${row.id}`).flex_none().px(20).py(14).gap(10).border_b_1().border_color(COLORS.lineSoft)
    .child(head)
    .children(below ? [h_flex().pl(50).child(gestures)] : []);
}
