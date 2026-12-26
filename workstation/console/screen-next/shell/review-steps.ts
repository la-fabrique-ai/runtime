// The row of steps of « Revue »: ONE line, a pill per step (its number, its title, a dot in the colour of its sensitivity, a tick once seen). When they do not all fit it is a carousel: the row slides inside a
// window that clips (it never wraps and never hides a step in a menu), the step in hand at the centre with its neighbours in view; an arrow at each end slides it without changing the step, off when there is
// nothing more on that side; « 3 sur 7 » says where we are. The colour of a dot is the host's sensitivity, never a text.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { PILL_TITLE_MAX } from "../ticket/carousel.ts";
import type { Pill, ReviewModel } from "../ticket/review-model.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { icon } from "./icon.ts";

const r = WORDS.review;
export type StepsHandlers = { onStep(index: number): void; onSlide(first: number): void };

export const dotColor = (s: Pill["sensitivity"]): `#${string}` => (s === "high" ? TONES.alert.fg : s === "normal" ? TONES.held.fg : s === "low" ? COLORS.faint : COLORS.line);
const cut = (title: string): string => { const chars = [...title]; return chars.length > PILL_TITLE_MAX ? `${chars.slice(0, PILL_TITLE_MAX - 1).join("")}…` : title; };

function pill(p: Pill, onStep: (i: number) => void) {
  const title = p.generated ? r.misc : cut(p.title);
  return h_flex().id(`review-pill-${p.index}`).flex_none().h(30).px(12).gap(7).items_center().rounded(8).border_1().cursor_pointer()
    .border_color(p.current ? COLORS.accent : COLORS.line).bg(p.current ? COLORS.accentSoft : "#00000000").on_click(() => onStep(p.index))
    .children(p.seen ? [icon("check", 12, TONES.review.fg)] : [])
    .child(div().flex_none().text_size(12.5).text_color(p.current ? COLORS.accentText : COLORS.muted).child(String(p.n)))
    .child(div().flex_none().text_size(12.5).font_semibold().text_color(p.current ? COLORS.text : COLORS.muted).child(title))
    .child(div().flex_none().w(7).h(7).rounded(4).bg(dotColor(p.sensitivity)));
}

const arrow = (id: string, name: "chevron-left" | "chevron-right", on: boolean, title: string, onPress: () => void) => {
  const base = h_flex().id(id).flex_none().w(34).h(30).rounded(8).border_1().border_color(COLORS.line).items_center().justify_center().tooltip(title);
  return on ? base.cursor_pointer().hover((s) => s.bg(COLORS.card)).on_click(() => onPress()).child(icon(name, 16, COLORS.text)) : base.opacity(0.35).child(icon(name, 16, COLORS.faint));
};

export function reviewSteps(m: ReviewModel, h: StepsHandlers) {
  const shown = m.pills.slice(m.row.first, m.row.last + 1);
  // `overflow_hidden` + no wrap: whatever the estimate of a pill's width, the row stays on one line and clips.
  const window = h_flex().id("review-pills").flex_1().min_w_0().overflow_hidden().flex_nowrap().gap(8).items_center()
    .justify_center().children(shown.map((p) => pill(p, h.onStep)));
  if (!m.row.overflow) return h_flex().id("review-steps").flex_none().w_full().gap(8).items_center().child(window);
  return h_flex().id("review-steps").flex_none().w_full().gap(8).items_center()
    .child(arrow("review-prev", "chevron-left", m.row.canPrev, r.slideLeft, () => h.onSlide(m.row.first - 1)))
    .child(window)
    .child(arrow("review-next", "chevron-right", m.row.canNext, r.slideRight, () => h.onSlide(m.row.first + 1)))
    .child(div().id("review-position").flex_none().text_size(12.5).text_color(COLORS.muted).child(r.position(m.row.position, m.row.total)));
}
