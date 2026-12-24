// After a gesture that hands the ticket to the Pilot or the orchestrator, the loop waits for what comes back: it says
// what it waits for, reads the ticket until what it waits for from the human (`awaits`) or its status changes, then the
// menu shows it as it is. A key stops waiting at once. The wait has a bound, and a pace.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { readTicketWhole, type TicketWhole } from "../../services/host/reading.ts";
import type { LaptopHost } from "../../services/host/state.ts";

/** One read every 3 s, 100 reads at most: the wait ends after 5 minutes. */
export const WAIT_PACE_MS = 3_000;
export const WAIT_READS = 100;

// What the human waits for, by the gesture sent.
const AFTER: Record<string, (params: Record<string, unknown>) => string> = {
  "ticket.prepare": () => "the Pilot's first questions",
  "request.answer": () => "the Pilot to read your answers",
  "ticket.spec-request": () => "the Pilot to write the spec",
  "ticket.approve": () => "the Pilot to write the split",
  "ticket.request-change": (a) => `the Pilot to write a new version of the ${String(a.file)}`,
};

/**
 * Whether a gesture hands the ticket to the Pilot for a step that comes back to the human within minutes (the loop then
 * waits for it): preparing, answering a question of the Pilot, asking for the spec, approving the spec, asking a change.
 * Approving the spec of a ticket that has started (`started`) asks nothing of the Pilot either: forge writes it and closes the
 * change (T-164). Approving the split creates nothing (the ticket is ready, launching is another gesture) and waits for no one, so it
 * hands nothing over; an executor's request answered and a retry give the work back to the orchestrator: what follows
 * is the executors' work, and the loop says so instead of waiting (`resumes`).
 */
export const handsOver = (verb: string, params: Record<string, unknown>, started = false): boolean =>
  Object.hasOwn(AFTER, verb) && !resumes(verb, params) && !(verb === "ticket.approve" && (params.file === "split" || (params.file === "spec" && started)));

/** A gesture after which the work resumes with the orchestrator: an executor's request answered (no revision), a retry. */
export const resumes = (verb: string, params: Record<string, unknown>): boolean =>
  verb === "ticket.retry" || (verb === "request.answer" && typeof params.revision !== "number");

// A pause that a key ends: true when a key was pressed. Without a terminal, a plain pause.
async function pause(ctx: Context, ms: number): Promise<boolean> {
  if (ctx.prompt.waitKey !== undefined) return ctx.prompt.waitKey(ms);
  await (ctx.sleep?.(ms) ?? new Promise((r) => setTimeout(r, ms)));
  return false;
}

/**
 * Waits after `verb` was sent on ticket `id`: nothing when the ticket, read now, already waits for the human; else
 * until its `awaits` or its status is no longer what it is now, a key, or the bound. A failed read ends the wait.
 */
export async function waitForChange(ctx: Context, host: LaptopHost, id: string, verb: string, params: Record<string, unknown>): Promise<void> {
  let now: TicketWhole;
  try {
    now = (await readTicketWhole(ctx, host, id)).reply;
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    ctx.err(e.message);
    return;
  }
  const moved = (w: TicketWhole) => w.ticket.status !== now.ticket.status || (w.awaits ?? null) !== (now.awaits ?? null);
  if (typeof now.awaits === "string" && now.awaits !== "") return;
  const what = AFTER[verb]?.(params) ?? "the ticket to move";
  ctx.out(`Waiting for ${what} (press a key to stop waiting)…`);
  for (let i = 0; i < WAIT_READS; i++) {
    if (await pause(ctx, WAIT_PACE_MS)) {
      ctx.out("Stopped waiting.");
      return;
    }
    let next: TicketWhole;
    try {
      next = (await readTicketWhole(ctx, host, id)).reply;
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      ctx.err(e.message);
      return;
    }
    if (moved(next)) return;
  }
  ctx.out(`Still waiting for ${what} after ${(WAIT_PACE_MS * WAIT_READS) / 60_000} minutes: the menu as it is now.`);
}
