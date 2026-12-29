// The view « Dépendances » of the page « Équipe »: four bands from top to bottom (running, leaving next, waiting for a ticket, further), the most urgent on the left, cards that wrap
// inside their band, a page that scrolls down only. No line is drawn between cards (see `docs/console.md`): a held card has a coloured edge on its left and says which ticket it
// waits for, and passing over a card lights its neighbours. A card has the same size whatever it says (text is not measured: the title is cut), so nothing moves when data arrive.
import { titleText } from "./inline-text.ts";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { ShellWidths } from "../state/widths.ts";
import type { DepsBand, DepsCard, DepsViewModel, Segment } from "../team/deps-view.ts";
import { ROW_GAP, HEADER_HEIGHT } from "../team/queue-layout.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { bannerSlot } from "./queue-list.ts";
import { shape } from "./skeleton.ts";

const d = WORDS.team.deps;
const YELLOW = TONES.held;
export const CARD_HEIGHT = 100;
export const CARD_GAP = 10;
/** A card is 252 px wide from 1200 px (four to a row on a 1440 px window), 196 px under it (three to a row at 960 px). */
export const cardWidth = (widths: ShellWidths): number => (widths.sideBeside ? 252 : 196);

const SEGMENT_COLORS: Record<Segment, `#${string}`> = { done: TONES.merge.fg, dev: "#8B7CF6", todo: "#4A5160" };
const LIT = { fill: "#1E2438", edge: COLORS.accent } as const;

export type DepsHandlers = { onOpen(key: string): void; onHover(key: string, on: boolean): void; onToggle(band: number): void };
export type DepsView = { model: DepsViewModel; widths: ShellWidths; handlers: DepsHandlers };

const bars = (card: DepsCard) => h_flex().flex_none().h(10).gap(3).items_center().children(card.segments.map((s) => div().flex_none().w(14).h(4).rounded(2).bg(SEGMENT_COLORS[s])));

/** The coloured edge on the left of a card (one colour for a border cannot differ from the others, so the edge is its own strip): none when nothing holds the card, solid when a ticket holds it, dashes in yellow behind a ticket that waits for the human. */
function thread(card: DepsCard) {
  const strip = div().flex_none().w(4).h_full().rounded_l(8);
  if (card.yellow) return strip.bg(YELLOW.fg);
  if (card.behindHuman) return v_flex().flex_none().w(4).h_full().gap(3).children(Array.from({ length: 10 }, () => div().flex_none().w(4).h(6).rounded(2).bg(YELLOW.fg)));
  return card.dashed ? strip.bg(COLORS.accent) : strip.bg("#00000000");
}

function depsCard(card: DepsCard, index: number, widths: ShellWidths, h: DepsHandlers) {
  const lit = card.role !== null;
  const border: `#${string}` = card.role === "self" ? LIT.edge : lit ? (`${LIT.edge}AA` as const) : card.yellow ? (`${YELLOW.fg}99` as const) : card.behindHuman ? (`${YELLOW.fg}55` as const) : COLORS.lineSoft;
  const fill = lit ? LIT.fill : card.yellow ? YELLOW.bg : COLORS.card;
  const warm = card.yellow || card.behindHuman;
  const head = h_flex().flex_none().h(20).gap(8).items_center()
    .child(div().flex_none().text_size(12.5).font_semibold().text_color(card.yellow ? YELLOW.fg : COLORS.muted).child(card.key))
    .child(card.priority === null ? div().flex_none() : h_flex().flex_none().h(18).px(6).rounded(5).items_center().border_1().border_color(`${TONES[card.priority.tone].fg}66`).text_size(11).font_semibold().text_color(TONES[card.priority.tone].fg).child(div().child(card.priority.word)))
    .child(div().flex_1().min_w_0().truncate().text_size(11.5).text_color(warm ? YELLOW.fg : COLORS.accentText).child(card.waitsFor === null ? "" : d.waitsFor(card.waitsFor.key, card.waitsFor.more)));
  const content = v_flex().flex_1().min_w_0().h_full().px(8).py(8).gap(4)
    .child(head)
    .child(div().flex_none().h(18).truncate().text_size(13).font_semibold().text_color(COLORS.text).child(titleText(card.title)))
    .child(bars(card))
    .child(div().flex_none().h(16).truncate().text_size(11.5).text_color(warm ? YELLOW.fg : COLORS.muted).child(card.loop ? d.loop : card.line));
  const base = h_flex().id(`deps-card-${card.openKey ?? `n${index}`}`).flex_none().w(cardWidth(widths)).h(CARD_HEIGHT).rounded(8).overflow_hidden()
    .border_1().border_color(border).bg(fill)
    .on_hover((hovered) => h.onHover(card.key, hovered))
    .child(thread(card)).child(content);
  const shaped = card.dashed || card.behindHuman ? base.border_dashed() : base;
  const key = card.openKey;
  return key === null ? shaped : shaped.cursor_pointer().tooltip(WORDS.team.queue.openTitle(key)).on_click(() => h.onOpen(key));
}

function bandSection(band: DepsBand, widths: ShellWidths, h: DepsHandlers) {
  const title = div().id(`deps-band-${band.index}`).flex_none().h(HEADER_HEIGHT).pt(8).text_size(11).font_semibold().text_color(COLORS.faint).child(d.bandCount(band.name, band.count).toUpperCase());
  if (band.folded) {
    return v_flex().flex_none().child(title).child(h_flex().id(`deps-fold-${band.index}`).flex_none().h(36).px(14).gap(10).items_center().rounded(8).border_1().border_dashed().border_color(COLORS.line)
      .cursor_pointer().hover((s) => s.bg("#20242E")).tooltip(d.unfoldTitle).on_click(() => h.onToggle(band.index))
      .child(div().flex_1().min_w_0().truncate().text_size(12.5).text_color(COLORS.muted).child(band.foldLine))
      .child(div().flex_none().text_size(12.5).font_semibold().text_color(COLORS.accentText).child(d.unfold)));
  }
  // A band with no card keeps the height of its title and a line: the four bands are always there, so none appears or leaves.
  const body = band.cards.length === 0 ? div().flex_none().h(8) : h_flex().flex_none().flex_wrap().gap(CARD_GAP).children(band.cards.map((c, i) => depsCard(c, i, widths, h)));
  return v_flex().flex_none().child(title).child(body);
}

/** Under the title of the queue section: the banner's slot, the four bands and the note. */
export function depsBody(view: DepsView) {
  const { model } = view;
  switch (model.phase) {
    case "reading": return [bannerSlot(null, () => {}), ...[0, 1, 2].map((i) => v_flex().id(`deps-skeleton-${i}`).flex_none().w(cardWidth(view.widths)).h(CARD_HEIGHT).px(10).gap(8).justify_center().rounded(8).border_1().border_color(COLORS.lineSoft).bg(COLORS.card).child(shape(120 + i * 30, 10)).child(shape(160, 10)))];
    case "failed": return [div().text_size(14).text_color(COLORS.warning).child(WORDS.team.queue.failed), div().text_size(13).text_color(COLORS.faint).child(model.error)];
    case "ready": return [bannerSlot(model.banner, view.handlers.onOpen), ...model.bands.map((b) => bandSection(b, view.widths, view.handlers)),
      div().flex_none().pt(8).gap(ROW_GAP).text_size(12.5).text_color(COLORS.muted).child(d.note)];
  }
}
