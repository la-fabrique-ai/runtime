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
  "request.answer": (a) => (typeof a.revision === "number" ? "the Pilot to read your answers" : "the orchestrator to hand the work back to an executor"),
  "ticket.spec-request": () => "the Pilot to write the spec",
  "ticket.approve": (a) => (a.file === "split" ? "the stack to be created" : "the Pilot to write the split"),
  "ticket.request-change": (a) => `the Pilot to write a new version of the ${String(a.file)}`,
  "ticket.retry": () => "the orchestrator to try again",
};

/** Whether a gesture hands the ticket over (the loop then waits for what comes back). */
export const handsOver = (verb: string): boolean => Object.hasOwn(AFTER, verb);

// A pause that a key ends: true when a key was pressed. Without a terminal, a plain pause.
async function pause(ctx: Context, ms: number): Promise<boolean> {
  if (ctx.prompt.waitKey !== undefined) return ctx.prompt.waitKey(ms);
  await (ctx.sleep?.(ms) ?? new Promise((r) => setTimeout(r, ms)));
  return false;
}

/**
 * Waits after `verb` was sent on ticket `id`, whose status was `before` when the gesture left: nothing when the ticket,
 * read now, already waits for the human or has already changed status (an approved split launches the ticket at
 * once); else until its status is no longer `before`, or its `awaits` no longer what it is now, a key, or the bound. A
 * failed read ends the wait.
 */
export async function waitForChange(ctx: Context, host: LaptopHost, id: string, verb: string, params: Record<string, unknown>, before: string): Promise<void> {
  let now: TicketWhole;
  try {
    now = (await readTicketWhole(ctx, host, id)).reply;
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    ctx.err(e.message);
    return;
  }
  const moved = (w: TicketWhole) => w.ticket.status !== before || (w.awaits ?? null) !== (now.awaits ?? null);
  if ((typeof now.awaits === "string" && now.awaits !== "") || now.ticket.status !== before) return;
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
