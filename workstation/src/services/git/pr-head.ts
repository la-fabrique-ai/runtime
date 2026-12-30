// The goal and the short topic of a ticket, as forge ship uses them (T-244): handed in by the last QA, kept and read back by the host
// under the capability `tickets.pr-head`. They are agent texts that leave under the human's name, so they are read only from a host
// that announces the capability (never guessed from the text of an error), and the four checks are replayed here, on this side,
// before any is used: a field the checks refuse is left out, with the reason, and the topic is then the ticket's title cut.
import type { Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { checkPrHead } from "../../../../shared/src/safe-text/pr-head.ts";
import { hostHas, readCapabilities } from "../host/capability.ts";
import type { LaptopHost } from "../host/state.ts";
import type { TicketStack } from "../host/stack.ts";

export const PR_HEAD_CAPABILITY = "tickets.pr-head";

export function prHeadCapability(ctx: Context, host: LaptopHost): () => Promise<boolean> {
  let cached: Promise<boolean> | undefined;
  return () => (cached ??= readCapabilities(ctx, host).then((h) => hostHas(h, PR_HEAD_CAPABILITY), () => false));
}

// What of the goal and the topic may be used, and what was refused (one line each, never the value).
export type PrHeadRead = { goal?: string; topic?: string; refused: string[] };

export async function readPrHead(t: Pick<TicketStack, "prGoal" | "prTopic">, hasCapability: () => Promise<boolean>): Promise<PrHeadRead> {
  if ((t.prGoal === undefined && t.prTopic === undefined) || !(await hasCapability())) return { refused: [] };
  const out: PrHeadRead = { refused: [] };
  // One field at a time: a refused goal does not take the topic with it.
  for (const name of ["goal", "topic"] as const) {
    const value = name === "goal" ? t.prGoal : t.prTopic;
    if (value === undefined) continue;
    const r = checkPrHead({ [name]: value });
    if (r.ok) { const v = r.head[name]; if (v !== undefined) out[name] = v; } else out.refused.push(...r.problems.map((p) => printable(p)));
  }
  return out;
}
