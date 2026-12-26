// The controls above the list of tickets: the search field, the sort, the brief filter, then the filter pills with their counts and, beside them (under them from
// 1200 px down), the one line that says what the page is doing. The search is not wired yet (the next piece of this ticket): the field is drawn in the place of the mock-up
// but dimmed, it takes no text and it says so on hover, so it never looks like a field that listens and does not answer. The pills keep their width while the list is read
// (the count has a place of its own), and the line under them keeps its height.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { FilterId } from "../tickets/category.ts";
import type { MenuKind, TicketsModel } from "../tickets/list-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { icon } from "./icon.ts";

export type ControlHandlers = { onFilter(id: FilterId): void; onMenu(kind: MenuKind): void };

/** The count's place: a width of its own, so a number arriving (or growing by a digit) moves nothing. */
const COUNT_PX = 22;
const countText = (count: number | null): string => (count === null ? "" : count > 999 ? "999+" : String(count));

function select(id: string, label: string, text: string, width: number, open: boolean, handlers: ControlHandlers, kind: MenuKind, title?: string) {
  const box = h_flex().id(id).flex_none().w(width).h(34).px(12).gap(8).items_center().justify_between().rounded(8).border_1().border_color(open ? COLORS.accent : COLORS.line).bg(COLORS.rail)
    .cursor_pointer().hover((style) => style.bg(COLORS.card)).on_click(() => handlers.onMenu(kind))
    .child(div().min_w_0().truncate().text_size(13).font_semibold().text_color(COLORS.text).child(text)).child(icon("chevron-down", 12, COLORS.muted));
  return h_flex().flex_none().gap(8).items_center().child(div().text_size(12.5).text_color(COLORS.muted).child(label)).child(title === undefined ? box : box.tooltip(title));
}

function chip(model: TicketsModel, filter: FilterId, count: number | null, handlers: ControlHandlers) {
  const on = model.view.filter === filter;
  return h_flex().id(`tickets-filter-${filter}`).flex_none().h(28).pl(12).pr(10).gap(6).items_center().rounded(14).border_1().border_color(on ? COLORS.accent : COLORS.line)
    .bg(on ? COLORS.accentSoft : "#00000000").cursor_pointer().hover((style) => style.bg(on ? COLORS.accentSoft : COLORS.card)).on_click(() => handlers.onFilter(filter))
    .child(div().text_size(12.5).font_semibold().text_color(on ? COLORS.text : COLORS.muted).child(WORDS.tickets.filters[filter]!))
    .child(div().flex_none().w(COUNT_PX).text_size(12).font_semibold().text_color(on ? COLORS.accentText : COLORS.faint).child(countText(count)));
}

/** What the page says beside the pills: that it reads; the phrase of a search's result is the next piece's. */
function phrase(model: TicketsModel): string {
  return model.phase === "reading" ? WORDS.tickets.reading : "";
}

export function ticketsControls(model: TicketsModel, open: MenuKind | null, handlers: ControlHandlers, sideBeside: boolean) {
  const search = h_flex().id("tickets-search").flex_1().min_w_0().h(34).px(12).gap(8).items_center().rounded(8).border_1().border_color(COLORS.line).bg(COLORS.rail).opacity(0.55)
    .tooltip(WORDS.tickets.searchSoon)
    .child(icon("search", 14, COLORS.faint)).child(div().min_w_0().truncate().text_size(13).text_color(COLORS.faint).child(WORDS.tickets.search));
  const sort = select("tickets-sort", WORDS.tickets.sort, WORDS.tickets.sorts[model.view.sort]!, 150, open === "sort", handlers, "sort");
  const brief = select("tickets-brief", WORDS.tickets.brief, model.view.brief ?? WORDS.tickets.allBriefs, 96, open === "brief", handlers, "brief", WORDS.tickets.briefTitle);
  const line = phrase(model);
  const chips = h_flex().flex_wrap().gap(8).items_center().children(model.filters.map((f) => chip(model, f.id, f.count, handlers)));
  // Beside the pills from 1200 px; under them below it, where its line is kept whether it says something or not.
  const said = div().h(18).flex_none().text_size(12.5).text_color(COLORS.muted).child(line);
  return v_flex().flex_none().px(24).pt(20).pb(12).gap(12)
    .child(h_flex().gap(16).items_center().child(search).child(sort).child(brief))
    .child(sideBeside ? h_flex().gap(12).items_center().child(chips).child(said) : v_flex().gap(8).child(chips).child(said));
}
