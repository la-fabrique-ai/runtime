// `forge tickets`, on the human's machine (briefs spec, §6.6): read the tickets from the host, never
// from a session on it. `--json` prints the host's line as it is (docs/reading.md); otherwise a
// readable form, every text from the ticket base passed through printableText.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { baseNote, dependsNote, guarded, pendingNote, refusedNote, pausedNote, readTickets, stuckLines, waitsFor, type ReadingOptions } from "../../services/host/reading.ts";
import { selectHost } from "../../services/host/state.ts";
import { effectiveNote, handOutOrder, shownEffective } from "../../../../shared/src/ticket/effective-priority.ts";
import { TICKET_STATUSES } from "../../../../shared/src/ticket/model.ts";

const p = (s: string) => printableText(s);

export async function cmdTickets(ctx: Context, statuses: string[], opts: ReadingOptions = {}): Promise<number> {
  for (const s of statuses) {
    if (!(TICKET_STATUSES as readonly string[]).includes(s)) throw new ForgeError(`${p(s)} is not a ticket status (${TICKET_STATUSES.join(", ")})`);
  }
  const host = await selectHost(ctx, opts.host);
  return guarded(ctx, opts.json, async () => {
    const { raw, reply } = await readTickets(ctx, host, statuses);
    if (opts.json) {
      ctx.out(raw);
      return 0;
    }
    if (reply.tickets.length === 0) ctx.out("no ticket under way");
    // In the order the hand-out takes them: the effective priority (T-79: a ticket waited for takes the priority of
    // those that wait for it, as far as this reading shows them), 1 to 4 then 0 (none), then the number.
    const effective = shownEffective(reply.tickets);
    const ordered = handOutOrder(reply.tickets, effective);
    for (const t of ordered) {
      const w = waitsFor(t);
      const b = baseNote(t);
      const dep = dependsNote(t);
      const stopped = pausedNote(t);
      const pend = [pendingNote(t.pendingFixes, t.pendingWait), refusedNote(t.refusedFixes)].filter((x) => x !== null).join(", ") || null;
      const eff = effective.get(t.id);
      ctx.out(`${t.id}  ${t.priority === 0 ? "  " : `P${t.priority}`}${eff === undefined ? "" : ` (${effectiveNote(eff)})`}  ${t.status}  ${p(t.title)}${w === null ? "" : `  (${w})`}${b === null ? "" : `  (${b})`}${dep === null ? "" : `  (${dep})`}${pend === null ? "" : `  (${pend})`}${stopped === null ? "" : `  (${stopped})`}`);
      for (const l of stuckLines(t.problems)) ctx.out(l);
    }
    const shown = new Set(reply.tickets.flatMap((t) => (t.problems ?? []).map((x) => x.text)));
    const waiting = reply.tickets.filter((t) => waitsFor(t) !== null).length;
    if (waiting > 0) ctx.out(`${waiting} ${waiting === 1 ? "ticket waits" : "tickets wait"} for you.`);
    for (const pr of reply.problems) if (!shown.has(pr)) ctx.out(`problem: ${p(pr)}`);
    return 0;
  });
}
