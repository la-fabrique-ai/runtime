// The controls above the briefs: the search field (with « Effacer » when it holds a text), the sort, then the tabs. A tab is a pill with its count with a least width, growing with its number on one line; the tabs scroll sideways rather than wrap when the page is narrow, and the line under them holds its height.
import { div } from "gpui-kit";
import { h_flex, Input, v_flex } from "gpui-base";
import type { InputState } from "gpui-base";
import type { BriefsModel, SortId, TabId } from "../briefs/page-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { icon } from "./icon.ts";
import { wheelBox } from "./wheel.ts";

export type BriefsControlHandlers = { onTab(id: TabId): void; onSortMenu(): void; onClearSearch(): void };
const COUNT_PX = 22;
export const SORT_PX = 250;
const countText = (count: number | null): string => (count === null ? "" : count > 9999 ? "9999+" : String(count));

function tab(model: BriefsModel, id: TabId, count: number | null, handlers: BriefsControlHandlers) {
  const on = model.view.tab === id;
  return h_flex().id(`briefs-tab-${id}`).flex_none().whitespace_nowrap().h(28).pl(12).pr(10).gap(6).items_center().rounded(14).border_1().border_color(on ? COLORS.accent : COLORS.line)
    .bg(on ? COLORS.accentSoft : "#00000000").cursor_pointer().hover((style) => style.bg(on ? COLORS.accentSoft : COLORS.card)).on_click(() => handlers.onTab(id))
    .child(div().text_size(12.5).font_semibold().text_color(on ? COLORS.text : COLORS.muted).child(WORDS.briefs.tabs[id]!))
    .child(div().flex_none().min_w(COUNT_PX).whitespace_nowrap().text_size(12).font_semibold().text_color(on ? COLORS.accentText : COLORS.faint).child(countText(count)));
}

export function briefsControls(model: BriefsModel, sortOpen: boolean, handlers: BriefsControlHandlers, field: InputState | null, phrase: string) {
  const searching = model.view.search !== "";
  const search = h_flex().id("briefs-search").flex_1().min_w_0().gap(8).items_center()
    .child(div().flex_1().min_w_0().child(field === null ? div().h(34) : Input.new(field)))
    .children(searching ? [button("briefs-search-clear", WORDS.briefs.clearSearch, { title: WORDS.briefs.clearSearchTitle }, handlers.onClearSearch)] : []);
  const sortText = `${WORDS.briefs.sort} : ${model.searching ? WORDS.briefs.relevance : WORDS.briefs.sorts[model.view.sort as SortId]!}`;
  // The sort is a menu (« les plus récents », « par nom », « dernière modification »); a search is ordered by relevance and the button is then dimmed.
  const sortBox = h_flex().id("briefs-sort").flex_none().w(SORT_PX).h(34).px(12).gap(8).items_center().justify_between().rounded(8).border_1().border_color(sortOpen ? COLORS.accent : COLORS.line).bg(COLORS.rail)
    .child(div().min_w_0().truncate().text_size(13).font_semibold().text_color(COLORS.text).child(sortText)).child(icon("chevron-down", 12, COLORS.muted)).tooltip(WORDS.briefs.sortTitle);
  const sort = model.searching ? sortBox.opacity(0.5) : sortBox.cursor_pointer().hover((style) => style.bg(COLORS.card)).on_click(() => handlers.onSortMenu());
  return v_flex().flex_none().px(24).pt(20).pb(12).gap(12)
    .child(h_flex().gap(12).items_center().child(search).child(sort))
    .child(wheelBox(h_flex().id("briefs-tabs").min_w_0().overflow_x_scroll().gap(8).items_center().children(model.tabs.map((t) => tab(model, t.id, t.count, handlers))), { axis: "horizontal", boxPx: null }))
    .child(div().h(18).flex_none().min_w_0().truncate().text_size(12.5).text_color(COLORS.muted).child(phrase));
}
