// The briefs the host holds, for the page « Briefs » (T-196): one entry per brief of every set, with its title (the first `# ` line of its main text, read on the
// host and cleaned here), its version, its date (the most recent `modified` of its files, when the host gives it: capability `briefs.dates`), the tickets that cite it
// and what it became (the shared summary). Every text that leaves is a host's or an agent's: cleaned.
import { briefEntries, ticketsOfEntry } from "../../../shared/src/ticket/brief-entries.ts";
import { summaryOf } from "../../../shared/src/console-engine/brief-summary.ts";
import { parseEntries } from "../../src/services/briefs/state.ts";
import { CommandError, type DepositedBrief, type Results } from "./contract.ts";
import { cleanLine, titleOf } from "./brief-text.ts";
import { UNREACHABLE } from "./rpc.ts";
import { briefFile, briefSets, briefTickets, listBriefs, plainVerb, type Forge } from "./forge.ts";

/** At most this many main texts are read in one reading; a brief past it keeps its name for title. */
const TITLE_READS = 200;
const PARALLEL = 4;

// A title read on the host, kept while the file is as it was (its size and date): the next reading asks the host again only for a file that changed. Only a file with a date is kept.
const titles = new Map<string, string | null>();

/** The requests « Créer les tickets » still under way (T-214), by `<set>/<entry>`: only `queued` and `running` count; a host without the capability, or one that cannot say now, gives none. */
async function pendingRequests(forge: Forge): Promise<Map<string, NonNullable<DepositedBrief["request"]>>> {
  const out = new Map<string, NonNullable<DepositedBrief["request"]>>();
  let requests: unknown;
  try { requests = (await plainVerb(forge, "briefs.requests", {})).data.requests; } catch (error) {
    if (!(error instanceof CommandError) || error.code === "awaiting_human") throw error;
    return out;
  }
  for (const r of (Array.isArray(requests) ? requests : []) as { set?: unknown; entry?: unknown; state?: unknown; rank?: unknown }[]) {
    if (typeof r?.set !== "string" || typeof r.entry !== "string") continue;
    if (r.state === "running") out.set(`${r.set}/${r.entry}`, { state: "running" });
    else if (r.state === "queued") out.set(`${r.set}/${r.entry}`, { state: "queued", rank: Number.isSafeInteger(r.rank) && (r.rank as number) >= 1 ? (r.rank as number) : 1 });
  }
  return out;
}

/** What `briefs.citations` says of one set: the keys of the briefs that cite each cited entry, or null when the host did not compute (a bound passed, or it could not answer). `outdated`: the capability is missing. */
type Citations = { state: "computed"; cited: Map<string, { count: number; by: string[] }> } | { state: "not-computed" } | { state: "unsupported" };

async function citationsOf(forge: Forge, set: string, names: ReadonlySet<string>): Promise<Citations> {
  let data;
  try { data = (await plainVerb(forge, "briefs.citations", { set })).data; } catch (error) {
    if (error instanceof CommandError && error.code === "host_outdated") return { state: "unsupported" };
    if (!(error instanceof CommandError) || error.code === "awaiting_human") throw error;
    return { state: "not-computed" };
  }
  if (data.computed !== true) return { state: "not-computed" };
  const cited = new Map<string, { count: number; by: string[] }>();
  for (const c of data.cited) {
    // A name the host gives is checked against the entries it listed (a folder carries its closing bar): anything else is not a brief of this set. An entry never cites itself.
    const entry = c.entry.endsWith("/") ? c.entry.slice(0, -1) : c.entry;
    if (!names.has(entry)) continue;
    const by = [...new Set(c.by.map((n) => (n.endsWith("/") ? n.slice(0, -1) : n)))].filter((n) => names.has(n) && n !== entry);
    if (by.length === 0) continue;
    cited.set(entry, { count: by.length < c.by.length ? by.length : Math.max(by.length, c.count), by: by.map((n) => `${set}/${n}`) });
  }
  return { state: "computed", cited };
}

export async function readDeposited(forge: Forge): Promise<Results["briefs.deposited"]> {
  const sets = (await briefSets(forge)).sets.map((s) => s.set).sort();
  const cited = await briefTickets(forge);
  const entries: DepositedBrief[] = [];
  const failed: string[] = [];
  const requests = await pendingRequests(forge);
  let citations: Results["briefs.deposited"]["citations"] = "computed";
  let versions = true;
  const jobs: (() => Promise<void>)[] = [];
  let reads = 0;
  for (const set of sets) {
    let listed;
    try { listed = await listBriefs(forge, set); } catch (error) {
      // A host that does not answer fails the whole reading (the screen keeps the list it had); a set it cannot give is said.
      if ((error as Error).message === UNREACHABLE || (error instanceof CommandError && error.code === "awaiting_human")) throw error;
      failed.push(set);
      continue;
    }
    let held: ReturnType<typeof parseEntries> = null;
    try { held = parseEntries((await plainVerb(forge, "briefs.versions", { set })).data.entries); } catch (error) {
      if (!(error instanceof CommandError)) throw error;
    }
    if (held === null) versions = false;
    const dates = new Map(listed.files.map((f) => [f.path, f.modified]));
    const listedEntries = briefEntries(listed.files);
    // Who cites whom: asked once a set, only of a host that announces it; a host that says « not computed » makes no brief of the set a reference.
    const cites = citations === "unsupported" ? ({ state: "unsupported" } as Citations) : await citationsOf(forge, set, new Set(listedEntries.map((e) => e.name)));
    if (cites.state === "unsupported") citations = "unsupported";
    else if (cites.state === "not-computed") citations = "not-computed";
    for (const entry of listedEntries) {
      const mine = ticketsOfEntry(set, entry.name, cited.tickets);
      const stamps = entry.files.map((f) => dates.get(f.path)).filter((m): m is number => typeof m === "number");
      const item: DepositedBrief = {
        key: `${set}/${entry.name}`, set, name: cleanLine(entry.name, 200), kind: entry.kind, files: entry.files.length, title: cleanLine(entry.name),
        version: held?.[entry.name]?.version ?? null, ...(stamps.length > 0 ? { modified: Math.max(...stamps) } : {}),
        tickets: mine.map((t) => ({ key: t.key, title: t.title, status: t.status })), summary: summaryOf(mine),
      };
      const request = requests.get(item.key);
      if (request !== undefined) item.request = request;
      const by = cites.state === "computed" ? cites.cited.get(entry.name) : undefined;
      if (by !== undefined) item.citedBy = by;
      entries.push(item);
      const main = entry.main === null ? undefined : entry.files.find((f) => f.path === entry.main);
      if (main === undefined || !main.text) continue;
      const stamp = dates.get(main.path);
      const id = `${forge.host}\0${set}/${main.path}\0${main.bytes}\0${stamp ?? ""}`;
      if (stamp !== undefined && titles.has(id)) { item.title = titleOf(titles.get(id) ?? null, entry.name); continue; }
      if (reads >= TITLE_READS) continue;
      reads += 1;
      jobs.push(async () => {
        try {
          const text = (await briefFile(forge, `${set}/${main.path}`)).text;
          if (stamp !== undefined) { if (titles.size > 2000) titles.clear(); titles.set(id, text === null ? null : text.slice(0, 64 * 1024)); }
          item.title = titleOf(text, entry.name);
        } catch { /* The title stays the entry's name. */ }
      });
    }
  }
  for (let i = 0; i < jobs.length; i += PARALLEL) await Promise.all(jobs.slice(i, i + PARALLEL).map((job) => job()));
  return { host: forge.host, entries, sets, failed, unread: cited.unread, versions, citations };
}
