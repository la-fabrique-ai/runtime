// forge briefs entries <set>: the entries of a set (a file, or a folder with its main text and annexes)
// and where each stands, from the tickets that cite it. The same rule as the console's page.
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { TICKET_STATUSES } from "../../../../shared/src/ticket/model.ts";
import {
  briefEntries, entryState, orphanTickets, ticketsOfEntry, type BriefEntry, type EntryState,
} from "../../../../shared/src/ticket/brief-entries.ts";
import { readBrief, readTickets, Unreachable } from "../../services/host/reading.ts";
import { selectHost } from "../../services/host/state.ts";
import type { BriefsOptions } from "../../services/briefs/local.ts";

const STATE: Record<EntryState, string> = { none: "no ticket", open: "under way", done: "all done" };

type Citing = { id: string; status: string; paths: string[] };

/** The tickets as they cite briefs; null when any line lacks `briefs` (an older host): no state is then told, never "no ticket". */
export function citingTickets(list: readonly { id: string; status: string; briefs?: string[] }[]): Citing[] | null {
  return list.every((t) => Array.isArray(t.briefs)) ? list.map((t) => ({ id: t.id, status: t.status, paths: t.briefs! })) : null;
}

/** The lines that say a set's entries, one block per entry. A host older than `briefs` on its tickets cannot say a state. */
export function entryLines(set: string, entries: readonly BriefEntry[], tickets: readonly Citing[] | null): string[] {
  const out: string[] = [];
  for (const e of entries) {
    const mine = tickets === null ? [] : ticketsOfEntry(set, e.name, tickets);
    const state = tickets === null ? "state unknown (older host)" : STATE[entryState(set, e.name, tickets)];
    out.push(`${printable(e.name)}${e.kind === "folder" ? "/" : ""}  ${state}${mine.length ? `  ${mine.map((t) => printable(t.id)).join(", ")}` : ""}`);
    if (e.kind === "folder") {
      out.push(e.main === null ? "  no main text recognised" : `  main: ${printable(e.main.slice(e.name.length + 1))}`);
      for (const a of e.annexes) out.push(`  annex: ${printable(a.slice(e.name.length + 1))}`);
    }
  }
  if (tickets !== null) {
    for (const o of orphanTickets(set, entries, tickets)) out.push(`${printable(o.ticket.id)} cites ${printable(o.entry)}, which is no longer in ${printable(set)}`);
  }
  return out;
}

export async function entries(ctx: Context, set: string, opts: BriefsOptions): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  try {
    const { reply } = await readBrief(ctx, host, set);
    if (!("set" in reply)) throw new ForgeError(`${printable(set)} is not a brief set: forge briefs entries <set>`);
    const list = (await readTickets(ctx, host, [...TICKET_STATUSES])).reply.tickets;
    const tickets = citingTickets(list);
    const found = briefEntries(reply.files);
    if (found.length === 0) ctx.out(`${printable(reply.set)}: no entry`);
    for (const l of entryLines(reply.set, found, tickets)) ctx.out(l);
    return 0;
  } catch (e) {
    if (!(e instanceof Unreachable)) throw e;
    ctx.err(e.message);
    return 2;
  }
}
