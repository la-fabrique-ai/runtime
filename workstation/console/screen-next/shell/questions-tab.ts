// « Questions »: every question and its answer. What the host does not give (date, author, type, step) is said once and never drawn.
import { div } from "gpui-kit";
import { Textarea, h_flex, v_flex, type TextareaState } from "gpui-base";
import type { QuestionItem, QuestionsModel } from "../ticket/tab-questions.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { documentShape } from "./document-view.ts";
import { button } from "./button.ts";
import { quote } from "./follow-head.ts";

const label = (text: string) => div().text_size(11).font_semibold().text_color(COLORS.faint).child(text.toUpperCase());

/** `field`: the draft of this question, the one « Suivi »'s head uses too (none yet: the place is kept and the field comes at the next drawing). `order`: the questions in the order they were first shown. */
export type QuestionsView = {
  field(q: QuestionItem): TextareaState | undefined;
  order(questions: QuestionItem[]): QuestionItem[];
  onChoice(q: QuestionItem, text: string): void;
  onSend(q: QuestionItem): void;
};

/** What answers an open question: its proposals as buttons (a click fills the field, sends nothing), the field, « Envoyer ». */
function answerZone(q: QuestionItem, busy: string | null, view: QuestionsView) {
  const w = WORDS.questions;
  const id = `question-${q.kind}-${q.id}`;
  const choices = q.choices.map((c, j) => h_flex().id(`${id}-c${j}`).flex_none().px(10).py(5).rounded(8).border_1().border_color(COLORS.line).cursor_pointer()
    .hover((style) => style.bg(COLORS.menu)).on_click(() => view.onChoice(q, c)).child(div().text_size(12.5).text_color(COLORS.text).child(c)));
  return [
    ...(choices.length === 0 ? [] : [h_flex().flex_wrap().gap(6).child(div().text_size(12).text_color(COLORS.faint).child(w.proposals)).children(choices)]),
    div().w_full().min_h(64).children((() => { const f = view.field(q); return f === undefined ? [] : [Textarea.new(f)]; })()),
    h_flex().child(button(`${id}-send`, busy === "answer" ? WORDS.follow.gestures.answering : WORDS.follow.gestures.answer, { primary: true, disabled: busy !== null }, () => view.onSend(q))),
  ];
}

function item(q: QuestionItem, busy: string | null, view: QuestionsView) {
  const w = WORDS.questions;
  const open = q.answer === null;
  return v_flex().id(`question-${q.kind}-${q.id}`).flex_none().p(14).gap(8).rounded(12).border_1().border_color(open ? TONES.question.fg : COLORS.line).bg(open ? TONES.question.bg : COLORS.card)
    .child(div().text_size(12).text_color(COLORS.faint).child(q.from === "pilot" ? w.pilot : w.executor(q.subtask)))
    .child(quote(q.text))
    .children(q.context === "" ? [] : [div().pl(10).text_size(12).text_color(COLORS.faint).child(q.context)])
    .children(q.answer !== null ? [label(w.answer), div().text_size(13).text_color(COLORS.text).child(q.answer)]
      : q.canAnswer ? answerZone(q, busy, view)
        : [div().text_size(12.5).text_color(COLORS.muted).child(w.noAnswer),
          ...(q.choices.length === 0 ? [] : [h_flex().flex_wrap().gap(6).child(div().text_size(12).text_color(COLORS.faint).child(w.proposals)).children(q.choices.map((c, j) => div().id(`question-${q.kind}-${q.id}-c${j}`).px(8).py(3).rounded(8).border_1().border_color(COLORS.line).text_size(12).text_color(COLORS.muted).child(c)))])]);
}

export function questionsTab(m: QuestionsModel, busy: string | null, view: QuestionsView) {
  const w = WORDS.questions;
  if (m.reading) return documentShape();
  const none = m.open.length + m.answered.length === 0;
  return v_flex().id("questions-tab").flex_none().gap(12).w_full().max_w(760)
    .children(none ? [div().text_size(13).text_color(COLORS.faint).child(w.none)] : [])
    .children(m.open.length === 0 ? [] : [label(w.open), ...view.order(m.open).map((q) => item(q, busy, view))])
    .children(m.answered.length === 0 ? [] : [label(w.answered), ...m.answered.map((q) => item(q, busy, view))])
    .child(div().text_size(12).text_color(COLORS.faint).child(w.missing));
}
