// A button in two parts (T-216.1): the main gesture, of a width fixed by its longest label, and a small arrow that opens a menu with the other way. The menu is
// the list of « Plus » (`list-menu.ts`, one component of menu), placed absolutely under the button's right edge: opening it moves nothing. A gesture under way
// keeps the place: both parts stay, inactive.
import { div } from "gpui-kit";
import type { FocusHandle } from "gpui-kit";
import { h_flex } from "gpui-base";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { icon } from "./icon.ts";
import { listMenu, type ListLine } from "./list-menu.ts";

export type SplitView = {
  label: string;
  /** Every label this button can carry in its place: the main part is as wide as the longest. */
  labels: string[];
  more: string;
  entries: ListLine[];
  open: boolean;
  index: number;
  busy: boolean;
  focus: FocusHandle | null;
};
export type SplitHandlers = { onMain(): void; onArrow(): void; onChoose(id: string): void; onClose(): void; onKey(keystroke: string): void };

const CHAR = 7.6, PAD = 28, ARROW = 30;
/** The width of the arrow's part, for a place that holds the same room without an arrow. */
export const ARROW_WIDTH = ARROW;

/** The main part's width: the longest label of the place, the text being drawn without measure. */
export function mainWidth(labels: string[]): number { return Math.ceil(Math.max(0, ...labels.map((l) => l.length)) * CHAR) + PAD; }

export function splitButton(id: string, view: SplitView, h: SplitHandlers) {
  const edge = { border: COLORS.accent, bg: COLORS.accent };
  const main = h_flex().id(`${id}-main`).flex_none().w(mainWidth(view.labels)).h(30).rounded_l(8).items_center().justify_center().text_size(13).font_semibold()
    .border_1().border_color(edge.border).bg(edge.bg).text_color("#FFFFFF");
  const arrow = h_flex().id(`${id}-arrow`).flex_none().w(ARROW).h(30).rounded_r(8).items_center().justify_center()
    .border_1().border_color(edge.border).bg(edge.bg).tooltip(view.busy ? WORDS.chain.busyReason : view.more);
  const mainPart = view.busy ? main.opacity(0.5).child(div().child(view.label)) : main.cursor_pointer().hover((s) => s.bg("#6E6EF5")).on_click(() => h.onMain()).child(div().child(view.label));
  const arrowPart = (view.busy ? arrow.opacity(0.5) : arrow.cursor_pointer().hover((s) => s.bg("#6E6EF5")).on_click(() => h.onArrow())).child(icon("chevron-down", 14, "#FFFFFF"));
  const row = h_flex().id(id).relative().flex_none().child(mainPart).child(arrowPart);
  return view.open && !view.busy
    ? row.child(listMenu(`${id}-menu`, view.entries, view.index, view.focus, { top: 34, right: 0, width: 300 }, { onChoose: h.onChoose, onClose: h.onClose, onKey: h.onKey }, ""))
    : row;
}
