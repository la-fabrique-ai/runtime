// The page « Carnet » as data, with no Herdr: from what `notebook.read` gave and what the human chose (tab, sort, filters, the subject opened), the four tabs and their numbers,
// the rows, the header's numbers, the band and the button. The numbers of the tabs and the filters act on what the page received (the search over the whole notebook is T-213).
// A title, a file or a reason is an agent's text, cleaned by the engine: only compared and cut here, and only a ticket of the expected form (`ticketKey`) opens anything.
import type { NotebookEntryView, Results } from "../../engine/contract.ts";
import type { NotebookSearchReply } from "../../engine/notebook-search.ts";
import { bannerModel, consolidateButton, type BannerModel, type ConsolidateButton } from "./banner.ts";
import { dated, filterSubjects, IMPORTANCES, KNOWN_KINDS, sortSubjects, subjectRow, ticketRef, time, type Filters, type Importance, type SortId, type SubjectRow, type TicketRef } from "./subjects.ts";

export type NotebookData = Results["notebook.read"];
export type TabId = "subjects" | "pending" | "observations" | "setAside";
export const TAB_IDS: readonly TabId[] = ["subjects", "pending", "observations", "setAside"];

/** What the human chose; the store keeps it, the model reads it. */
export type View = { tab: TabId; sort: SortId; kind: string | null; importance: Importance | null; opened: string | null; shownAll: ReadonlySet<string>; /** The text searched, trimmed and bounded; empty: no search. */ search: string };
export const START: View = { tab: "subjects", sort: "default", kind: null, importance: null, opened: null, shownAll: new Set(), search: "" };
export const SEARCH_MAX = 80;

export type ObservationRow = { id: string; urgent: boolean; title: string; kind: string; files: string[]; ticket: TicketRef; author: string; at: string; age: string | null };
export type SetAsideRow = { observation: string; title: string | null; reason: "fixed" | "covered" | "vague"; /** The ticket or brief that covers it; only a ticket of the expected form opens. */ ref: TicketRef | null; at: string; age: string | null };
export type Rows = { tab: "subjects"; rows: SubjectRow[] } | { tab: "pending" | "observations"; rows: ObservationRow[] } | { tab: "setAside"; rows: SetAsideRow[] };

export type NotebookHeader = { subjects: number; pending: number; /** The latest date of the subjects and of what was set aside that the page received: the host does not say when the last consolidation was. */ lastConsolidation: string | null; lastAge: string | null };

export type NotebookModel =
  | { state: "reading"; tabs: TabId[] }
  | { state: "unreadable"; error: string; tabs: TabId[] }
  | { state: "outdated"; tabs: TabId[] }
  | {
    state: "ready"; stale: string | null; header: NotebookHeader; view: View;
    tabs: { id: TabId; count: number }[];
    filters: { kinds: string[]; importances: readonly Importance[] };
    sorts: readonly SortId[];
    content: Rows;
    /** Observations of the tab « En attente » the host gave no text for (an older host cuts at 100). */
    unread: number;
    /** « Observations »: how many are shown of how many exist, and whether the host gives the next page. */
    observations: { shown: number; of: number; canPage: boolean };
    /** « Charger la suite »: offered only on the tab « Observations », with no text searched, when the host pages and observations are missing. */
    more: boolean;
    /** The search, when a text is typed: the engine's answer (null while it is asked: the numbers are then the page's own), what it ran on, and the phrase of the result for the tab shown. */
    search: SearchState | null;
    banner: BannerModel; button: ConsolidateButton;
  };

export type SearchState = {
  text: string; answered: boolean;
  /** The lines the tab shown found, and the lines the tab holds without a search (the page's own number). */
  phrase: { found: number; total: number; text: string } | null;
  /** Observations the search did not read (the host does not page, or a bound was reached): it ran on what was received. */
  partial: { missing: number; canPage: boolean; of: "observations" | "subjects" | "setAside" } | null;
};

export type NotebookInput =
  | { phase: "loading" }
  | { phase: "outdated" }
  | { phase: "failed"; error: string }
  | { phase: "ready"; data: NotebookData; stale: boolean; error?: string; /** The engine's last answer to the search (of the text the view holds or of an older one still shown until the new one comes). */ answer?: NotebookSearchReply | null };

const observationRow = (e: NotebookEntryView, now: number): ObservationRow => ({ id: e.id, urgent: e.urgent, title: e.title, kind: e.kind, files: e.files, ticket: ticketRef(e.ticket), author: e.author, ...dated(e.at, now) });

