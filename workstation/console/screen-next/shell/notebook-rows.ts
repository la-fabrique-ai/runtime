// The rows of the page « Carnet »: a subject (with its detail under it when it is the one opened), an observation, a set-aside one, and the grey place of a row while the notebook is read.
// A row has one height for a width; the date leaves the line when the page is narrow (under 1200 px) and the detail goes on a single column.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { ObservationRow, SetAsideRow } from "../notebook/page-model.ts";
import type { SubjectRow } from "../notebook/subjects.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { notebookDetail, type DetailHandlers } from "./notebook-detail.ts";
import { authorWord, datePill, kindWord, pill, PILL_PX, DATE_PX, ticketLink } from "./notebook-parts.ts";
import { shape } from "./skeleton.ts";

const W = WORDS.notebookPage;
export const ROW_PX = 62;
export type RowHandlers = DetailHandlers & { onToggle(id: string): void };

const second = (parts: string[]) => div().h(18).min_w_0().truncate().text_size(12.5).text_color(COLORS.muted).child(parts.join(" · "));
const frame = (id: string, open: boolean) => v_flex().id(id).flex_none().rounded(8).border_1().border_color(open ? COLORS.accent : COLORS.lineSoft).bg(open ? COLORS.accentSoft : COLORS.card).overflow_hidden();

export function subjectRow(row: SubjectRow, wide: boolean, handlers: RowHandlers) {
  const head = h_flex().id(`notebook-subject-${row.id}`).flex_none().h(ROW_PX).px(14).gap(12).items_center().cursor_pointer().hover((style) => style.bg(row.open ? COLORS.accentSoft : "#20242E"))
    .on_click(() => handlers.onToggle(row.id))
    .child(pill(row.urgent ? W.urgent : W.importance[row.importance] ?? row.importance, row.urgent ? "urgent" : row.importance))
    .child(v_flex().flex_1().min_w_0().gap(2)
      .child(div().h(20).min_w_0().truncate().text_size(13.5).font_semibold().text_color(COLORS.text).child(row.title))
      .child(second([kindWord(row.kind), W.files(row.files)])))
    .child(div().flex_none().text_size(12.5).text_color(COLORS.muted).child(W.seen(row.seen)))
    .child(datePill(row.age, wide));
  const card = frame(`notebook-card-${row.id}`, row.open).child(head);
  return row.detail === null ? card : card.child(notebookDetail(row.detail, wide, handlers, row.id, row.age));
}

export function observationRow(row: ObservationRow, wide: boolean, onTicket: (key: string) => void) {
  return h_flex().id(`notebook-observation-${row.id}`).flex_none().h(ROW_PX).px(14).gap(12).items_center().rounded(8).border_1().border_color(COLORS.lineSoft).bg(COLORS.card)
    .child(row.urgent ? pill(W.urgent, "urgent") : pill("—", "plain"))
    .child(v_flex().flex_1().min_w_0().gap(2)
      .child(div().h(20).min_w_0().truncate().text_size(13.5).font_semibold().text_color(COLORS.text).child(row.title))
      .child(h_flex().h(18).min_w_0().gap(6).items_center().overflow_hidden().text_size(12.5).text_color(COLORS.muted)
        .child(div().flex_none().child(`${kindWord(row.kind)} · ${W.files(row.files.length)} ·`))
        .child(ticketLink(`notebook-obs-ticket-${row.id}`, row.ticket, onTicket))))
    .child(div().flex_none().text_size(12.5).text_color(COLORS.muted).child(authorWord(row.author)))
    .child(datePill(row.age, wide));
}

export function setAsideRow(row: SetAsideRow, wide: boolean, onTicket: (key: string) => void) {
  const covers = row.ref === null ? div().h(18) : h_flex().h(18).gap(6).items_center().text_size(12.5).text_color(COLORS.muted).child(div().flex_none().child(W.coveredBy)).child(ticketLink(`notebook-covered-${row.observation}`, row.ref, onTicket));
  return h_flex().id(`notebook-aside-${row.observation}`).flex_none().h(ROW_PX).px(14).gap(12).items_center().rounded(8).border_1().border_color(COLORS.lineSoft).bg(COLORS.card)
    .child(pill(W.reasons[row.reason] ?? row.reason, "plain"))
    .child(v_flex().flex_1().min_w_0().gap(2)
      .child(div().h(20).min_w_0().truncate().text_size(13.5).font_semibold().text_color(COLORS.text).child(row.title ?? row.observation))
      .child(covers))
    .child(datePill(row.age, wide));
}

/** The place of a row while the notebook is read: the row's own height, grey shapes where the text will be. */
export function skeletonRow(i: number) {
  return h_flex().id(`notebook-skeleton-${i}`).flex_none().h(ROW_PX).px(14).gap(12).items_center().rounded(8).border_1().border_color(COLORS.lineSoft).bg(COLORS.card)
    .child(shape(PILL_PX, 22))
    .child(v_flex().flex_1().min_w_0().gap(8).child(shape(220 + (i % 3) * 70, 10)).child(shape(140 + (i % 4) * 40, 10)))
    .child(shape(DATE_PX, 22));
}
