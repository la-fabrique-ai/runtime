// The foot of « Revue », always in view under the scrolling page: the previous step, « marquer comme vue, étape suivante », how many steps are seen, and on the right « Demander des correctifs »
// and « Livrer… ». The buttons are there (off) while the code is read: nothing jumps. The marks decide nothing: no button here depends on them. « Livrer… » opens a terminal on forge ship and
// is wired by the next piece: here it is shown off with what it will do, never as a button that does nothing.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { ReviewModel } from "../ticket/review-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { icon } from "./icon.ts";

const r = WORDS.review;
export type FootHandlers = { onPrev(): void; onMark(): void; onFixes(): void };

export function reviewFoot(m: ReviewModel, fixes: boolean, h: FootHandlers) {
  const f = m.foot;
  const mark = h_flex().id("review-mark").flex_none().h(30).px(12).gap(8).rounded(8).items_center().border_1().border_color(COLORS.line).text_size(13).font_semibold().text_color(COLORS.text)
    .child(icon("check", 13, COLORS.muted)).child(div().child(f.atLast ? r.markLast : r.markNext));
  const markButton = f.canMark ? mark.cursor_pointer().hover((s) => s.bg(COLORS.card)).on_click(() => h.onMark()) : mark.opacity(0.5);
  return h_flex().id("review-foot").flex_none().w_full().px(24).py(14).gap(10).items_center().flex_wrap().border_t_1().border_color(COLORS.lineSoft).bg(COLORS.page)
    .child(button("review-prev-step", r.prev, { disabled: !f.canPrev }, () => h.onPrev()))
    .child(markButton)
    .child(div().id("review-seen").flex_1().min_w_0().text_size(12.5).text_color(COLORS.muted).child(`${f.total === 0 ? "" : `${r.seenOf(f.seen, f.total)} · `}${r.notPushed}`))
    .child(button("review-fixes", r.fixes, { disabled: !fixes || f.busy }, () => h.onFixes()))
    .child(button("review-ship", r.ship, { primary: true, disabled: true, title: r.shipOff }, () => undefined));
}
