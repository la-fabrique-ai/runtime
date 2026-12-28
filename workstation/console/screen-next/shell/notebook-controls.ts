// The controls of the page « Carnet »: the four tabs (a count in a place of its own, so a number arriving moves nothing), the kind and importance filters and the sort (each a button that goes
// to the next choice; one that does not apply to the tab is drawn off and keeps its place), the one line under them (what the page says now), and the band of the consolidation, a fixed height
// whether it says something or not.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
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
export type ControlHandlers = { onTab(id: TabId): void; onKind(next: string | null): void; onImportance(next: Importance | null): void; onSort(next: SortId): void; onConsolidate(): void; onTeam(): void };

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

/** The one line under the tabs: a refusal of the host, an old reading, what the tab shows of how many, or that the page reads. */
export function sayLine(model: NotebookModel, said: string | null): { text: string; warn: boolean } {
  if (said !== null) return { text: said, warn: true };
  if (model.state === "reading") return { text: W.reading, warn: false };
  if (model.state !== "ready") return { text: "", warn: false };
  if (model.stale !== null) return { text: W.old(model.stale), warn: true };
  if (model.view.tab === "pending" && model.unread > 0) return { text: W.missing(model.unread), warn: true };
  if (model.view.tab === "observations") {
    const o = model.observations;
    return { text: o.of > o.shown && !o.canPage ? `${W.shownOf(o.shown, o.of)} · ${W.noPaging}` : W.shownOf(o.shown, o.of), warn: false };
  }
  return { text: "", warn: false };
}

export function notebookControls(model: NotebookModel, said: string | null, handlers: ControlHandlers) {
  const ready = model.state === "ready" ? model : null;
  const c = W.controls;
  const onSubjects = ready?.view.tab === "subjects";
  const filtering = ready !== null && ready.view.tab !== "setAside";
  const kind = button("notebook-kind", `${c.kind} : ${ready?.view.kind == null ? W.anyKind : kindWord(ready.view.kind)}`, { title: c.kindTitle, disabled: !filtering }, () => { if (ready !== null) handlers.onKind(next(ready.filters.kinds, ready.view.kind)); });
  const importance = button("notebook-importance", `${c.importance} : ${ready?.view.importance == null ? W.anyImportance : W.importance[ready.view.importance]}`, { title: c.importanceTitle, disabled: !onSubjects }, () => { if (ready !== null) handlers.onImportance(next(ready.filters.importances, ready.view.importance)); });
  const sort = button("notebook-sort", `${c.sort} : ${W.sorts[ready?.view.sort ?? "default"]}`, { title: c.sortTitle, disabled: !onSubjects }, () => { if (ready !== null) handlers.onSort(next(ready.sorts.filter((s) => s !== "default"), ready.view.sort === "default" ? null : ready.view.sort) ?? "default"); });
  const line = sayLine(model, said);
  return v_flex().flex_none().gap(12)
    .child(h_flex().flex_wrap().gap(8).items_center().children((model.state === "ready" ? model.tabs.map((t) => t.id) : model.tabs).map((id) => tab(model, id, handlers))))
    .child(h_flex().flex_wrap().gap(8).items_center().child(kind).child(importance).child(sort))
    .child(div().h(18).flex_none().min_w_0().truncate().text_size(12.5).text_color(line.warn ? COLORS.warning : COLORS.muted).child(line.text));
}

/** The band under the tabs: its height is the same empty or not. « Réessayer » is « Consolider maintenant »; « Voir l'équipe » opens the page « Équipe ». */
export function banner(model: BannerModel | null, handlers: ControlHandlers) {
  const slot = h_flex().id("notebook-banner").flex_none().h(BAND_PX).px(14).gap(12).items_center().rounded(8).border_1();
  if (model === null || model.state === "none") return slot.border_color("#00000000");
  const line = (text: string) => div().flex_1().min_w_0().truncate().text_size(13.5).font_semibold().text_color(COLORS.text).child(text);
  const retry = button("notebook-retry", W.retry, {}, handlers.onConsolidate);
  switch (model.state) {
    case "running": return slot.border_color(`${TONES.validate.fg}66`).bg(TONES.validate.bg).child(line(W.banner.running)).child(button("notebook-team", W.seeTeam, {}, handlers.onTeam));
    case "requested": return slot.border_color(COLORS.line).bg(COLORS.card).child(line(W.banner.requested));
    case "blocked": return slot.border_color(`${TONES.held.fg}66`).bg(TONES.held.bg).child(line(W.banner.blockedLine(W.banner.blocked[model.reason] ?? model.reason))).children(model.retry ? [retry] : []);
    case "stopped": return slot.border_color(`${TONES.held.fg}66`).bg(TONES.held.bg).child(line(W.banner.stopped(model.failures))).children(model.retry ? [retry] : []);
  }
}
