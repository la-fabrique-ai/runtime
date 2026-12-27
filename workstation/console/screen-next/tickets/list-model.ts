// The page « Tickets » as data, with no Herdr: from the list the host gave, the filter, the sort, the brief and how many rows are shown, the rows in their order, the
// count of each filter, the header's three numbers and the state of the page (reading, unreadable, ready, one of the three empty lists). A title or a brief's name is data:
// the filter and the order are decided by the host's closed words, by numbers and by dates only (tests/console-next-tickets-boundary.test.ts).
import type { IssueSummary } from "../../engine/contract.ts";
import type { SearchReply } from "../../engine/ticket-search.ts";
import { keepOrder } from "../state/stable-order.ts";
import type { Loadable } from "../state/loadable.ts";
import { FILTERS, isOpen, matches, type Category, type FilterId } from "./category.ts";
import { rowId, rowOf, setsOf, type TicketRow } from "./row.ts";

/** The two lists that open under a button of the controls. */
export type MenuKind = "sort" | "brief";
export type SortId = "recent" | "oldest" | "priority";
export const SORTS: readonly SortId[] = ["recent", "oldest", "priority"];
/** The page shows this many rows first, and this many more each time « Afficher … de plus » is pressed. */
export const PAGE_SIZE = 20;

export type View = { filter: FilterId; sort: SortId; brief: string | null; search: string; limit: number };
/** The longest search the page sends (the engine bounds it too). */
export const SEARCH_MAX = 80;
export const START: View = { filter: "all", sort: "recent", brief: null, search: "", limit: PAGE_SIZE };
/** The order shown: the ids in their order, for the view (filter, sort, brief, search) they were ordered for. */
export type Shown = { key: string; ids: string[] };
export const NOTHING_SHOWN: Shown = { key: "", ids: [] };

export type TicketsModel = {
  phase: "reading" | "failed" | "ready";
  error: string | null;
  /** The list on screen is the last good one, and a later read failed. */
  stale: string | null;
  /** The header's numbers: null while the list is read. */
  summary: { open: number; done: number; cancelled: number } | null;
  /** Each filter with the tickets it holds (null while the list is read: the place of the number is held). */
  filters: { id: FilterId; count: number | null }[];
  view: View;
  /** The sets the briefs come from, to filter by. */
  briefs: string[];
  rows: TicketRow[];
  /** The tickets the filter holds, before the limit. */
  total: number;
  /** How many more tickets « Afficher … de plus » shows (at most PAGE_SIZE); 0: no button. */
  more: number;
  empty: "project" | "filter" | "search" | null;
  order: Shown;
  /** A search's answer is on screen: what its phrase says (« 5 tickets sur 41 ressemblent à « … » »). Null without a search or before its first answer. */
  phrase: { found: number; total: number; text: string } | null;
};

/** What decides the order shown: the rows keep their places while this does not change. */
export const viewKey = (view: View): string => JSON.stringify([view.filter, view.sort, view.brief, view.search]);

const GROUP: Record<Category, number> = { you: 0, running: 1, waiting: 2, unknown: 3, other: 3, done: 4, cancelled: 4 };
const PRIORITY_RANK = (level: number): number => (level >= 1 && level <= 4 ? level - 1 : 4);
const when = (row: TicketRow): number => row.changedAt ?? -Infinity;

/** The newest first (a ticket with no date by its number, after the dated ones that are newer). */
const newest = (a: TicketRow, b: TicketRow): number => (when(b) === when(a) ? 0 : when(b) > when(a) ? 1 : -1) || b.number - a.number || a.id.localeCompare(b.id);

export function ordered(rows: TicketRow[], sort: SortId): TicketRow[] {
  const copy = [...rows];
  switch (sort) {
    case "recent": return copy.sort((a, b) => GROUP[a.category] - GROUP[b.category] || newest(a, b));
    case "oldest": return copy.sort((a, b) => GROUP[a.category] - GROUP[b.category] || newest(b, a));
    case "priority": return copy.sort((a, b) => PRIORITY_RANK(a.priorityLevel) - PRIORITY_RANK(b.priorityLevel) || GROUP[a.category] - GROUP[b.category] || newest(a, b));
  }
}

/**
 * `answer`: the engine's last answer to a search (the tickets found, best first, the passages and the count of each filter), or null. While a search is typed and
 * its answer is not there, the list stays as it was: the answer of an earlier text stays on screen until the new one comes.
 */
export function ticketsModel(list: Loadable<IssueSummary[]> | undefined, view: View, shown: Shown, now: number, answer: SearchReply | null = null): TicketsModel {
  const none = (phase: "reading" | "failed", error: string | null): TicketsModel => ({
    phase, error, stale: null, summary: null, filters: FILTERS.map((id) => ({ id, count: null })), view, briefs: [], rows: [], total: 0, more: 0, empty: null, order: NOTHING_SHOWN, phrase: null,
  });
  if (list === undefined || list.phase === "loading") return none("reading", null);
  if (list.phase === "failed") return none("failed", list.error);
  const all = list.value.map((issue) => ({ issue, row: rowOf(issue, now) }));
  const rows = all.map((x) => x.row);
  const briefs = [...new Set(list.value.flatMap((issue) => setsOf(issue) ?? []))].sort((a, b) => a.localeCompare(b));
  // A brief that no ticket comes from any more is no filter: the whole list shows.
  const brief = view.brief !== null && briefs.includes(view.brief) ? view.brief : null;
  const inBrief = all.filter((x) => brief === null || (setsOf(x.issue) ?? []).includes(brief)).map((x) => x.row);
  const filtered = inBrief.filter((row) => matches(view.filter, row.category));
  const sorted = ordered(filtered, view.sort);
  // The order of the plain list does not depend on the text searched: clearing the search gives back the list as it was.
  const key = viewKey({ ...view, brief, search: "" });
  const ids = keepOrder(shown.key === key ? shown.ids : [], sorted.map((row) => row.id));
  const byId = new Map(sorted.map((row) => [row.id, row]));
  const inOrder = ids.map((id) => byId.get(id)!);
  const searched = view.search !== "" && answer !== null;
  const byKey = new Map(all.map((x) => [x.row.id, x.row]));
  // A search's rows are the engine's, in its order (the relevance), with the passages; a hit no longer in the list is left out.
  const found = !searched ? [] : answer.hits.flatMap((hit) => {
    const row = byKey.get(rowId(hit.host ?? "", hit.key));
    return row === undefined ? [] : [{ ...row, found: { number: hit.number, title: hit.title, brief: hit.brief } }];
  });
  const listed = searched ? found : inOrder;
  const visible = listed.slice(0, view.limit);
  const count = (id: FilterId): number => (searched ? answer.counts[id] ?? 0 : inBrief.filter((row) => matches(id, row.category)).length);
  return {
    phase: "ready", error: null, stale: list.stale ? list.error ?? "" : null,
    summary: { open: rows.filter((r) => isOpen(r.category)).length, done: rows.filter((r) => r.category === "done").length, cancelled: rows.filter((r) => r.category === "cancelled").length },
    filters: FILTERS.map((id) => ({ id, count: count(id) })),
    view: { ...view, brief }, briefs, rows: visible, total: listed.length, more: Math.min(PAGE_SIZE, listed.length - visible.length),
    empty: rows.length === 0 ? "project" : listed.length === 0 ? (searched && answer.counts.all === 0 ? "search" : "filter") : null,
    order: searched ? shown : { key, ids },
    phrase: searched ? { found: found.length, total: answer.total, text: answer.text } : null,
  };
}