export function notebookModel(input: NotebookInput, view: View, asking: boolean, now: number): NotebookModel {
  if (input.phase === "loading") return { state: "reading", tabs: [...TAB_IDS] };
  if (input.phase === "outdated") return { state: "outdated", tabs: [...TAB_IDS] };
  if (input.phase === "failed") return { state: "unreadable", error: input.error, tabs: [...TAB_IDS] };
  const { data } = input;
  const entries = data.entries;
  const byId = new Map(entries.map((e) => [e.id, e]));
  const subjects = (data.subjects ?? []).filter((s) => s.state === "open");
  const setAside = data.setAside ?? [];
  // A host from before the second floor says nothing of subjects: every observation it gave waits.
  const pendingIds = data.pending ?? entries.map((e) => e.id);
  const pendingEntries = pendingIds.flatMap((id) => { const e = byId.get(id); return e === undefined ? [] : [e]; });
  const filters: Filters = { kind: view.kind, importance: view.importance };
  const ofKind = (list: readonly NotebookEntryView[]) => (view.kind === null ? list : list.filter((e) => e.kind === view.kind));

  const answer = view.search === "" ? null : input.answer ?? null;
  const found = (tab: TabId) => answer?.hits[tab] ?? [];
  // What the search found that the page did not receive (the observations past its first page) comes with the answer.
  const seen = new Map([...answer?.entries ?? [], ...entries].map((e) => [e.id, e]));
  const bySubject = new Map(subjects.map((s) => [s.id, s]));
  const byAside = new Map(setAside.map((a) => [a.observation, a]));
  const pick = <T>(ids: readonly { id: string }[], from: ReadonlyMap<string, T>): T[] => ids.flatMap((h) => { const x = from.get(h.id); return x === undefined ? [] : [x]; });
  const ofKindSeen = (list: readonly NotebookEntryView[]) => (view.kind === null ? list : list.filter((e) => e.kind === view.kind));
  const asideRow = (a: (typeof setAside)[number]): SetAsideRow => ({ observation: a.observation, title: seen.get(a.observation)?.title ?? null, reason: a.reason, ref: a.reason === "covered" && a.ref !== null ? ticketRef(a.ref) : null, ...dated(a.at, now) });

  let content: Rows;
  if (answer !== null) {
    // The lines are the engine's, in its order (the best first); the filters of kind and importance act on them once more, so a choice shows at once.
    content = view.tab === "subjects" ? { tab: "subjects", rows: filterSubjects(pick(found("subjects"), bySubject), filters).map((s) => subjectRow(s, now, byId, view.opened === s.id, view.shownAll.has(s.id))) }
      : view.tab === "setAside" ? { tab: "setAside", rows: pick(found("setAside"), byAside).map(asideRow) }
      : { tab: view.tab, rows: ofKindSeen(pick(found(view.tab), seen)).map((e) => observationRow(e, now)) };
  } else if (view.tab === "subjects") {
    content = { tab: "subjects", rows: sortSubjects(filterSubjects(subjects, filters), view.sort).map((s) => subjectRow(s, now, byId, view.opened === s.id, view.shownAll.has(s.id))) };
  } else if (view.tab === "pending") {
    content = { tab: "pending", rows: ofKind(pendingEntries).map((e) => observationRow(e, now)) };
  } else if (view.tab === "observations") {
    content = { tab: "observations", rows: ofKind(entries).map((e) => observationRow(e, now)) };
  } else {
    content = { tab: "setAside", rows: setAside.map(asideRow) };
  }

  const latest = (data.subjects ?? []).map((s) => s.at).concat(setAside.map((a) => a.at)).reduce<string | null>((best, at) => (Number.isFinite(time(at)) && (best === null || time(at) > time(best)) ? at : best), null);
  const last = latest === null ? null : dated(latest, now);
  const button = consolidateButton(pendingIds.length, data.consolidation, asking);
  const kinds = [...KNOWN_KINDS, ...[...new Set([...(data.subjects ?? []).map((s) => s.kind), ...entries.map((e) => e.kind)])].filter((k) => !KNOWN_KINDS.includes(k))];
  const own: { id: TabId; count: number }[] = [{ id: "subjects", count: subjects.length }, { id: "pending", count: pendingIds.length }, { id: "observations", count: entries.length }, { id: "setAside", count: setAside.length }];
  // What the tab holds: the page's own number, or for the observations what the search ran on (it read past the page's first page); never fewer than found.
  const ran = answer === null ? 0 : answer.read.observations + answer.read.missing;
  const total = Math.max(own.find((t) => t.id === view.tab)!.count, answer === null ? 0 : answer.counts[view.tab], view.tab === "observations" ? ran : 0);
  const asked = view.search !== "";
  const search: SearchState | null = !asked ? null : {
    text: view.search, answered: answer !== null,
    phrase: answer === null ? null : { found: answer.counts[view.tab], total, text: answer.text },
    partial: view.tab === "subjects" || view.tab === "setAside"
      // The host cuts its subjects and set-aside lines (and never gives their next page): the search ran on what was received.
      ? ((view.tab === "subjects" ? data.subjectsNotReturned : data.setAsideNotReturned) ?? 0) > 0
        ? { missing: (view.tab === "subjects" ? data.subjectsNotReturned : data.setAsideNotReturned) ?? 0, canPage: false, of: view.tab } : null
      : answer !== null && answer.read.missing > 0 ? { missing: answer.read.missing, canPage: answer.read.canPage, of: "observations" }
      : answer === null && (data.notReturned ?? 0) > 0 ? { missing: data.notReturned ?? 0, canPage: data.canPage, of: "observations" } : null,
  };
  return {
    state: "ready", stale: input.stale ? input.error ?? "" : null, view,
    header: { subjects: subjects.length, pending: pendingIds.length, lastConsolidation: latest, lastAge: last?.age ?? null },
    tabs: own.map((t) => ({ id: t.id, count: answer === null ? t.count : answer.counts[t.id] })),
    filters: { kinds, importances: IMPORTANCES }, sorts: ["default", "seen", "recent"], content,
    unread: pendingIds.length - pendingEntries.length,
    more: !asked && view.tab === "observations" && data.canPage && (data.notReturned ?? 0) > 0, search,
    observations: { shown: entries.length, of: entries.length + (data.notReturned ?? 0), canPage: data.canPage },
    banner: bannerModel(pendingIds.length, data.consolidation, button), button,
  };
}
