// The page « Équipe »: the cards (then the queue, below) of the executors, three to a row from 1200 px and two under it (at 960 px they tighten, the page never scrolls sideways). The rows keep their
// height whether the team is read or not, and the line for an old reading has its place held (empty when the reading is fresh), so nothing moves when a state arrives.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { ShellWidths } from "../state/widths.ts";
import type { TeamPageModel } from "../team/page-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import type { QueueListModel } from "../team/queue-list.ts";
import { executorCard, skeletonCard } from "./executor-card.ts";
import { queueSection } from "./queue-list.ts";

export type TeamView = { model: TeamPageModel; queue: QueueListModel; widths: ShellWidths; now: number; onOpen(key: string): void };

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
  const old = model.phase === "ready" && model.stale !== null ? WORDS.team.old(model.stale) : "";
  return v_flex().id("page-area").flex_1().min_h_0().overflow_y_scrollbar().p(24).gap(GAP)
    .child(div().flex_none().h(18).truncate().text_size(12.5).text_color(COLORS.warning).child(old))
    .children(body)
    // Under the cards: the queue, « Par priorité » (the only view until « Dépendances » comes; the choice is kept by `next.teamView`, see `TeamPageStore.view`).
    .child(queueSection({ model: view.queue, widths: view.widths, onOpen: view.onOpen }));
}
