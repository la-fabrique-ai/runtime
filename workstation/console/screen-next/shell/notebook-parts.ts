// Small pieces the page « Carnet » draws more than once: the pill of an importance or an urgency, the date's place, a ticket number (a link only when it is of the expected form),
// and the words of a kind or an author. Every text here is an agent's, drawn as text: nothing of it chooses a colour or opens anything, only `openKey` makes a link.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { TicketRef } from "../notebook/subjects.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";

const W = WORDS.notebookPage;
export const PILL_PX = 74;
export const DATE_PX = 86;

export const kindWord = (kind: string): string => W.kinds[kind] ?? kind;
export const authorWord = (author: string): string => W.authors[author] ?? author;

/** The pill at a row's left: the importance of a subject, the urgency of an observation (« — » when it is not, said by the caller), the reason of a set-aside one. Same size always. */
export function pill(text: string, tone: "high" | "medium" | "low" | "urgent" | "plain") {
  const style = tone === "high" || tone === "urgent" ? { fg: TONES.alert.fg, bg: TONES.alert.bg, border: `${TONES.alert.fg}66` as const }
    : tone === "medium" ? { fg: TONES.held.fg, bg: TONES.held.bg, border: `${TONES.held.fg}66` as const }
    : { fg: COLORS.muted, bg: "#00000000" as const, border: COLORS.line };
  return h_flex().flex_none().w(PILL_PX).h(22).px(6).rounded(11).items_center().justify_center().border_1().border_color(style.border).bg(style.bg)
    .text_size(11.5).font_semibold().text_color(style.fg).child(div().min_w_0().truncate().child(text));
}

/** The date's place at a row's right: a pill of fixed width, empty when the width is small (the date leaves the line) or the date is not one. */
export const datePill = (age: string | null, shown: boolean) =>
  shown ? h_flex().flex_none().w(DATE_PX).h(22).px(6).rounded(11).items_center().justify_center().border_1().border_color(COLORS.lineSoft).text_size(11.5).text_color(COLORS.muted)
    .child(div().min_w_0().truncate().child(age === null ? "" : W.ago(age))) : div().flex_none().w(0);

/** A ticket number: a link that opens the ticket's page when it is of the expected form, plain text otherwise. */
export function ticketLink(id: string, ref: TicketRef, onOpen: (key: string) => void) {
  const base = div().flex_none().text_size(12.5).font_semibold();
  const key = ref.openKey;
  return key === null ? base.text_color(COLORS.muted).child(ref.text)
    : base.id(id).text_color(COLORS.accentText).cursor_pointer().hover((style) => style.text_color("#FFFFFF")).tooltip(W.detail.openTicket(key)).on_click(() => onOpen(key)).child(ref.text);
}
