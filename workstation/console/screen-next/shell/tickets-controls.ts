// The controls above the list of tickets: the search field (with « Effacer » when it holds a text), the sort (« Pertinence » while a search is typed), the brief filter,
// then the filter pills with their counts and, beside them (under them from 1200 px down), the one line that says what the page is doing: that it reads, or the result
// of the search. The pills keep a least width while the list is read, grow with a long number (one line, up to four digits), scroll sideways rather than wrap, and the line under them keeps its height.
import { div } from "gpui-kit";
import { h_flex, Input, v_flex } from "gpui-base";
import type { InputState } from "gpui-base";
import type { FilterId } from "../tickets/category.ts";
import type { MenuKind, TicketsModel } from "../tickets/list-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { icon } from "./icon.ts";
import { wheelBox } from "./wheel.ts";

export type ControlHandlers = { onFilter(id: FilterId): void; onMenu(kind: MenuKind): void; onClearSearch(): void };

/** The count's least width (a short number or none keeps it): the pill grows with a longer number, on one line, up to four digits. */
const COUNT_PX = 22;
const countText = (count: number | null): string => (count === null ? "" : count > 9999 ? "9999+" : String(count));

function select(id: string, label: string, text: string, width: number, open: boolean, handlers: ControlHandlers, kind: MenuKind, title?: string) {
  const box = h_flex().id(id).flex_none().w(width).h(34).px(12).gap(8).items_center().justify_between().rounded(8).border_1().border_color(open ? COLORS.accent : COLORS.line).bg(COLORS.rail)
    .cursor_pointer().hover((style) => style.bg(COLORS.card)).on_click(() => handlers.onMenu(kind))
    .child(div().min_w_0().truncate().text_size(13).font_semibold().text_color(COLORS.text).child(text)).child(icon("chevron-down", 12, COLORS.muted));
  return h_flex().flex_none().gap(8).items_center().child(div().text_size(12.5).text_color(COLORS.muted).child(label)).child(title === undefined ? box : box.tooltip(title));
}

function chip(model: TicketsModel, filter: FilterId, count: number | null, handlers: ControlHandlers) {
  const on = model.view.filter === filter;
  return h_flex().id(`tickets-filter-${filter}`).flex_none().whitespace_nowrap().h(28).pl(12).pr(10).gap(6).items_center().rounded(14).border_1().border_color(on ? COLORS.accent : COLORS.line)
    .bg(on ? COLORS.accentSoft : "#00000000").cursor_pointer().hover((style) => style.bg(on ? COLORS.accentSoft : COLORS.card)).on_click(() => handlers.onFilter(filter))
    .child(div().text_size(12.5).font_semibold().text_color(on ? COLORS.text : COLORS.muted).child(WORDS.tickets.filters[filter]!))
    .child(div().flex_none().min_w(COUNT_PX).whitespace_nowrap().text_size(12).font_semibold().text_color(on ? COLORS.accentText : COLORS.faint).child(countText(count)));
}

/** What the page says beside the pills: that it reads, or the result of the search (the text quoted is the one the engine answered, shown as text). */
function phrase(model: TicketsModel): string {
  if (model.phase === "reading") return WORDS.tickets.reading;
  return model.phrase === null ? "" : WORDS.tickets.result(model.phrase.found, model.phrase.total, model.phrase.text);
}

export function ticketsControls(model: TicketsModel, open: MenuKind | null, handlers: ControlHandlers, sideBeside: boolean, field: InputState | null) {
  const searching = model.view.search !== "";
  const search = h_flex().id("tickets-search").flex_1().min_w_0().gap(8).items_center()
    .child(div().flex_1().min_w_0().child(field === null ? div().h(34) : Input.new(field)))
    .children(searching ? [button("tickets-search-clear", WORDS.tickets.clearSearch, { title: WORDS.tickets.clearSearchTitle }, handlers.onClearSearch)] : []);
  const sort = select("tickets-sort", WORDS.tickets.sort, searching ? WORDS.tickets.relevance : WORDS.tickets.sorts[model.view.sort]!, 150, open === "sort", handlers, "sort");
  const brief = select("tickets-brief", WORDS.tickets.brief, model.view.brief ?? WORDS.tickets.allBriefs, 96, open === "brief", handlers, "brief", WORDS.tickets.briefTitle);
  const line = phrase(model);
  const chips = wheelBox(h_flex().id("tickets-filters").min_w_0().overflow_x_scroll().gap(8).items_center().children(model.filters.map((f) => chip(model, f.id, f.count, handlers))), { axis: "horizontal", boxPx: null });
  // Beside the pills from 1200 px; under them below it, where its line is kept whether it says something or not.
  const said = div().h(18).flex_none().min_w_0().truncate().text_size(12.5).text_color(COLORS.muted).child(line);
  return v_flex().flex_none().px(24).pt(20).pb(12).gap(12)
    .child(h_flex().gap(16).items_center().child(search).child(sort).child(brief))
    .child(sideBeside ? h_flex().gap(12).items_center().child(chips).child(said) : v_flex().gap(8).child(chips).child(said));
}
