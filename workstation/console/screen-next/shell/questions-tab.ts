// « Questions »: every question and its answer. What the host does not give (date, author, type, step) is said once and never drawn.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { QuestionItem, QuestionsModel } from "../ticket/tab-questions.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { documentShape } from "./document-view.ts";
import { quote } from "./follow-head.ts";

const label = (text: string) => div().text_size(11).font_semibold().text_color(COLORS.faint).child(text.toUpperCase());

function item(q: QuestionItem, i: number, group: string) {
  const w = WORDS.questions;
  return v_flex().id(`question-${group}-${i}`).flex_none().p(14).gap(8).rounded(12).border_1().border_color(q.answer === null ? TONES.question.fg : COLORS.line).bg(q.answer === null ? TONES.question.bg : COLORS.card)
    .child(div().text_size(12).text_color(COLORS.faint).child(q.from === "pilot" ? w.pilot : w.executor(q.subtask)))
    .child(quote(q.text))
    .children(q.context === "" ? [] : [div().pl(10).text_size(12).text_color(COLORS.faint).child(q.context)])
    .children(q.answer !== null ? [label(w.answer), div().text_size(13).text_color(COLORS.text).child(q.answer)]
      : [div().text_size(12.5).text_color(COLORS.muted).child(w.noAnswer),
        ...(q.choices.length === 0 ? [] : [h_flex().flex_wrap().gap(6).child(div().text_size(12).text_color(COLORS.faint).child(w.proposals)).children(q.choices.map((c, j) => div().id(`question-${group}-${i}-c${j}`).px(8).py(3).rounded(8).border_1().border_color(COLORS.line).text_size(12).text_color(COLORS.muted).child(c)))])]);
}

export function questionsTab(m: QuestionsModel) {
  const w = WORDS.questions;
  if (m.reading) return documentShape();
  const none = m.open.length + m.answered.length === 0;
  return v_flex().id("questions-tab").flex_none().gap(12).w_full().max_w(760)
    .children(none ? [div().text_size(13).text_color(COLORS.faint).child(w.none)] : [])
    .children(m.open.length === 0 ? [] : [label(w.open), ...m.open.map((q, i) => item(q, i, "open")), div().text_size(12).text_color(COLORS.faint).child(w.answerIn)])
    .children(m.answered.length === 0 ? [] : [label(w.answered), ...m.answered.map((q, i) => item(q, i, "done"))])
    .child(div().text_size(12).text_color(COLORS.faint).child(w.missing));
}
