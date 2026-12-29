// The page « Carnet »: the controls and the band under the tabs, then the rows of the tab. Every state keeps the shape of the page: while the notebook is read, the tabs and filters are there
// and six grey rows hold the places; an old host, or one that cannot be read, says so in a line. « Consolider maintenant » is drawn in the shell's header (`consolidateGesture`), where it keeps
// its place whatever it says. The page never scrolls sideways; the date leaves the rows under 1200 px.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { InputState } from "gpui-base";
import type { NotebookModel } from "../notebook/page-model.ts";
import type { ShellWidths } from "../state/widths.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { banner, notebookControls, type ControlHandlers } from "./notebook-controls.ts";
import { observationRow, setAsideRow, skeletonRow, subjectRow, type RowHandlers } from "./notebook-rows.ts";

const W = WORDS.notebookPage;
export type NotebookHandlers = ControlHandlers & RowHandlers;
export type NotebookView = { model: NotebookModel; said: string | null; widths: ShellWidths; handlers: NotebookHandlers; /** The search field (null before it is made) and whether the next page is being read. */ field?: InputState | null; loadingMore?: boolean };
const SKELETON_ROWS = 6;

function rows(view: NotebookView) {
  const { model, handlers } = view;
  const wide = view.widths.sideBeside;
  if (model.state === "reading") return Array.from({ length: SKELETON_ROWS }, (_, i) => skeletonRow(i));
  if (model.state === "outdated") return [div().max_w(560).text_size(14).text_color(COLORS.warning).child(W.outdated)];
  if (model.state === "unreadable") return [div().max_w(560).text_size(14).text_color(COLORS.warning).child(W.failed), div().max_w(560).text_size(13).text_color(COLORS.faint).child(model.error)];
  const c = model.content;
  const none = model.search === null ? W.empty[c.tab]! : model.search.answered ? W.search.none : W.search.searching;
  const list = c.tab === "subjects" ? c.rows.map((r) => subjectRow(r, wide, handlers))
    : c.tab === "setAside" ? c.rows.map((r) => setAsideRow(r, wide, handlers.onTicket))
    : c.rows.map((r) => observationRow(r, wide, handlers.onTicket));
  return list.length === 0 ? [div().pt(12).text_size(14).text_color(COLORS.muted).child(none)] : list;
}

export function notebookPage(view: NotebookView) {
  const { model, handlers } = view;
  return v_flex().id("notebook-page").flex_1().min_h_0().overflow_y_scrollbar().px(24).pt(20).pb(24).gap(12)
    .child(notebookControls(model, view.said, handlers, view.field ?? null, view.loadingMore === true))
    .children(banner(model.state === "ready" ? model.banner : null, handlers))
    .children(rows(view));
}

/** « Consolider maintenant » for the header: always there, off (not moved) when nothing waits or a consolidation runs; the request under way keeps the button's place and says so. */
export function consolidateGesture(view: NotebookView | null) {
  const b = view?.model.state === "ready" ? view.model.button : null;
  const label = b === null || b.why === "ready" || b.why === "nothing-waits" ? W.consolidate : b.why === "running" ? W.running : W.asking;
  const press = view === null ? () => {} : view.handlers.onConsolidate;
  return h_flex().flex_none().w(190).justify_end().child(button("notebook-consolidate", label, { primary: b?.enabled === true, disabled: b === null || !b.enabled, title: W.consolidateTitle }, press));
}
