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
  threshold: 0.35, useTokenSearch: true, tokenMatch: "any", useExtendedSearch: false,
};

const NUMBER = /^t?-?(\d{1,9})$/i;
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
  const found = text === "" ? docs : [...new Set([...first, ...new Fuse(docs, OPTIONS).search(text).map((r) => r.item)])];
  const counts = { all: found.length, toSend: 0, awaits: 0, running: 0, done: 0, none: 0 };
  for (const doc of found) {
    if (doc.from === "local") counts.toSend += 1;
    else if (doc.category !== null) counts[COUNT_OF[doc.category]] += 1;
  }
  return { text, local: found.filter((d) => d.from === "local").map((d) => d.id), deposited: found.filter((d) => d.from === "deposited").map((d) => d.id), counts };
}
