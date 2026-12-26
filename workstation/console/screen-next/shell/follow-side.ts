// The right column of « Suivi »: « Vos gestes et l’équipe » (what the engine can date, newest first, and what it cannot say) and « Commenter » (read by the
// agent at its next mission; nothing stops). Under the sub-tasks at 960 px. A comment's text is a quote: a datum, never a gesture.
import { div } from "gpui-kit";
import { Textarea, type TextareaState } from "gpui-base";
import { h_flex, v_flex } from "gpui-base";
import type { JournalLine } from "../ticket/journal.ts";
import { ageWords } from "../state/since.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { quote } from "./follow-head.ts";
import { shape } from "./skeleton.ts";

export const SIDE_PX = 340;
const DOT: Record<JournalLine["who"], `#${string}`> = { you: TONES.validate.fg, team: TONES.question.fg, forge: TONES.held.fg };

function entry(line: JournalLine, now: number, i: number) {
  return h_flex().id(`journal-${i}`).flex_none().gap(10).items_start().py(6)
    .child(div().flex_none().mt(5).w(8).h(8).rounded(4).bg(DOT[line.who]))
    .child(v_flex().flex_1().min_w_0().gap(2)
      .child(div().text_size(13).text_color(COLORS.text).child(line.text))
      .children(line.quoted === null ? [] : [quote(line.quoted)])
      .child(div().text_size(11.5).text_color(COLORS.faint).child(WORDS.follow.journal.ago(WORDS.follow.journal.who[line.who]!, ageWords(Math.max(0, now - line.at))))));
}

export function followSide(journal: JournalLine[] | null, replacement: boolean, comment: { show: boolean; field: TextareaState | null; busy: boolean; onSend(): void }, now: number, below: boolean) {
  const j = WORDS.follow.journal;
  const list = journal === null
    ? [shape(280, 12), shape(240, 12), shape(260, 12)]
    : journal.length === 0 ? [div().text_size(13).text_color(COLORS.faint).child(j.none)] : journal.map((l, i) => entry(l, now, i));
  const box = v_flex().id("follow-journal").flex_none().gap(6).p(16).rounded(12).border_1().border_color(COLORS.line).bg(COLORS.card)
    .child(div().text_size(11).font_semibold().text_color(COLORS.faint).child((replacement ? j.titleReplacement : j.title).toUpperCase()))
    .children(list)
    .children(journal === null ? [] : [div().pt(6).text_size(11.5).text_color(COLORS.faint).child(j.missing)]);
  const c = WORDS.follow.comment;
  const write = !comment.show ? [] : [v_flex().id("follow-comment").flex_none().gap(8).p(16).rounded(12).border_1().border_color(COLORS.line).bg(COLORS.card)
    .child(div().text_size(11).font_semibold().text_color(COLORS.faint).child(c.title.toUpperCase()))
    .child(div().text_size(12).text_color(COLORS.muted).child(c.note))
    .children(comment.field === null ? [] : [div().w_full().min_h(64).child(Textarea.new(comment.field))])
    .child(h_flex().child(button("follow-comment-send", comment.busy ? c.sending : c.send, { primary: true, disabled: comment.busy }, comment.onSend)))];
  return v_flex().flex_none().gap(14).w(below ? 620 : SIDE_PX).children([box, ...write]);
}
