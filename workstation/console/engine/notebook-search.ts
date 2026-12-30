// The search of the page « Carnet » (T-213): a fuzzy search over the whole notebook the engine has read, answered as ranked lines per tab with the count of each tab.
// Beside `ticket-search.ts` and `briefs-search.ts`: the same library (Fuse.js, a dependency of the workstation, not of the screen), the same settings and the same bounds.
// What is ours is the closed list of fields it is given (the title, the text and the files of a subject or of an observation, and the ticket an observation comes from),
// and the way a typed number is read.
//
// The text typed is the human's data: bounded, handed to the library as a plain pattern and nothing else. It never becomes a path, a command option or an expression
// (no eval, no regular expression built from it, `useExtendedSearch` stays off, so « ! ^ ' | » are letters), and it is written to no log. What it searches is agents' text,
// already cleaned by the engine; it is ranked and counted here, never read as an instruction.
import Fuse, { type IFuseOptions } from "fuse.js";
import type { NotebookEntryView, NotebookSubjectView, Results } from "./contract.ts";
import { MAX_SEARCH, patternOf, type Passage } from "./ticket-search.ts";

export type NotebookData = Results["notebook.read"];
export type NotebookTab = "subjects" | "pending" | "observations" | "setAside";

/** A line found, with the passages of its title (as shown) the search matched. */
export type NotebookHit = { id: string; title: Passage[] };
export type NotebookSearchReply = {
  /** The text searched, trimmed and bounded: what the phrase of the result quotes. */
  text: string;
  /** The lines found of each tab, the best first, after the filters of kind and importance. */
  hits: Record<NotebookTab, NotebookHit[]>;
  /** The lines each tab holds for the search; the filters never change them. */
  counts: Record<NotebookTab, number>;
  /** What the search ran on: how many observations it had, how many the host holds that it did not give, and whether the host gives the next pages. */
  read: { observations: number; missing: number; canPage: boolean };
  /** The subjects and the set-aside lines the host holds and cut from its reply (its bounds): the search did not read them. */
  cut: { subjects: number; setAside: number };
  /** The observations the lines of the tabs « En attente », « Observations » and « Mises de côté » name, the best first, at most `ROWS_MAX`: the page holds only the first page of the notebook, the search read all of it. */
  entries: NotebookEntryView[];
};
export type NotebookSearchRequest = { text: string; kind?: string | null; importance?: string | null };

/** The most observations given back with an answer: the lines the page can draw. */
export const ROWS_MAX = 200;

type Doc = { id: string; title: string; text: string; files: string; ticket: string; tickets: string[] };

/** The only fields the library is given, and their weights: the title weighs the most. Nothing else of the notebook reaches it. */
const KEYS = [{ name: "title", weight: 3 }, { name: "ticket", weight: 2 }, { name: "text", weight: 1 }, { name: "files", weight: 1 }];
const OPTIONS: IFuseOptions<Doc> = {
  keys: [...KEYS], includeMatches: true, ignoreDiacritics: true, isCaseSensitive: false, ignoreLocation: true, minMatchCharLength: 2,
  threshold: 0.35, useTokenSearch: true, tokenMatch: "any", useExtendedSearch: false,
};
const NUMBER = /^t?-?(\d{1,9})$/i;
const TAB_IDS: readonly NotebookTab[] = ["subjects", "pending", "observations", "setAside"];

const passagesOf = (indices: readonly (readonly [number, number])[], length: number): Passage[] =>
  indices.filter(([a, b]) => Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b >= a && a < length).map(([a, b]) => ({ from: a, to: Math.min(b + 1, length) }));

const docOfEntry = (e: NotebookEntryView): Doc => ({ id: e.id, title: e.title, text: e.text, files: e.files.join(" "), ticket: e.ticket, tickets: [e.ticket] });

