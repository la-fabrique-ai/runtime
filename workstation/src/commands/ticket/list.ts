// `forge tickets`, on the human's machine (briefs spec, §6.6): read the tickets from the host, never
// from a session on it. `--json` prints the host's line as it is (docs/reading.md); otherwise a
// readable form, every text from the ticket base passed through printableText.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { baseNote, dependsNote, guarded, pendingNote, refusedNote, pausedNote, pilotNote, readTickets, stageNote, stuckLines, waitsFor, Unreachable, type ReadingOptions, type TicketLine } from "../../services/host/reading.ts";
import { problemsReader } from "../../services/host/host-alerts.ts";
import { selectHost } from "../../services/host/state.ts";
import { effectiveNote, handOutOrder, shownEffective } from "../../../../shared/src/ticket/effective-priority.ts";
import { priorityWord } from "../../../../shared/src/ticket/priority-words.ts";
import { TICKET_STATUSES } from "../../../../shared/src/ticket/model.ts";
import { requireTerminal, watch } from "../../services/host/watch.ts";

const p = (s: string) => printableText(s);

// `stop` and `tty`: for a test (the watch otherwise runs until killed, on standard output's own terminal).
export type TicketsOptions = ReadingOptions & { watch?: boolean; stop?: AbortSignal; tty?: boolean };

// The readable form: one string per line, and the tickets that wait for the human.
function render(reply: { tickets: TicketLine[]; awaitingReview?: number }, problems: string[]): { lines: string[]; waiting: string[] } {
  const lines: string[] = [];
  if (reply.tickets.length === 0) lines.push("no ticket under way");
  // In the order the hand-out takes them: the effective priority (T-79: a ticket waited for takes the priority of
  // those that wait for it, as far as this reading shows them), 1 to 4 then 0 (none), then the number.
  const effective = shownEffective(reply.tickets);
  const ordered = handOutOrder(reply.tickets, effective);
  for (const t of ordered) {
    const w = waitsFor(t);
    const b = baseNote(t);
    const dep = dependsNote(t);
    const stopped = pausedNote(t);
    const where = stageNote(t);
    const queued = pilotNote(t);
    const pend = [pendingNote(t.pendingFixes, t.pendingWait), refusedNote(t.refusedFixes)].filter((x) => x !== null).join(", ") || null;
    const eff = effective.get(t.id);
    lines.push(`${t.id}  ${priorityWord(t.priority).replace(/^none$/, "").padEnd(6)}${eff === undefined ? "" : ` (${effectiveNote(eff)})`}  ${t.status}  ${p(t.title)}${w === null ? "" : `  (${w})`}${b === null ? "" : `  (${b})`}${dep === null ? "" : `  (${dep})`}${pend === null ? "" : `  (${pend})`}${stopped === null ? "" : `  (${stopped})`}${queued === null ? "" : `  (${queued})`}${where === null ? "" : `  [${where}]`}${t.sensitivity === undefined ? "" : `  [sensitivity ${p(t.sensitivity)}]`}`);
    lines.push(...stuckLines(t.problems));
  }
  const shown = new Set(reply.tickets.flatMap((t) => (t.problems ?? []).map((x) => x.text)));
  const waiting = reply.tickets.filter((t) => waitsFor(t) !== null);
  if (waiting.length > 0) lines.push(`${waiting.length} ${waiting.length === 1 ? "ticket waits" : "tickets wait"} for you.`);
  // T-134: the number that sets the pace, as the host counts it; an older host says nothing, and nothing is guessed.
  if (reply.awaitingReview !== undefined) lines.push(`${reply.awaitingReview} ${reply.awaitingReview === 1 ? "ticket awaits" : "tickets await"} your review.`);
  for (const pr of problems) if (!shown.has(pr)) lines.push(`problem: ${p(pr)}`);
  return { lines, waiting: waiting.map((t) => t.id) };
}

export async function cmdTickets(ctx: Context, statuses: string[], opts: TicketsOptions = {}): Promise<number> {
  if (opts.watch && opts.json) throw new ForgeError("--watch draws the readable form: it does not go with --json");
  if (opts.watch) requireTerminal(opts);
  for (const s of statuses) {
    if (!(TICKET_STATUSES as readonly string[]).includes(s)) throw new ForgeError(`${p(s)} is not a ticket status (${TICKET_STATUSES.join(", ")})`);
  }
  const host = await selectHost(ctx, opts.host);
  // T-225: the host's alerts are read in `status` when the host announces it (once per reading, at most every 30 seconds in the watch), else they are the list's.
  const problems = problemsReader(ctx, host);
  if (opts.watch) {
    // The reading is the same call, over the shared connection; the watch only repeats it.
    return guarded(ctx, false, () => watch(ctx, host, {
      stop: opts.stop, tty: opts.tty, unreachable: (e) => e instanceof Unreachable,
      read: async () => {
        const { reply } = await readTickets(ctx, host, statuses);
        return render(reply, await problems(reply.problems));
      },
    }));
  }
  return guarded(ctx, opts.json, async () => {
    const { raw, reply } = await readTickets(ctx, host, statuses);
    if (opts.json) {
      ctx.out(raw);
      return 0;
    }
    for (const l of render(reply, await problems(reply.problems)).lines) ctx.out(l);
    return 0;
  });
}
