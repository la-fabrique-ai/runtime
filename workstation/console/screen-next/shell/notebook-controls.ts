// The controls of the page « Carnet »: the four tabs (a count in a place of its own, so a number arriving moves nothing), the kind and importance filters and the sort (each a button that goes
// to the next choice; one that does not apply to the tab is drawn off and keeps its place), the one line under them (what the page says now; absent when it has nothing to say), and the band of the consolidation, drawn
// only when it says something (no empty place under the filters).
import { div } from "gpui-kit";
import { h_flex, Input, v_flex } from "gpui-base";
import type { InputState } from "gpui-base";
import type { BannerModel } from "../notebook/banner.ts";
import type { NotebookModel, TabId } from "../notebook/page-model.ts";
import type { Importance, SortId } from "../notebook/subjects.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { kindWord } from "./notebook-parts.ts";

const W = WORDS.notebookPage;
export const BAND_PX = 58;
const COUNT_PX = 28;
export type ControlHandlers = { onTab(id: TabId): void; onKind(next: string | null): void; onImportance(next: Importance | null): void; onSort(next: SortId): void; onConsolidate(): void; onTeam(): void; onClearSearch(): void; onMore(): void };

/** The value after `current` in `choices` (null first, then each); a value that is no longer offered goes back to null. */
export function next<T>(choices: readonly T[], current: T | null): T | null {
  const at = current === null ? -1 : choices.indexOf(current);
  return at + 1 >= choices.length ? null : choices[at + 1]!;
}

function tab(model: NotebookModel, id: TabId, handlers: ControlHandlers) {
  const ready = model.state === "ready" ? model : null;
  const on = ready?.view.tab === id;
  const count = ready?.tabs.find((t) => t.id === id)?.count ?? null;
  return h_flex().id(`notebook-tab-${id}`).flex_none().h(28).pl(12).pr(10).gap(6).items_center().rounded(14).border_1().border_color(on ? COLORS.accent : COLORS.line)
    .bg(on ? COLORS.accentSoft : "#00000000").cursor_pointer().hover((style) => style.bg(on ? COLORS.accentSoft : COLORS.card)).on_click(() => handlers.onTab(id))
    .child(div().text_size(12.5).font_semibold().text_color(on ? COLORS.text : COLORS.muted).child(W.tabs[id]!))
    .child(div().flex_none().w(COUNT_PX).text_size(12).font_semibold().text_color(on ? COLORS.accentText : COLORS.faint).child(count === null ? "" : count > 999 ? "999+" : String(count)));
}

/** The one line under the tabs: a refusal of the host, an old reading, what the tab shows of how many, (nothing while the page reads). */
export function sayLine(model: NotebookModel, said: string | null): { text: string; warn: boolean } {
  if (said !== null) return { text: said, warn: true };
  // While the page reads, no line: the ready state may have none either, and a line drawn only while reading would push every row up when it goes.
  if (model.state !== "ready") return { text: "", warn: false };
  if (model.stale !== null) return { text: W.old(model.stale), warn: true };
  // A text searched: the result of the tab shown (the number found of the number it holds), and when the search ran on a part only, the line says so.
  if (model.search !== null) {
    const s = model.search;
    if (s.phrase === null) return { text: W.search.searching, warn: false };
    const result = W.search.result(s.phrase.found, s.phrase.total, s.phrase.text);
    return s.partial === null ? { text: result, warn: false } : { text: `${result} · ${W.search.partial(s.partial.missing, s.partial.canPage, s.partial.of)}`, warn: false };
  }
  if (model.view.tab === "pending" && model.unread > 0) return { text: W.missing(model.unread), warn: true };
  if (model.view.tab === "observations") {
    const o = model.observations;
    return { text: o.of > o.shown && !o.canPage ? `${W.shownOf(o.shown, o.of)} · ${W.noPaging}` : W.shownOf(o.shown, o.of), warn: false };
  }
  return { text: "", warn: false };
}

/** « Charger la suite »: its place is kept beside the line while that is drawn, the button is drawn when the tab offers it. */
const MORE_PX = 150;
/** The line under the filters is drawn only when it has a text or the button « Charger la suite »: a tab with nothing to say leaves no empty place. */
const offersMore = (model: NotebookModel): boolean => model.state === "ready" && model.more;
function moreSlot(model: NotebookModel, loading: boolean, handlers: ControlHandlers) {
  const slot = h_flex().flex_none().w(MORE_PX).h(30).justify_end();
  if (model.state !== "ready" || !model.more) return slot;
  return slot.child(button("notebook-more", loading ? W.loadingMore : W.more, { title: W.moreTitle, disabled: loading }, handlers.onMore));
}

