// The page « Tickets »: the controls, the list of tickets (one line each, all of one height), « Afficher 20 tickets de plus » under the last one, and the three empty
// lists. Every state keeps the shape of the page: while the list is read, six grey lines of the size of a line hold the places and the pills keep their width; a list
// that cannot be read says so under the controls and keeps what was read. The Pilot's panel opens at the right, as on a ticket's page.
import { div } from "gpui-kit";
import type { FocusHandle } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { InputState, TextareaState } from "gpui-base";
import type { FilterId } from "../tickets/category.ts";
import { SORTS, type MenuKind, type SortId, type TicketsModel } from "../tickets/list-model.ts";
import type { TicketRow } from "../tickets/row.ts";
import type { PilotPanelModel } from "../ticket/pilot-model.ts";
import type { ShellWidths } from "../state/widths.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { listMenu } from "./list-menu.ts";
import { pageWithPanel } from "./page-with-panel.ts";
import { pilotPanel, type PilotPanelHandlers } from "./pilot-panel.ts";
import { titleBudget } from "../state/title-budget.ts";
import { skeletonTicketRow, ticketRow } from "./tickets-row.ts";
import { ticketsControls } from "./tickets-controls.ts";
import { newTicketForm, type NewTicketView } from "./new-ticket-form.ts";

export type TicketsHandlers = {
  onOpen(row: TicketRow): void; onFilter(id: FilterId): void; onSort(id: SortId): void; onBrief(name: string | null): void;
  onMore(): void; onClearFilter(): void; onClearSearch(): void; onNew(): void; onPilot(): void;
  onMenu(kind: MenuKind): void; onMenuClose(): void; onMenuKey(keystroke: string): void;
};
export type TicketsView = {
  model: TicketsModel;
  widths: ShellWidths;
  menu: { open: MenuKind | null; index: number; focus: FocusHandle | null };
  handlers: TicketsHandlers;
  pilot: { model: PilotPanelModel; field: TextareaState | null; handlers: PilotPanelHandlers } | null;
  /** The search field (null before the app gave it), and the message of a search that failed. */
  search: { field: InputState | null; error: string | null };
  /** « Nouveau ticket »: the small form, opened by the header's button. */
  form: NewTicketView;
};

const SKELETON_ROWS = 6;
const note = (text: string) => div().flex_none().px(12).py(8).rounded(8).border_1().border_color(COLORS.line).bg(COLORS.menu).text_size(12.5).text_color(COLORS.warning).child(text);

function emptyList(model: TicketsModel, handlers: TicketsHandlers) {
  const kind = model.empty;
  if (kind === null) return [];
  const words = WORDS.tickets.empty[kind];
  const gesture = kind === "project" ? button("tickets-empty-new", words.gesture, { primary: true, title: WORDS.tickets.newTicketTitle }, handlers.onNew)
    : button("tickets-empty-clear", words.gesture, {}, kind === "filter" ? handlers.onClearFilter : handlers.onClearSearch);
  return [v_flex().flex_none().items_start().pt(20).gap(6)
    .child(div().text_size(15).font_semibold().text_color(COLORS.text).child(words.title))
    .child(div().text_size(13).text_color(COLORS.muted).child(words.hint))
    .child(div().pt(8).child(gesture))];
}

function menus(view: TicketsView) {
  const { model, menu, handlers } = view;
  if (menu.open === "sort") {
    const lines = SORTS.map((id) => ({ id, label: WORDS.tickets.sorts[id]!, selected: model.view.sort === id }));
    return [listMenu("tickets-sort-menu", lines, menu.index, menu.focus, { top: 58, right: 140 }, { onChoose: (id) => handlers.onSort(id as SortId), onClose: handlers.onMenuClose, onKey: handlers.onMenuKey }, "")];
  }
  if (menu.open === "brief") {
    const lines = [{ id: "-1", label: WORDS.tickets.allBriefs, selected: model.view.brief === null }, ...model.briefs.map((name, i) => ({ id: String(i), label: name, selected: model.view.brief === name }))];
    return [listMenu("tickets-brief-menu", lines, menu.index, menu.focus, { top: 58, right: 24 },
      { onChoose: (id) => handlers.onBrief(id === "-1" ? null : model.briefs[Number(id)] ?? null), onClose: handlers.onMenuClose, onKey: handlers.onMenuKey }, "")];
  }
  return [];
}

export function ticketsPage(view: TicketsView) {
  const { model, handlers } = view;
  const folds = !view.widths.sideBeside;
  const notes = [
    ...(model.phase === "failed" ? [note(`${WORDS.tickets.unreadable} ${model.error ?? ""}`)] : []),
    ...(view.search.error !== null ? [note(`${WORDS.tickets.searchFailed} ${view.search.error}`)] : []),
    ...(model.stale !== null ? [note(`${WORDS.tickets.stale} ${model.stale}`)] : []),
  ];
  const more = model.more > 0 ? [h_flex().flex_none().justify_center().pt(8).child(button("tickets-more", WORDS.tickets.more(model.more), {}, handlers.onMore))] : [];
  const rows = model.phase === "reading" ? Array.from({ length: SKELETON_ROWS }, (_, i) => skeletonTicketRow(folds, i)) : model.rows.map((row) => ticketRow(row, folds, handlers.onOpen, titleBudget(view.widths, view.pilot !== null)));
  const body = v_flex().id("tickets-list").flex_1().min_h_0().overflow_y_scrollbar().px(24).pb(24).gap(8)
    .children(notes).children(rows).children(emptyList(model, handlers)).children(more);
  const main = v_flex().id("tickets-main").flex_1().min_w_0().h_full().relative()
    .child(ticketsControls(model, view.menu.open, { onFilter: handlers.onFilter, onMenu: handlers.onMenu, onClearSearch: handlers.onClearSearch }, view.widths.sideBeside, view.search.field))
    .children(newTicketForm(view.form))
    .child(body)
    .children(menus(view));
  return pageWithPanel("tickets-page", main, view.pilot === null ? null : pilotPanel(view.pilot.model, view.pilot.field, view.pilot.handlers), view.widths.panelOver);
}
