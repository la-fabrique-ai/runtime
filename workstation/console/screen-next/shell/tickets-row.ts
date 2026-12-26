// One line of the page « Tickets »: the whole line opens the ticket's page. Every line has the height of the others (one for the whole page, set by the width): the title
// and the second line are cut by « … » before the two pills, which have a width of their own and never move; a done or cancelled ticket has one pill and the other's place
// stays empty, so the columns line up. A title and a brief's name are drawn as text: nothing of them chooses a colour or a word.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { secondLine, type TicketRow } from "../tickets/row.ts";
import { hasMarks, partsOf, type Part } from "../tickets/marks.ts";
import type { ShellWidths } from "../state/widths.ts";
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

/**
 * About how many characters of a title a row shows before its pills, for the width the window has (an estimate: Herdr measures no text for us). Used only to decide
 * whether a passage the search found would fall in the cut part, so the title is cut at the start instead.
 */
export function titleBudget(widths: ShellWidths, pilotOpen: boolean): number {
  const page = widths.sideBeside ? 1000 : 640;
  return Math.max(20, Math.floor((page - (pilotOpen ? 340 : 0) - 2 * PILL_PX - 130) / 7.4));
}

const MARK = COLORS.warning;
const spans = (parts: Part[], color: `#${string}`) => parts.map((part, i) => div().flex_none().whitespace_nowrap().text_color(part.mark ? MARK : color).child(part.text));

export function ticketRow(row: TicketRow, folds: boolean, onOpen: (row: TicketRow) => void, budget: number) {
  const second = secondLine(row);
  const found = row.found;
  // A title with passages found is drawn in parts (the passages in the colour of a mark), cut by « … » at the start or the end; without any, as a plain truncated text.
  const title = found !== undefined && hasMarks(found.title)
    ? h_flex().min_w_0().overflow_hidden().text_size(13.5).font_semibold().children(spans(partsOf(row.title, found.title, budget), COLORS.text))
    : div().min_w_0().truncate().text_size(13.5).font_semibold().text_color(COLORS.text).child(row.title);
  const key = found !== undefined && hasMarks(found.number)
    ? h_flex().flex_none().text_size(13.5).children(spans(partsOf(row.key, found.number, null), COLORS.muted))
    : div().flex_none().text_size(13.5).text_color(COLORS.muted).child(row.key);
  const marked = found !== undefined && hasMarks(found.brief) && row.brief.kind === "set";
  const line = marked
    ? h_flex().min_w_0().overflow_hidden().text_size(12.5).children(spans(briefParts(row, found!.brief), COLORS.muted))
    : null;
  const text = v_flex().flex_1().min_w_0().gap(2)
    .child(h_flex().h(20).gap(6).items_center()
      .child(key)
      .child(title)
      .children(row.priority === null ? [] : [div().flex_none().text_size(11.5).font_semibold().text_color(TONES[row.priority.tone].fg).child(row.priority.word)]))
    .child(line !== null ? div().h(folds ? 36 : 18).overflow_hidden().child(line) : folds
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

/** The second line with the brief's name in parts: « brief « », the name (its passages marked), the rest. */
function briefParts(row: TicketRow, passages: { from: number; to: number }[]): Part[] {
  if (row.brief.kind !== "set") return [{ text: secondLine(row), mark: false }];
  const { name, more } = row.brief;
  const sentence = secondLine(row);
  const whole = WORDS.tickets.brief1(name, more);
  const at = sentence.indexOf(whole);
  if (at < 0) return [{ text: sentence, mark: false }];
  const open = whole.indexOf(name);
  return [
    { text: sentence.slice(0, at + open), mark: false },
    ...partsOf(name, passages, null),
    { text: sentence.slice(at + open + name.length), mark: false },
  ];
}