export function notebookControls(model: NotebookModel, said: string | null, handlers: ControlHandlers, field: InputState | null = null, loading = false) {
  const ready = model.state === "ready" ? model : null;
  const c = W.controls;
  const onSubjects = ready?.view.tab === "subjects";
  const filtering = ready !== null && ready.view.tab !== "setAside";
  const kind = button("notebook-kind", `${c.kind} : ${ready?.view.kind == null ? W.anyKind : kindWord(ready.view.kind)}`, { title: c.kindTitle, disabled: !filtering }, () => { if (ready !== null) handlers.onKind(next(ready.filters.kinds, ready.view.kind)); });
  const importance = button("notebook-importance", `${c.importance} : ${ready?.view.importance == null ? W.anyImportance : W.importance[ready.view.importance]}`, { title: c.importanceTitle, disabled: !onSubjects }, () => { if (ready !== null) handlers.onImportance(next(ready.filters.importances, ready.view.importance)); });
  const sort = button("notebook-sort", `${c.sort} : ${W.sorts[ready?.view.sort ?? "default"]}`, { title: c.sortTitle, disabled: !onSubjects }, () => { if (ready !== null) handlers.onSort(next(ready.sorts.filter((s) => s !== "default"), ready.view.sort === "default" ? null : ready.view.sort) ?? "default"); });
  const line = sayLine(model, said);
  // The search above the filters: the field and « Effacer » (off while nothing is typed, so the field never changes width) have their place from the first drawing.
  const searching = ready?.search != null;
  const search = h_flex().id("notebook-search").flex_none().gap(8).items_center()
    .child(div().flex_1().min_w_0().child(field === null ? div().h(34) : Input.new(field)))
    .child(button("notebook-search-clear", W.search.clear, { title: W.search.clearTitle, disabled: !searching }, handlers.onClearSearch));
  return v_flex().flex_none().gap(12)
    .child(search)
    .child(h_flex().flex_wrap().gap(8).items_center().children((model.state === "ready" ? model.tabs.map((t) => t.id) : model.tabs).map((id) => tab(model, id, handlers))))
    .child(h_flex().flex_wrap().gap(8).items_center().child(kind).child(importance).child(sort))
    .children(line.text === "" && !offersMore(model) ? [] : [h_flex().h(30).flex_none().gap(12).items_center()
      .child(div().flex_1().min_w_0().h(18).truncate().text_size(12.5).text_color(line.warn ? COLORS.warning : COLORS.muted).child(line.text))
      .child(moreSlot(model, loading, handlers))]);
}

/** The band under the tabs, drawn only when there is something to say (none otherwise: the rows start under the controls). « Réessayer » is « Consolider maintenant »; « Voir l'équipe » opens the page « Équipe ». */
export function banner(model: BannerModel | null, handlers: ControlHandlers): ReturnType<typeof h_flex>[] {
  return model === null || model.state === "none" ? [] : [bandOf(model, handlers)];
}

function bandOf(model: Exclude<BannerModel, { state: "none" }>, handlers: ControlHandlers) {
  const slot = h_flex().id("notebook-banner").flex_none().h(BAND_PX).px(14).gap(12).items_center().rounded(8).border_1();
  const line = (text: string) => div().flex_1().min_w_0().truncate().text_size(13.5).font_semibold().text_color(COLORS.text).child(text);
  const retry = button("notebook-retry", W.retry, {}, handlers.onConsolidate);
  switch (model.state) {
    case "running": return slot.border_color(`${TONES.validate.fg}66`).bg(TONES.validate.bg).child(line(W.banner.running)).child(button("notebook-team", W.seeTeam, {}, handlers.onTeam));
    case "requested": return slot.border_color(COLORS.line).bg(COLORS.card).child(line(W.banner.requested));
    case "blocked": return slot.border_color(`${TONES.held.fg}66`).bg(TONES.held.bg).child(line(W.banner.blockedLine(W.banner.blocked[model.reason] ?? model.reason))).children(model.retry ? [retry] : []);
    case "stopped": return slot.border_color(`${TONES.held.fg}66`).bg(TONES.held.bg).child(line(W.banner.stopped(model.failures))).children(model.retry ? [retry] : []);
  }
}
