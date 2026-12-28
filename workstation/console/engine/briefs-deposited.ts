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

export async function readDeposited(forge: Forge): Promise<Results["briefs.deposited"]> {
  const sets = (await briefSets(forge)).sets.map((s) => s.set).sort();
  const cited = await briefTickets(forge);
  const entries: DepositedBrief[] = [];
  const failed: string[] = [];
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
    for (const entry of briefEntries(listed.files)) {
      const mine = ticketsOfEntry(set, entry.name, cited.tickets);
      const stamps = entry.files.map((f) => dates.get(f.path)).filter((m): m is number => typeof m === "number");
      const item: DepositedBrief = {
        key: `${set}/${entry.name}`, set, name: cleanLine(entry.name, 200), kind: entry.kind, files: entry.files.length, title: cleanLine(entry.name),
        version: held?.[entry.name]?.version ?? null, ...(stamps.length > 0 ? { modified: Math.max(...stamps) } : {}),
        tickets: mine.map((t) => ({ key: t.key, title: t.title, status: t.status })), summary: summaryOf(mine),
      };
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
  return { host: forge.host, entries, sets, failed, unread: cited.unread, versions };
}
