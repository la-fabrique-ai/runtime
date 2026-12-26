// The foot of « Revue », always in view under the scrolling page: the previous step, « marquer comme vue, étape suivante », how many steps are seen, and on the right « Demander des correctifs »
// and « Livrer… ». The buttons are there (off) while the code is read: nothing jumps. The marks decide nothing: no button here depends on them. « Livrer… » opens a terminal on forge ship (nothing is
// signed or pushed by the console); it is off, with the reason, when the host does not offer it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { DecideModel } from "../ticket/decide-model.ts";
import type { ReviewModel } from "../ticket/review-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { icon } from "./icon.ts";

const r = WORDS.review;
export type FootHandlers = { onPrev(): void; onMark(): void; onFixes(): void; onShip(): void; onRelaunch(): void; onAccept(): void };

export function reviewFoot(m: ReviewModel, fixes: boolean, decideOffers: DecideModel, wide: boolean, h: FootHandlers) {
  const f = m.foot;
  const mark = h_flex().id("review-mark").flex_none().h(30).px(12).gap(8).rounded(8).items_center().border_1().border_color(COLORS.line).text_size(13).font_semibold().text_color(COLORS.text)
    .child(icon("check", 13, COLORS.muted)).child(div().child(f.atLast ? r.markLast : r.markNext));
  const markButton = f.canMark ? mark.cursor_pointer().hover((s) => s.bg(COLORS.card)).on_click(() => h.onMark()) : mark.opacity(0.5);
  const prev = button("review-prev-step", r.prev, { disabled: !f.canPrev }, () => h.onPrev());
  const count = div().id("review-seen").flex_1().min_w_0().text_size(12.5).text_color(COLORS.muted).child(`${f.total === 0 ? "" : `${r.seenOf(f.seen, f.total)} · `}${r.notPushed}`);
  // Each decision is there only when the host offers it; « Livrer… » says what it does before the click. Nothing here reads a mark or a box: the steps seen decide none of them.
  const decide = [
    button("review-fixes", r.fixes, { disabled: !fixes || f.busy }, () => h.onFixes()),
    ...(decideOffers.relaunch === null ? [] : [button("review-relaunch", r.relaunch, { title: r.relaunchTitle }, () => h.onRelaunch())]),
    ...(decideOffers.accept === null ? [] : [button("review-accept", r.accept, { title: r.acceptTitle }, () => h.onAccept())]),
    ...(decideOffers.ship === null ? [button("review-ship", r.ship, { primary: true, disabled: true, title: r.shipOff }, () => undefined)] : [button("review-ship", r.ship, { primary: true, title: r.shipTitle }, () => h.onShip())]),
  ];
  const frame = v_flex().id("review-foot").flex_none().w_full().px(24).py(14).gap(10).border_t_1().border_color(COLORS.lineSoft).bg(COLORS.page);
  // Wide: one line, as the 1440 px mock-up. Half a screen: two lines, the steps above and the count with the two decisions below, as the 960 px one.
  if (wide) return frame.child(h_flex().w_full().gap(10).items_center().child(prev).child(markButton).child(count).children(decide));
  return frame.child(h_flex().w_full().gap(10).items_center().child(prev).child(markButton))
    .child(h_flex().w_full().gap(10).items_center().child(count).children(decide));
}
