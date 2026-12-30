// The fuzzy search of the page « Briefs » (T-196), the engine's, beside the one of the page « Tickets » (`ticket-search.ts`): the same library (Fuse.js), a closed list of three
// fields (the name of the file or folder, the title, the numbers and titles of the tickets), the text typed handed over as a plain pattern and nothing else (no extended syntax,
// no expression, no path, not written to any log). It ranks the briefs the page last read, the entries of this machine's folder and the briefs of the host, and counts each tab.
import Fuse, { type IFuseOptions } from "fuse.js";
import type { BriefSearchReply, BriefsLocal, DepositedBrief } from "./contract.ts";
import { MAX_SEARCH } from "./ticket-search.ts";

type Doc = { id: string; from: "local" | "deposited"; category: DepositedBrief["summary"]["category"] | null; name: string; title: string; tickets: string; keys: string[] };

const KEYS = [{ name: "title", weight: 3 }, { name: "name", weight: 2 }, { name: "tickets", weight: 1 }];
const OPTIONS: IFuseOptions<Doc> = {
  keys: [...KEYS], ignoreDiacritics: true, isCaseSensitive: false, ignoreLocation: true, minMatchCharLength: 2,
  threshold: 0.35, useTokenSearch: true, tokenMatch: "all", useExtendedSearch: false,
};

const NUMBER = /^t?-?(\d{1,9})$/i;

// Texts compared as plain text (never as an expression): no case, no accents, `-` `_` and spaces the same separator.
const plain = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[-_\s]+/g, " ").trim();
/** A name as compared: no trailing folder bar, no `.md`. */
const nameOf = (s: string): string => plain(s.replace(/\/+$/, "").replace(/\.md$/i, ""));
/** The words that weigh: « md » and the words of one or two letters hold nothing alone. */
const heavy = (s: string): string[] => plain(s.replace(/\.md\b/gi, " ")).split(" ").filter((w) => w.length > 2 && w !== "md");
const COUNT_OF = { awaits: "awaits", running: "running", done: "done", none: "none" } as const;

export function searchBriefs(local: BriefsLocal | null, deposited: readonly DepositedBrief[], request: { text: string }): BriefSearchReply {
  const text = String(request.text).normalize("NFC").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim().slice(0, MAX_SEARCH).trim();
  const docs: Doc[] = [
    ...(local?.status === "ok" ? local.entries.map((e): Doc => ({ id: e.name, from: "local", category: null, name: e.name, title: e.title, tickets: (e.retains ?? []).map((t) => `${t.key} ${t.title}`).join(" "), keys: (e.retains ?? []).map((t) => t.key) })) : []),
    ...deposited.map((d): Doc => ({ id: d.key, from: "deposited", category: d.summary.category, name: d.name, title: d.title, tickets: d.tickets.map((t) => `${t.key} ${t.title}`).join(" "), keys: d.tickets.map((t) => t.key) })),
  ];
  // Nothing typed: everything, in the order it was read (the screen sorts).
  // A number typed (« 38 », « T-38 ») puts the briefs of that ticket first: keys are compared as numbers, as the page « Tickets » does.
  const typed = NUMBER.exec(text);
  const first = typed === null ? [] : docs.filter((d) => d.keys.some((k) => k.match(/(\d+)$/)?.[1] === String(Number(typed[1]))));
  let found: Doc[];
  if (text === "") found = docs;
  else {
    const exact = docs.filter((d) => nameOf(d.name) === nameOf(text));
    if (exact.length > 0 && !NUMBER.test(text)) found = exact;
    else {
      const words = heavy(text);
      const phrase = words.join(" ");
      // A piece of a name or of a title, as it is, comes first; then the fuzzy matches that hold every word. No word that weighs, nothing found.
      const whole = phrase === "" ? [] : docs.filter((d) => nameOf(d.name).includes(phrase) || plain(d.title).includes(phrase));
      const fuzzy = phrase === "" ? [] : new Fuse(docs, OPTIONS).search(phrase).map((r) => r.item);
      found = [...new Set([...first, ...whole, ...fuzzy])];
    }
  }
  const counts = { all: found.length, toSend: 0, awaits: 0, running: 0, done: 0, none: 0 };
  for (const doc of found) {
    if (doc.from === "local") counts.toSend += 1;
    else if (doc.category !== null) counts[COUNT_OF[doc.category]] += 1;
  }
  return { text, local: found.filter((d) => d.from === "local").map((d) => d.id), deposited: found.filter((d) => d.from === "deposited").map((d) => d.id), counts };
}
