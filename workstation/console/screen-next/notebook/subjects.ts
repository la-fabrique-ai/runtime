// The subjects of the page « Carnet »: filtered by kind and importance, then ordered. Everything here is an agent's text, only compared and cut, never read as anything else.
import type { NotebookEntryView, NotebookSubjectView } from "../../engine/contract.ts";
import { ageMs, ageWords } from "../state/since.ts";
import { ticketKey } from "../team/branch-ticket.ts";

export type SortId = "default" | "seen" | "recent";
export const SORT_IDS: readonly SortId[] = ["default", "seen", "recent"];
export type Importance = NotebookSubjectView["importance"];
export const IMPORTANCES: readonly Importance[] = ["high", "medium", "low"];
/** The kinds the host knows; one it does not know is shown as it is. */
export const KNOWN_KINDS: readonly string[] = ["old-defect", "vulnerability", "improvement", "idea"];
const RANK: Record<Importance, number> = { high: 2, medium: 1, low: 0 };

/** A date as a number to compare; a date that is not one comes last. */
export const time = (at: string): number => { const t = Date.parse(at); return Number.isNaN(t) ? -Infinity : t; };
const byRecent = (a: { at: string; id: string }, b: { at: string; id: string }): number => time(b.at) - time(a.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const seenOf = (s: NotebookSubjectView): number => s.observations.length;

export function sortSubjects(subjects: readonly NotebookSubjectView[], sort: SortId): NotebookSubjectView[] {
  const order: Record<SortId, (a: NotebookSubjectView, b: NotebookSubjectView) => number> = {
    // An urgent subject first, then the importance, then how many times it was seen, then the most recent.
    default: (a, b) => Number(b.urgent) - Number(a.urgent) || RANK[b.importance] - RANK[a.importance] || seenOf(b) - seenOf(a) || byRecent(a, b),
    seen: (a, b) => seenOf(b) - seenOf(a) || byRecent(a, b),
    recent: byRecent,
  };
  return [...subjects].sort(order[sort]);
}

export type Filters = { kind: string | null; importance: Importance | null };

export function filterSubjects(subjects: readonly NotebookSubjectView[], by: Filters): NotebookSubjectView[] {
  return subjects.filter((s) => (by.kind === null || s.kind === by.kind) && (by.importance === null || s.importance === by.importance));
}

/** What a line says of a date: its ISO text and its age (null for a date that is not one). */
export function dated(at: string, now: number): { at: string; age: string | null } {
  const age = ageMs(at, now);
  return { at, age: age === null ? null : ageWords(age) };
}

export type TicketRef = { text: string; /** The key that opens the ticket: only one of the expected form. */ openKey: string | null };
export const ticketRef = (text: string): TicketRef => ({ text, openKey: ticketKey(text) });

export type SubjectRow = {
  id: string; importance: Importance; urgent: boolean; title: string; kind: string; files: number; seen: number; at: string; age: string | null; open: boolean;
  detail: SubjectDetail | null;
};
export type ObservationLine = { id: string; title: string; kind: string; urgent: boolean; ticket: TicketRef; at: string };
export type SubjectDetail = {
  text: string; writtenAt: string; files: string[];
  /** The first three observations, or all of them once « tout afficher » was pressed; `hidden` is how many are left out, `unread` how many ids the page has no text for. */
  observations: ObservationLine[]; hidden: number; unread: number;
  tickets: TicketRef[];
};

export const FIRST = 3;

export function subjectRow(s: NotebookSubjectView, now: number, byId: ReadonlyMap<string, NotebookEntryView>, open: boolean, all: boolean): SubjectRow {
  const row: SubjectRow = { id: s.id, importance: s.importance, urgent: s.urgent, title: s.title, kind: s.kind, files: s.files.length, seen: seenOf(s), ...dated(s.at, now), open, detail: null };
  if (!open) return row;
  const found = s.observations.flatMap((id) => { const e = byId.get(id); return e === undefined ? [] : [e]; });
  const shown = all ? found : found.slice(0, FIRST);
  const tickets = [...new Set(found.map((e) => e.ticket))].map(ticketRef);
  row.detail = {
    text: s.text, writtenAt: s.at, files: s.files,
    observations: shown.map((e) => ({ id: e.id, title: e.title, kind: e.kind, urgent: e.urgent, ticket: ticketRef(e.ticket), at: e.at })),
    hidden: found.length - shown.length, unread: s.observations.length - found.length, tickets,
  };
  return row;
}
