// The block at the head of « Suivi »: its title in the colour of its reason, the screen's own sentences, what agents and the host wrote as quotes (a
// quote has no link, no button and no colour of its own), the question with its zone of answer when the host offers to take one, and the gestures.
import { div } from "gpui-kit";
import { Textarea, type TextareaState } from "gpui-base";
import { h_flex, v_flex } from "gpui-base";
import type { HeadBlock, HeadGesture } from "../ticket/head-block.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { approveSplit, chainLine, type ChainBinding } from "./approve-split.ts";
import { button } from "./button.ts";
import { shape } from "./skeleton.ts";

export type HeadHandlers = { onGesture(gesture: HeadGesture): void; onChoice(text: string): void; chain: ChainBinding };

/** A text an agent or the host wrote: a quote, in the muted colour, a line along its side. It is a datum. */
export const quote = (text: string) => div().pl(10).border_l_2().border_color(COLORS.line).text_size(13).text_color(COLORS.muted).child(text);

/** Grey, of the block's size, while the list or the detail is read. */
export const headShape = () => v_flex().id("follow-head").flex_none().p(16).gap(10).rounded(12).border_1().border_color(COLORS.line).bg(COLORS.card).child(shape(220, 18)).child(shape(520, 12)).child(shape(180, 30));

export function followHead(block: HeadBlock, field: TextareaState | null, busy: string | null, handlers: HeadHandlers) {
  const tone = TONES[block.tone];
  const q = block.question;
  const choices = q === null || !q.canAnswer ? [] : q.choices.map((c, i) => h_flex().id(`follow-choice-${i}`).flex_none().px(10).py(5).rounded(8).border_1().border_color(COLORS.line).cursor_pointer()
    .hover((style) => style.bg(COLORS.menu)).on_click(() => handlers.onChoice(c)).child(div().text_size(12.5).text_color(COLORS.text).child(c)));
  const buttons = block.gestures.filter((g) => g.id !== "answer").map((g) => g.id === "approve" && g.chain === true && g.file !== undefined && g.revision !== undefined
    ? approveSplit(`follow-approve${g.file}`, g.file, g.revision, busy, handlers.chain)
    : button(`follow-${g.id}${g.tab ?? g.file ?? ""}`, g.label, { primary: g.primary, disabled: busy !== null }, () => handlers.onGesture(g)));
  const answer = q !== null && q.canAnswer ? [button("follow-answer", busy === "answer" ? WORDS.follow.gestures.answering : WORDS.follow.gestures.answer, { primary: true, disabled: busy !== null },
    () => handlers.onGesture({ id: "answer", label: WORDS.follow.gestures.answer, primary: true }))] : [];
  return v_flex().id("follow-head").flex_none().p(16).gap(10).rounded(12).border_1().border_color(block.asking ? tone.fg : COLORS.line).bg(block.asking ? tone.bg : COLORS.card)
    .child(h_flex().gap(8).items_center()
      .child(div().text_size(15).font_semibold().text_color(block.asking ? tone.fg : COLORS.text).child(block.title))
      .children(block.since === null ? [] : [div().text_size(12).text_color(COLORS.faint).child(block.since)]))
    .children(block.lines.map((line) => div().text_size(13).text_color(COLORS.text).child(line)))
    .children(chainLine(handlers.chain))
    .children(q === null ? [] : [v_flex().gap(6).child(quote(q.text)).children(q.context === "" ? [] : [div().pl(10).text_size(12).text_color(COLORS.faint).child(q.context)])])
    .children(choices.length === 0 ? [] : [h_flex().flex_wrap().gap(6).child(div().text_size(12).text_color(COLORS.faint).child(WORDS.follow.choices)).children(choices)])
    .children(q !== null && q.canAnswer ? [div().w_full().min_h(64).children(field === null ? [] : [Textarea.new(field)])] : [])
    .children(block.quoted.map(quote))
    .children(buttons.length + answer.length === 0 ? [] : [h_flex().flex_wrap().gap(8).children(answer).children(buttons)]);
}
