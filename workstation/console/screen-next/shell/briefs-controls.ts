// The controls above the briefs: the search field (with « Effacer » when it holds a text), the sort, then the tabs. A tab is a pill with its count in a place of its own (the same width
// whether the number is there, short or long), so a count arriving moves nothing; the tabs wrap onto a second line when the page is narrow, and the line under them holds its height.
import { div } from "gpui-kit";
import { h_flex, Input, v_flex } from "gpui-base";
import type { InputState } from "gpui-base";
import type { BriefsModel, SortId, TabId } from "../briefs/page-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";

export type BriefsControlHandlers = { onTab(id: TabId): void; onSort(): void; onClearSearch(): void };
const COUNT_PX = 22;
const countText = (count: number | null): string => (count === null ? "" : count > 999 ? "999+" : String(count));

function tab(model: BriefsModel, id: TabId, count: number | null, handlers: BriefsControlHandlers) {
  const on = model.view.tab === id;
  return h_flex().id(`briefs-tab-${id}`).flex_none().h(28).pl(12).pr(10).gap(6).items_center().rounded(14).border_1().border_color(on ? COLORS.accent : COLORS.line)
    .bg(on ? COLORS.accentSoft : "#00000000").cursor_pointer().hover((style) => style.bg(on ? COLORS.accentSoft : COLORS.card)).on_click(() => handlers.onTab(id))
    .child(div().text_size(12.5).font_semibold().text_color(on ? COLORS.text : COLORS.muted).child(WORDS.briefs.tabs[id]!))
    .child(div().flex_none().w(COUNT_PX).text_size(12).font_semibold().text_color(on ? COLORS.accentText : COLORS.faint).child(countText(count)));
}

export function briefsControls(model: BriefsModel, handlers: BriefsControlHandlers, field: InputState | null, phrase: string) {
  const searching = model.view.search !== "";
  const search = h_flex().id("briefs-search").flex_1().min_w_0().gap(8).items_center()
    .child(div().flex_1().min_w_0().child(field === null ? div().h(34) : Input.new(field)))
    .children(searching ? [button("briefs-search-clear", WORDS.briefs.clearSearch, { title: WORDS.briefs.clearSearchTitle }, handlers.onClearSearch)] : []);
  const sortText = `${WORDS.briefs.sort} : ${model.searching ? WORDS.briefs.relevance : WORDS.briefs.sorts[model.view.sort as SortId]!}`;
  const sort = button("briefs-sort", sortText, { title: WORDS.briefs.sortTitle, disabled: model.searching }, handlers.onSort);
  return v_flex().flex_none().px(24).pt(20).pb(12).gap(12)
    .child(h_flex().gap(12).items_center().child(search).child(sort))
    .child(h_flex().flex_wrap().gap(8).items_center().children(model.tabs.map((t) => tab(model, t.id, t.count, handlers))))
    .child(div().h(18).flex_none().min_w_0().truncate().text_size(12.5).text_color(COLORS.muted).child(phrase));
}
