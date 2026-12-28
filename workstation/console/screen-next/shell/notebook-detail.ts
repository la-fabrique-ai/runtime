// A subject opened under its line: its text, who wrote it and when, its observations (the first three, then « tout afficher »), its files and the tickets it comes from, and the place of the two
// gestures that come with the brief « du carnet au brief » (« Retenir pour un brief », « Écarter »): drawn off, with the sentence that says so, and they do nothing.
// From 1200 px the text and the observations are on the left and the files and tickets on the right; under it everything is on one column. Every text is an agent's, drawn as text.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { ObservationLine, SubjectDetail } from "../notebook/subjects.ts";
import { COLORS, MONO } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { authorWord, kindWord, ticketLink } from "./notebook-parts.ts";

const W = WORDS.notebookPage;
export type DetailHandlers = { onShowAll(id: string): void; onTicket(key: string): void };
const FILES_SHOWN = 4;

const heading = (text: string) => div().flex_none().text_size(11).font_semibold().text_color(COLORS.faint).child(text.toUpperCase());

function observationLine(o: ObservationLine, handlers: DetailHandlers) {
  return h_flex().id(`notebook-detail-obs-${o.id}`).flex_none().h(28).gap(12).items_center().border_b_1().border_color(COLORS.lineSoft)
    .child(div().flex_none().w(56).child(ticketLink(`notebook-detail-ticket-${o.id}`, o.ticket, handlers.onTicket)))
    .child(div().flex_1().min_w_0().truncate().text_size(12.5).font_semibold().text_color(COLORS.text).child(o.title))
    .child(div().flex_none().text_size(12).text_color(COLORS.muted).child(`${o.urgent ? `${W.urgent} · ` : ""}${kindWord(o.kind)}`));
}

function observations(detail: SubjectDetail, id: string, handlers: DetailHandlers) {
  const total = detail.observations.length + detail.hidden;
  return v_flex().flex_none().gap(6)
    .child(heading(`${W.observationsOf} · ${total + detail.unread}`))
    .child(v_flex().children(detail.observations.map((o) => observationLine(o, handlers))))
    .children(detail.hidden > 0 ? [button(`notebook-showall-${id}`, W.showAll(detail.hidden), {}, () => handlers.onShowAll(id))] : [])
    .children(detail.unread > 0 ? [div().text_size(12).text_color(COLORS.faint).child(W.detail.unread(detail.unread))] : []);
}

function filesAndTickets(detail: SubjectDetail, handlers: DetailHandlers) {
  const shown = detail.files.slice(0, FILES_SHOWN);
  const rest = detail.files.length - shown.length;
  return v_flex().flex_none().gap(8)
    .child(heading(`${W.detail.files} · ${detail.files.length}`))
    .child(v_flex().gap(2).children(shown.map((f) => div().min_w_0().truncate().text_size(12).font_family(MONO).text_color(COLORS.text).child(f))))
    .children(rest > 0 ? [div().text_size(12).text_color(COLORS.faint).child(W.detail.more(rest))] : [])
    .child(heading(W.detail.tickets))
    .child(h_flex().flex_wrap().gap(6).children(detail.tickets.map((t, i) =>
      h_flex().flex_none().h(22).px(8).rounded(5).items_center().border_1().border_color(COLORS.line).child(ticketLink(`notebook-origin-${i}`, t, handlers.onTicket)))));
}

/** The two gestures to come: drawn, off, in the place they will have, with the sentence that says when they arrive. */
const reserved = () => h_flex().flex_none().gap(8).items_center().pt(4)
  .child(button("notebook-keep", W.reserved.keep, { disabled: true }, () => {}))
  .child(button("notebook-dismiss", W.reserved.dismiss, { disabled: true }, () => {}))
  .child(div().flex_1().min_w_0().truncate().text_size(12).text_color(COLORS.faint).child(W.reserved.note));

export function notebookDetail(detail: SubjectDetail, wide: boolean, handlers: DetailHandlers, id: string, age: string | null) {
  const left = v_flex().flex_1().min_w_0().gap(14)
    .child(div().text_size(13.5).text_color(COLORS.text).child(detail.text))
    .child(div().text_size(12).text_color(COLORS.muted).child(W.detail.writtenAt(age)))
    .child(observations(detail, id, handlers));
  const body = wide
    ? h_flex().gap(28).items_start().child(left).child(div().flex_none().w(300).child(filesAndTickets(detail, handlers)))
    : v_flex().gap(14).child(left).child(filesAndTickets(detail, handlers));
  return v_flex().id(`notebook-detail-${id}`).flex_none().px(16).py(14).gap(14).border_t_1().border_color(COLORS.line).bg(COLORS.page).child(body).child(reserved());
}
