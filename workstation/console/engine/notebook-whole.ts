// The whole notebook for the search (T-213): `notebook.read` gives the first page of the observations; the search wants all of them. The engine asks the host for the next pages
// (the offset and the size of T-212, announced by `notebook.read-page`) until nothing is missing, within hard bounds, and keeps what it read for a short time so that a search
// typed key by key does not read again. Nothing is added to the host's protocol: it is the same verb, asked again for the following pages.
import type { NotebookData } from "./notebook-search.ts";

/** The most observations read: past it the search says it ran on what was read. */
export const WHOLE_MAX_ENTRIES = 2_000;
/** The most pages asked after the first (the page size is the host's largest, 100). */
export const WHOLE_MAX_PAGES = 25;
export const WHOLE_PAGE = 100;
/** What was read is kept this long. */
export const WHOLE_NOTEBOOK_MS = 60_000;

export type Page = { offset?: number; limit?: number };
export type Whole = { at: number; data: NotebookData };

const byRecent = (a: NotebookData["entries"][number], b: NotebookData["entries"][number]): number =>
  Number(b.urgent) - Number(a.urgent) || (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The first page, then the next ones while the host says observations are missing, the host pages, the bounds hold and a page gives something new.
 * A page that fails ends the reading there: the search runs on what was read, and `kept` is false: it is not kept, the next search reads again. Reaching a bound is not a failure: what was read is kept, and the answer says what is missing.
 */
export async function readWhole(read: (page: Page) => Promise<NotebookData>): Promise<{ data: NotebookData; kept: boolean }> {
  const first = await read({});
  if (!first.canPage) return { data: first, kept: true };
  const entries = new Map(first.entries.map((e) => [e.id, e]));
  let missing = first.notReturned ?? 0;
  let failed = false;
  for (let pages = 0; missing > 0 && entries.size < WHOLE_MAX_ENTRIES && pages < WHOLE_MAX_PAGES; pages += 1) {
    let page: NotebookData;
    try { page = await read({ offset: entries.size, limit: Math.min(WHOLE_PAGE, WHOLE_MAX_ENTRIES - entries.size) }); } catch { failed = true; break; }
    const before = entries.size;
    for (const e of page.entries) if (entries.size < WHOLE_MAX_ENTRIES && !entries.has(e.id)) entries.set(e.id, e);
    if (entries.size === before) break;
    missing = page.notReturned ?? 0;
  }
  const merged = [...entries.values()].sort(byRecent);
  const data: NotebookData = { ...first, entries: merged, notReturned: missing, truncated: missing > 0 };
  return { data, kept: !failed };
}
