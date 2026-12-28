// The page « Briefs »: the search and the tabs, then the blocks of the tab in their order (`BLOCKS`: the one for the drafts will be added to the list), each keeping its place and
// its size while it is read (grey shapes). A search that failed and a list that could not be read say so in a line and keep what was shown. The Pilot's panel opens at the right as on
// the other pages: beside the page from 1360 px, over it under.
import { div } from "gpui-kit";
import type { InputState, TextareaState } from "gpui-base";
import { v_flex } from "gpui-base";
import type { BriefsModel, BlockId, DepositedRow, SortId, TabId } from "../briefs/page-model.ts";
import type { PilotPanelModel } from "../ticket/pilot-model.ts";
import type { ShellWidths } from "../state/widths.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { briefsControls } from "./briefs-controls.ts";
import { depositedBlock } from "./briefs-deposited.ts";
import { localBlock, type LocalHandlers } from "./briefs-local.ts";
import { pageWithPanel } from "./page-with-panel.ts";
import { pilotPanel, type PilotPanelHandlers } from "./pilot-panel.ts";
import type { Loadable } from "../state/loadable.ts";
import type { Change } from "../store/briefs-store.ts";

export type BriefsHandlers = LocalHandlers & { onTab(id: TabId): void; onSort(next: SortId): void; onClearSearch(): void; onPilot(): void; onOpenBrief(row: DepositedRow): void };
export type BriefsView = {
  model: BriefsModel;
  widths: ShellWidths;
  handlers: BriefsHandlers;
  rereading: boolean;
  change: { name: string; read: Loadable<Change> } | null;
  pilot: { model: PilotPanelModel; field: TextareaState | null; handlers: PilotPanelHandlers } | null;
  search: { field: InputState | null; error: string | null };
};

const note = (text: string) => div().flex_none().px(12).py(8).rounded(8).border_1().border_color(COLORS.line).bg(COLORS.menu).text_size(12.5).text_color(COLORS.warning).child(text);

export function briefsPage(view: BriefsView) {
  const { model, handlers } = view;
  const narrow = !view.widths.sideBeside;
  const other: SortId = model.view.sort === "recent" ? "name" : "recent";
  const dep = model.deposited;
  const found = dep.kind === "ready" || model.local.kind === "ready" ? (model.local.kind === "ready" ? model.local.rows.length : 0) + (dep.kind === "ready" ? dep.rows.length : 0) : 0;
  const phrase = model.searching ? WORDS.briefs.result(found, model.view.search) : model.deposited.kind === "reading" && model.local.kind === "reading" ? WORDS.briefs.reading : "";
  const blocks: Record<BlockId, () => ReturnType<typeof v_flex>> = {
    local: () => localBlock({ block: model.local, sent: model.sent, sending: model.sending, rereading: view.rereading, change: view.change, narrow, handlers }),
    deposited: () => depositedBlock({ block: model.deposited, sort: model.view.sort, searching: model.searching, narrow, empty: null, onOpen: handlers.onOpenBrief }),
  };
  const notes = view.search.error !== null ? [note(`${WORDS.briefs.searchFailed} ${view.search.error}`)] : [];
  const body = v_flex().id("briefs-list").flex_1().min_h_0().overflow_y_scrollbar().px(24).pb(24).gap(20).children(notes).children(model.shown.map((id) => blocks[id]()));
  const main = v_flex().id("briefs-main").flex_1().min_w_0().h_full().relative()
    .child(briefsControls(model, { onTab: handlers.onTab, onSort: () => handlers.onSort(other), onClearSearch: handlers.onClearSearch }, view.search.field, phrase))
    .child(body);
  return pageWithPanel("briefs-page", main, view.pilot === null ? null : pilotPanel(view.pilot.model, view.pilot.field, view.pilot.handlers), view.widths.panelOver);
}