/** The lines of `docs` the text finds, the best first; a ticket number typed puts its lines first, compared as a number and not searched. */
function rank(docs: readonly Doc[], text: string): NotebookHit[] {
  const hits = new Map<string, NotebookHit>();
  const typed = NUMBER.exec(text);
  if (typed !== null) {
    for (const d of docs) if (d.tickets.some((k) => k.match(/(\d+)$/)?.[1] === String(Number(typed[1])))) hits.set(d.id, { id: d.id, title: [] });
  }
  const pattern = patternOf(text);
  for (const r of pattern === "" ? [] : new Fuse(docs, OPTIONS).search(pattern)) {
    const hit: NotebookHit = hits.get(r.item.id) ?? { id: r.item.id, title: [] };
    const m = (r.matches ?? []).find((x) => x.key === "title");
    if (m !== undefined) hit.title = passagesOf(m.indices, r.item.title.length);
    if (!hits.has(hit.id)) hits.set(hit.id, hit);
  }
  return [...hits.values()];
}

export function searchNotebook(data: NotebookData, request: NotebookSearchRequest): NotebookSearchReply {
  const text = String(request.text).normalize("NFC").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim().slice(0, MAX_SEARCH).trim();
  const entries = data.entries;
  const byId = new Map(entries.map((e) => [e.id, e]));
  const subjects: NotebookSubjectView[] = (data.subjects ?? []).filter((s) => s.state === "open");
  const setAside = data.setAside ?? [];
  // A host from before the second floor says nothing of subjects: every observation it gave waits.
  const pendingIds = new Set(data.pending ?? entries.map((e) => e.id));
  const subjectDocs: Doc[] = subjects.map((s) => {
    const tickets = s.observations.flatMap((id) => { const e = byId.get(id); return e === undefined ? [] : [e.ticket]; });
    return { id: s.id, title: s.title, text: s.text, files: s.files.join(" "), ticket: [...new Set(tickets)].join(" "), tickets };
  });
  const entryDocs = entries.map(docOfEntry);
  // A set-aside line is found by the observation it names (its title, text and files, when the page has it) and by what covers it.
  const asideDocs: Doc[] = setAside.map((a) => {
    const e = byId.get(a.observation);
    const tickets = [...(e === undefined ? [] : [e.ticket]), ...(a.ref === null ? [] : [a.ref])];
    return { id: a.observation, title: e?.title ?? a.observation, text: e?.text ?? "", files: e?.files.join(" ") ?? "", ticket: tickets.join(" "), tickets };
  });
  const read = { observations: entries.length, missing: data.notReturned ?? 0, canPage: data.canPage };

  // Nothing typed: an empty answer (the page then shows the notebook as it received it).
  const none: Record<NotebookTab, NotebookHit[]> = { subjects: [], pending: [], observations: [], setAside: [] };
  const ofEntries = text === "" ? [] : rank(entryDocs, text);
  const found: Record<NotebookTab, NotebookHit[]> = text === "" ? none
    : { subjects: rank(subjectDocs, text), pending: ofEntries.filter((h) => pendingIds.has(h.id)), observations: ofEntries, setAside: rank(asideDocs, text) };
  const counts = Object.fromEntries(TAB_IDS.map((t) => [t, found[t].length])) as Record<NotebookTab, number>;

  // The filters act on the lines, never on the counts. A set-aside line has neither a kind nor an importance of its own: the filters leave it.
  const kind = typeof request.kind === "string" && request.kind !== "" ? request.kind : null;
  const importance = typeof request.importance === "string" && request.importance !== "" ? request.importance : null;
  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const hits: Record<NotebookTab, NotebookHit[]> = {
    subjects: found.subjects.filter((h) => { const s = subjectById.get(h.id)!; return (kind === null || s.kind === kind) && (importance === null || s.importance === importance); }),
    pending: found.pending.filter((h) => kind === null || byId.get(h.id)?.kind === kind),
    observations: found.observations.filter((h) => kind === null || byId.get(h.id)?.kind === kind),
    setAside: found.setAside,
  };
  const wanted = [...hits.observations.map((h) => h.id), ...hits.setAside.map((h) => h.id)];
  const given: NotebookEntryView[] = [];
  for (const id of new Set(wanted)) { const e = byId.get(id); if (e !== undefined && given.length < ROWS_MAX) given.push(e); }
  return { text, hits, counts, read, cut: { subjects: data.subjectsNotReturned ?? 0, setAside: data.setAsideNotReturned ?? 0 }, entries: given };
}
