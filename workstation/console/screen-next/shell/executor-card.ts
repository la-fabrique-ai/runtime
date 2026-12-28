// The card of an executor on the page « Équipe »: its name and badge, what it is busy with (cut by « … »), and a detail of up to three lines. Every card has the same
// height, so a text arriving or a state changing moves nothing; a card that opens a ticket is the whole card (a click), the others are not clickable.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { Badge, ExecutorCard } from "../team/executor-card.ts";
import { cardLines } from "../team/card-words.ts";
import { COLORS, TONES, type Tone } from "../theme.ts";
import { WORDS } from "../words.ts";
import { shape } from "./skeleton.ts";

export const CARD_HEIGHT = 140;
const DETAIL_HEIGHT = 60;

const BADGE_TONES: Record<Badge, Tone> = { working: "validate", free: "merge", aside: "alert", redone: "held", absent: "neutral" };

const badge = (which: Badge) => {
  const tone = TONES[BADGE_TONES[which]];
  return div().flex_none().h(22).px(10).rounded(11).border_1().border_color(`${tone.fg}66`).bg(tone.bg).text_size(11.5).font_semibold().text_color(tone.fg).child(WORDS.team.badges[which] ?? which);
};

export function executorCard(card: ExecutorCard, now: number, onOpen: (key: string) => void) {
  const lines = cardLines(card, now);
  const aside = card.badge === "aside";
  const body = v_flex().flex_1().min_w_0().h(CARD_HEIGHT).p(14).gap(8).rounded(10).border_1().border_color(aside ? `${TONES.alert.fg}88` : COLORS.lineSoft).bg(COLORS.card)
    .child(h_flex().h(22).gap(8).items_center().justify_between()
      .child(div().min_w_0().truncate().text_size(12.5).text_color(COLORS.muted).child(card.name))
      .child(badge(card.badge)))
    .child(div().h(20).truncate().text_size(14).font_semibold().text_color(COLORS.text).child(lines.title))
    .child(div().h(DETAIL_HEIGHT).overflow_hidden().text_size(12.5).text_color(COLORS.muted).child(lines.detail ?? ""));
  const key = card.opens;
  if (key === null) return body.id(`executor-${card.name}`);
  return body.id(`executor-${card.name}`).cursor_pointer().hover((style) => style.bg("#20242E")).tooltip(WORDS.tickets.openTitle(key)).on_click(() => onOpen(key));
}

/** The place of a card while the team is read: the card's own size, grey shapes where the text will be. */
export function skeletonCard(i: number) {
  return v_flex().id(`executor-skeleton-${i}`).flex_1().min_w_0().h(CARD_HEIGHT).p(14).gap(8).rounded(10).border_1().border_color(COLORS.lineSoft).bg(COLORS.card)
    .child(h_flex().h(22).items_center().justify_between().child(shape(70, 10)).child(shape(64, 22)))
    .child(div().h(20).child(shape(160 + (i % 3) * 40, 12)))
    .child(v_flex().h(DETAIL_HEIGHT).gap(8).child(shape(200, 10)).child(shape(120, 10)));
}
