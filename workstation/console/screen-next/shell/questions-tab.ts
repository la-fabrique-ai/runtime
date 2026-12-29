// « Questions »: every question of the ticket. An open one is a card the width of the page: who asks, then the question whole (a fenced block of its text as a
// block of its own, in a fixed-width font), the context quieter, then the options, the recommended answer already picked and « Autre réponse » opening a
// field; the answered ones are folded below. The text is an agent's: plain blocks, no link, no image, no button it makes. What the host does not give (the
// type and the step of a question) draws nothing, and no sentence says it is missing.
import { div } from "gpui-kit";
import { Textarea, h_flex, v_flex, type TextareaState } from "gpui-base";
import type { QuestionItem, QuestionsModel } from "../ticket/tab-questions.ts";
import { parseDocument, plain } from "../ticket/document.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { block, documentShape } from "./document-view.ts";
import { button } from "./button.ts";

const label = (text: string) => div().text_size(11).font_semibold().text_color(COLORS.faint).child(text.toUpperCase());
const pill = (id: string, text: string, tone?: { fg: `#${string}`; bg: `#${string}` }) =>
  div().id(id).flex_none().px(10).py(3).rounded(10).border_1().border_color(tone?.fg ?? COLORS.line).bg(tone?.bg ?? COLORS.card).text_size(12).text_color(tone?.fg ?? COLORS.muted).child(text);

/** `field`: the draft of this question (none yet: the place is kept and the field comes at the next drawing). `order`: the questions in the order they were first shown. `picked`/`onPick`: the option chosen. `onSend`: the picked answer, by the human's gesture only. */
export type QuestionsView = {
  field(q: QuestionItem): TextareaState | undefined;
  order(questions: QuestionItem[]): QuestionItem[];
  picked(q: QuestionItem): number | "other";
  onPick(q: QuestionItem, which: number | "other"): void;
  onSend(q: QuestionItem): void;
  answeredOpen(): boolean;
  onToggleAnswered(): void;
};

const radio = (on: boolean) => div().flex_none().w(16).h(16).rounded(8).border_1().border_color(on ? COLORS.accentText : COLORS.faint).items_center().justify_center()
  .children(on ? [div().w(8).h(8).rounded(4).bg(COLORS.accentText)] : []);

/** The question's own text as blocks: paragraphs, and a block of code only on a fence. Never cut. */
const body = (id: string, text: string) => v_flex().id(`${id}-text`).gap(8).children(parseDocument(text).map((b, i) => block(b, i)));

function option(id: string, on: boolean, enabled: boolean, onPick: () => void, title: string, pillText: string | null, extra: ReturnType<typeof div>[]) {
  const card = v_flex().id(id).w_full().p(12).gap(8).rounded(8).border_1().border_color(on ? COLORS.accent : COLORS.line).bg(on ? COLORS.accentSoft : COLORS.card);
  return (enabled ? card.cursor_pointer().on_click(onPick) : card)
    .child(h_flex().gap(10).items_center().child(radio(on)).child(div().text_size(14).font_semibold().text_color(COLORS.text).child(title))
      .children(pillText === null ? [] : [pill(`${id}-rec`, pillText)])).children(extra);
}

/** What answers an open question: its options, the picked one marked, and « Répondre ». Nothing here makes a state: the field comes from the drafts, made before. */
function answerZone(q: QuestionItem, busy: string | null, view: QuestionsView) {
  const w = WORDS.questions;
  const id = `question-${q.kind}-${q.id}`;
  const picked = view.picked(q);
  const f = view.field(q);
  const choices = q.choices.map((c, j) => option(`${id}-c${j}`, picked === j, true, () => view.onPick(q, j), plain(c), j === 0 ? w.recommended(q.from) : null, []));
  const other = q.choices.length === 0 ? null : option(`${id}-other`, picked === "other", true, () => view.onPick(q, "other"), w.other, null,
    picked === "other" && f !== undefined ? [div().w_full().min_h(64).child(Textarea.new(f))] : []);
  const free = q.choices.length > 0 || f === undefined ? [] : [div().w_full().min_h(64).child(Textarea.new(f))];
  return v_flex().gap(8).child(label(w.yourAnswer)).children(choices).children(other === null ? [] : [other]).children(free)
    .child(h_flex().justify_end().child(button(`${id}-send`, busy === "answer" ? WORDS.follow.gestures.answering : w.reply, { primary: true, disabled: busy !== null, minWidth: 110 }, () => view.onSend(q))));
}

function item(q: QuestionItem, busy: string | null, view: QuestionsView) {
  const w = WORDS.questions;
  const id = `question-${q.kind}-${q.id}`;
  const open = q.answer === null;
  const context = plain(q.context);
  const pills = [
    ...(open ? [pill(`${id}-wait`, w.waiting, TONES.held)] : []),
    pill(`${id}-from`, q.from === "pilot" ? w.pilot : w.executor(q.subtask)),
    ...(q.type === undefined ? [] : [pill(`${id}-type`, q.type)]),
    ...(q.step === undefined ? [] : [div().id(`${id}-step`).text_size(12.5).text_color(COLORS.muted).child(q.step)]),
  ];
  return v_flex().id(id).flex_none().w_full().p(16).gap(12).rounded(12).border_1().border_color(open ? TONES.question.fg : COLORS.line).bg(open ? TONES.question.bg : COLORS.card)
    .child(h_flex().flex_wrap().gap(8).items_center().children(pills))
    .child(body(id, q.text))
    .children(context === "" ? [] : [div().id(`${id}-context`).text_size(12).text_color(COLORS.faint).child(context)])
    .children(q.answer !== null ? [label(w.answer), div().text_size(13).text_color(COLORS.text).child(plain(q.answer))]
      : q.canAnswer ? [answerZone(q, busy, view)]
        : [div().text_size(12.5).text_color(COLORS.muted).child(w.noAnswer),
          ...q.choices.map((c, j) => div().id(`${id}-c${j}`).text_size(12.5).text_color(COLORS.muted).child(plain(c)))]);
}

export function questionsTab(m: QuestionsModel, busy: string | null, view: QuestionsView) {
  const w = WORDS.questions;
  if (m.reading) return documentShape();
  const none = m.open.length + m.answered.length === 0;
  const folded = view.answeredOpen();
  return v_flex().id("questions-tab").flex_none().gap(12).w_full()
    .children(none ? [div().text_size(13).text_color(COLORS.faint).child(w.none)] : [])
    .children(view.order(m.open).map((q) => item(q, busy, view)))
    .children(m.answered.length === 0 ? [] : [
      h_flex().id("questions-answered").cursor_pointer().on_click(() => view.onToggleAnswered()).gap(6).child(label(`${folded ? "▾" : "▸"} ${w.answeredFold(m.answered.length)}`)),
      ...(folded ? m.answered.map((q) => item(q, busy, view)) : []),
    ]);
}
