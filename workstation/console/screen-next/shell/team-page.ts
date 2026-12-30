// The page « Équipe »: the cards (then the queue, below) of the executors, three to a row from 1200 px and two under it (at 960 px they tighten, the page never scrolls sideways). The rows keep their
// height whether the team is read or not; the line for an old reading is drawn only when the reading is old (no empty place above the cards or the list).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { ShellWidths } from "../state/widths.ts";
import type { TeamPageModel } from "../team/page-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import type { QueueListModel } from "../team/queue-list.ts";
import { executorCard, skeletonCard } from "./executor-card.ts";
import type { DepsViewModel } from "../team/deps-view.ts";
import type { QueueView as QueueChoice } from "../store/team-page-store.ts";
import { depsBody, type DepsHandlers } from "./deps-view.ts";
import { ROW_GAP } from "../team/queue-layout.ts";
import { queueSection } from "./queue-list.ts";
import { segment, segmented } from "./segmented.ts";

export type TeamView = {
  model: TeamPageModel; queue: QueueListModel; deps: DepsViewModel; choice: QueueChoice; widths: ShellWidths; now: number; onOpen(key: string): void;
  onChoice(choice: QueueChoice): void; depsHandlers: Omit<DepsHandlers, "onOpen">;
};

const GAP = 12;
const SKELETONS = 3;
const columns = (widths: ShellWidths): number => (widths.sideBeside ? 3 : 2);

/** `items` cut into rows of `n`; the last row is filled with empty places so every card has the width of the others. */
function rowsOf<T>(items: T[], n: number, empty: () => T): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += n) {
    const row = items.slice(i, i + n);
    while (row.length < n) row.push(empty());
    rows.push(row);
  }
  return rows;
}

/** The queue in bands: the same title and switch as « Par priorité », then the bands. */
function dependenciesSection(view: TeamView, switcher: ReturnType<typeof segmented>) {
  const q = WORDS.team.queue;
  const deps = view.deps;
  const count = deps.phase === "ready" ? (deps.empty ? q.emptyCount : q.count(deps.bands.reduce((n, b) => n + b.count, 0))) : "";
  const title = h_flex().flex_none().h(28).items_center().justify_between()
    .child(div().text_size(15).font_semibold().text_color(COLORS.text).child(q.title))
    .child(h_flex().gap(14).items_center().child(div().text_size(12.5).text_color(COLORS.muted).child(count)).child(switcher));
  const old = deps.phase === "ready" && deps.stale !== null ? [div().flex_none().h(18).truncate().text_size(12.5).text_color(COLORS.warning).child(q.old)] : [];
  return v_flex().id("deps-section").flex_none().gap(ROW_GAP).child(title).children(old).children(depsBody({ model: deps, widths: view.widths, handlers: { ...view.depsHandlers, onOpen: view.onOpen } }));
}

export function teamPage(view: TeamView) {
  const { model } = view;
  const n = columns(view.widths);
  const grid = (cards: ReturnType<typeof executorCard>[]) => rowsOf(cards, n, () => div().flex_1().min_w_0()).map((row, i) => h_flex().id(`team-row-${i}`).flex_none().gap(GAP).children(row));
  const body = (() => {
    switch (model.phase) {
      case "reading": return grid(Array.from({ length: SKELETONS }, (_, i) => skeletonCard(i)));
      case "failed": return [div().max_w(560).text_size(14).text_color(COLORS.warning).child(WORDS.team.failed), div().max_w(560).text_size(13).text_color(COLORS.faint).child(model.error)];
      case "ready": return model.cards.length === 0
        ? [div().text_size(14).text_color(COLORS.muted).child(WORDS.team.none)]
        : grid(model.cards.map((card) => executorCard(card, view.now, view.onOpen)));
    }
  })();
  const t = WORDS.team.deps;
  const switcher = segmented("team-view", [
    segment("team-view-priority", t.views.priority, view.choice === "priority", () => view.onChoice("priority"), t.viewTitle),
    segment("team-view-dependencies", t.views.dependencies, view.choice === "dependencies", () => view.onChoice("dependencies"), t.viewTitle),
  ]);
  const old = model.phase === "ready" && model.stale !== null ? WORDS.team.old(model.stale) : "";
  return v_flex().id("page-area").flex_1().min_h_0().overflow_y_scrollbar().p(24).gap(GAP)
    .children(old === "" ? [] : [div().flex_none().h(18).truncate().text_size(12.5).text_color(COLORS.warning).child(old)])
    .children(body)
    // Under the cards: the queue, in the view the human chose (kept by `next.teamView`, see `TeamPageStore.view`); the cards above are the same in both; the banner is only in « Par priorité ».
    .child(view.choice === "dependencies" ? dependenciesSection(view, switcher) : queueSection({ model: view.queue, widths: view.widths, onOpen: view.onOpen, switcher }));
}
