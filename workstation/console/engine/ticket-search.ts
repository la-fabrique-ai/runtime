// The search of the page « Tickets » (T-178): a fuzzy search over the ticket list the engine reads, answered as ranked tickets with the passages found and the count of
// each filter. The ranking is the library's (Fuse.js, a dependency of the workstation, not of the screen: the screen loads nothing but its own files). What is ours is
// the closed list of fields it is given, its settings, and the way a typed number is read.
//
// The text typed is the human's data: it is bounded, handed to the library as a plain pattern and nothing else. It never becomes a path, a command option or an
// expression (no eval, no regular expression built from it, `useExtendedSearch` stays off, so « ! ^ ' | » are letters), and it is written to no log.
import Fuse, { type IFuseOptions } from "fuse.js";
import { categoryOf, matches, FILTERS, type FilterId } from "../../../shared/src/console-engine/ticket-category.ts";
import type { IssueSummary } from "./contract.ts";

/** The longest search taken: a longer text is cut. */
export const MAX_SEARCH = 80;

/** A passage found: the characters from `from` (included) to `to` (excluded) of the text shown, in UTF-16 units. */
export type Passage = { from: number; to: number };
export type SearchHit = {
  host?: string;
  key: string;
  /** In the title, as shown. */
  title: Passage[];
  /** In the name of the first brief set, as shown; the other sets are searched but their passages are not given. */
  brief: Passage[];
  /** In the key (« T-38 »). */
  number: Passage[];
};
export type SearchReply = {
  /** The text searched, trimmed and bounded: what the phrase of the result quotes. */
  text: string;
  /** The tickets found, the best first, after the filter and the brief. */
  hits: SearchHit[];
  /** How many tickets the project has (inside the brief when one is chosen), found or not. */
  total: number;
  /** Each filter with the tickets of the search it holds (the filter itself not applied, the brief is). */
  counts: Record<FilterId, number>;
};
export type SearchRequest = { text: string; filter?: FilterId; brief?: string | null };

type Doc = { issue: IssueSummary; number: string; title: string; brief: string; first: string };

/** The names of the sets a ticket's brief files come from (`<set>/<file>`), each once. */
export const setNames = (issue: IssueSummary): string[] => [...new Set((issue.briefs ?? []).map((path) => path.split("/")[0] ?? "").filter((name) => name !== ""))];

/** The only fields the library is given, and their weights: the title weighs the most. Nothing else of a ticket reaches it. */
const KEYS = [{ name: "title", weight: 3 }, { name: "number", weight: 2 }, { name: "brief", weight: 1 }];

// Judged on the cases of the brief (workstation/tests/console-search-engine.test.ts): « exprot csv » (a transposition in a word of six letters) needs 0.35; a wider threshold
// lets unrelated short words in. Several words match any of them, the tickets that hold more of them first (token search), as in the mock-up.
const OPTIONS: IFuseOptions<Doc> = {
  keys: [...KEYS], includeMatches: true, includeScore: true, ignoreDiacritics: true, isCaseSensitive: false, ignoreLocation: true, minMatchCharLength: 2,
  threshold: 0.35, useTokenSearch: true, tokenMatch: "any", useExtendedSearch: false,
};

const NUMBER = /^t?-?(\d{1,9})$/i;

/**
 * What the library is given (T-253): a number typed as it is; else only the words that weigh. « md » and the words of one or two letters hold nothing alone, and « any » token
 * matching would let each of them retain every line. No word that weighs: an empty pattern, nothing found.
 */
export const patternOf = (text: string): string =>
  NUMBER.test(text) ? text : text.replace(/\.md\b/gi, " ").split(/[\s_-]+/).filter((w) => w.length > 2 && w.toLowerCase() !== "md").join(" ");

const passagesOf = (indices: readonly (readonly [number, number])[], length: number): Passage[] =>
  indices.filter(([a, b]) => Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b >= a && a < length).map(([a, b]) => ({ from: a, to: Math.min(b + 1, length) }));

export function searchTickets(list: IssueSummary[], request: SearchRequest): SearchReply {
  const text = request.text.normalize("NFC").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim().slice(0, MAX_SEARCH).trim();
  const inBrief = list.filter((issue) => request.brief == null || setNames(issue).includes(request.brief));
  const docs: Doc[] = inBrief.map((issue) => {
    const names = setNames(issue);
    return { issue, number: issue.key, title: issue.title, brief: names.join(" "), first: names[0] ?? "" };
  });
  const counts = Object.fromEntries(FILTERS.map((f) => [f, 0])) as Record<FilterId, number>;
  const base: SearchReply = { text, hits: [], total: docs.length, counts };
  if (text === "") return base;

  const found = new Map<Doc, SearchHit>();
  const hitOf = (doc: Doc): SearchHit => ({ ...(doc.issue.host === undefined ? {} : { host: doc.issue.host }), key: doc.issue.key, title: [], brief: [], number: [] });
  const ranked: Doc[] = [];
  // A number typed (« 38 », « T-38 ») puts that ticket first: the key is compared as a number, not searched.
  const typed = NUMBER.exec(text);
  if (typed !== null) {
    for (const doc of docs) if (doc.issue.key.match(/(\d+)$/)?.[1] === String(Number(typed[1]))) { ranked.push(doc); found.set(doc, { ...hitOf(doc), number: [{ from: 0, to: doc.issue.key.length }] }); }
  }
  const pattern = patternOf(text);
  for (const result of pattern === "" ? [] : new Fuse(docs, OPTIONS).search(pattern)) {
    const doc = result.item;
    if (found.has(doc)) continue;
    const hit = hitOf(doc);
    for (const m of result.matches ?? []) {
      if (m.key === "title") hit.title = passagesOf(m.indices, doc.title.length);
      else if (m.key === "number") hit.number = passagesOf(m.indices, doc.number.length);
      else if (m.key === "brief") hit.brief = passagesOf(m.indices, doc.first.length);
    }
    ranked.push(doc); found.set(doc, hit);
  }
  const filter = request.filter ?? "all";
  // Counts: « Tous » holds every ticket found; each other filter, the found tickets of its category (« other » is in « Tous » only).
  for (const f of FILTERS) counts[f] = ranked.filter((doc) => matches(f, categoryOf(doc.issue))).length;
  return { text, hits: ranked.filter((doc) => matches(filter, categoryOf(doc.issue))).map((doc) => found.get(doc)!), total: docs.length, counts };
}
