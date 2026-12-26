// One line of the page « Tickets »: the whole line opens the ticket's page. Every line has the height of the others (one for the whole page, set by the width): the title
// and the second line are cut by « … » before the two pills, which have a width of their own and never move; a done or cancelled ticket has one pill and the other's place
// stays empty, so the columns line up. A title and a brief's name are drawn as text: nothing of them chooses a colour or a word.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { secondLine, type Pill, type TicketRow } from "../tickets/row.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { icon } from "./icon.ts";
import { shape } from "./skeleton.ts";

export const PILL_PX = 104;
/** A row's height, the same for every row of a width: two lines of text, or three when the second may fold (under 1200 px). */
export const rowHeight = (folds: boolean): number => (folds ? 80 : 62);

const pill = (text: string, fg: `#${string}`, border: `#${string}`, bg: `#${string}`) =>
  h_flex().flex_none().w(PILL_PX).h(22).px(6).rounded(5).items_center().justify_center().border_1().border_color(border).bg(bg).text_size(11.5).font_semibold().text_color(fg)
    .child(div().min_w_0().truncate().child(text));
const emptyPill = () => div().flex_none().w(PILL_PX).h(22);

const pills = (row: TicketRow) => [
  row.stage === null ? emptyPill() : pill(row.stage, COLORS.muted, COLORS.line, "#00000000"),
  row.state === null ? emptyPill() : pill(row.state.text, TONES[row.state.tone].fg, `${TONES[row.state.tone].fg}66`, TONES[row.state.tone].bg),
];

export function ticketRow(row: TicketRow, folds: boolean, onOpen: (row: TicketRow) => void) {
  const second = secondLine(row);
  const text = v_flex().flex_1().min_w_0().gap(2)
    .child(h_flex().h(20).gap(6).items_center()
      .child(div().flex_none().text_size(13.5).text_color(COLORS.muted).child(row.key))
      .child(div().min_w_0().truncate().text_size(13.5).font_semibold().text_color(COLORS.text).child(row.title))
      .children(row.priority === null ? [] : [div().flex_none().text_size(11.5).font_semibold().text_color(TONES[row.priority.tone].fg).child(row.priority.word)]))
    .child(folds
      ? div().h(36).overflow_hidden().text_size(12.5).text_color(COLORS.muted).child(second)
      : div().h(18).truncate().text_size(12.5).text_color(COLORS.muted).child(second));
  return h_flex().id(`ticket-row-${row.id}`).flex_none().h(rowHeight(folds)).px(14).gap(12).items_center().rounded(8).border_1().border_color(COLORS.lineSoft).bg(COLORS.card)
    .cursor_pointer().hover((style) => style.bg("#20242E")).tooltip(WORDS.tickets.openTitle(row.key)).on_click(() => onOpen(row))
    .child(text)
    .children(pills(row))
    .child(icon("chevron-right", 14, COLORS.faint));
}

/** The place of a ticket while the list is read: the line's own height, grey shapes where the text and the pills will be. */
export function skeletonTicketRow(folds: boolean, i: number) {
  return h_flex().id(`ticket-skeleton-${i}`).flex_none().h(rowHeight(folds)).px(14).gap(12).items_center().rounded(8).border_1().border_color(COLORS.lineSoft).bg(COLORS.card)
    .child(v_flex().flex_1().min_w_0().gap(8).child(shape(180 + (i % 3) * 60, 10)).child(shape(300 + (i % 4) * 50, 10)))
    .child(shape(PILL_PX, 22)).child(shape(PILL_PX, 22)).child(div().flex_none().w(14));
}
