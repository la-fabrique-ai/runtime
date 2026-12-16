// Where a ticket that waits for another really starts, checked in this clone (T-23). The control announces the
// branch (`startsFrom`); this clone does not take it on trust: that branch must be the top of the awaited ticket's
// stack as this clone reads it (its last sub-task in the repository), present in the team mirror, and an ancestor
// of the ticket's own bottom branch (realStartsFrom). A read (fetch, review, stack) falls back to the repository's
// base and says so; a ship refuses, since signing from the wrong limit would sign commits that are not the ticket's.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { agentRef, realStartsFrom, refExists } from "./ship-plan.ts";
import { readTicket, type TicketStack } from "../host/stack.ts";
import type { LaptopHost } from "../host/state.ts";

export type Awaited = { ticket: string; branch: string; stack: TicketStack };

export async function checkedStartsFrom(
  ctx: Context, root: string, remote: string, host: LaptopHost, team: string, t: TicketStack,
  mode: "refuse" | "base",
): Promise<Awaited | null> {
  if (t.startsFrom === null) return null;
  const { ticket, branch } = t.startsFrom;
  const stack = await readTicket(ctx, host, ticket, team);
  const top = stack.subtasks.at(-1);
  const problem = async (): Promise<string | null> => {
    if (top === undefined || top.branch !== branch) {
      return `${branch} is not the top of ${ticket}'s stack (${top === undefined ? "no sub-task" : printable(top.branch)})`;
    }
    if (!(await refExists(ctx, root, agentRef(remote, branch.slice("agent/".length))))) {
      return `${branch} (the top of ${ticket}) is not in your clone's refs of the team mirror: run forge fetch ${ticket}`;
    }
    return null;
  };
  const bad = await problem();
  if (bad !== null) {
    if (mode === "refuse") throw new ForgeError(`${t.id} starts from ${ticket}'s ${branch}, but ${bad}: nothing shipped`);
    ctx.err(`${t.id} starts from ${ticket}'s ${branch}, but ${bad}: read from ${t.base} instead.`);
    return null;
  }
  const from = await realStartsFrom(ctx, root, remote, t.startsFrom, t.subtasks[0]);
  if (from === null) {
    ctx.err(`${t.id} does not stand on ${ticket}'s ${branch} in this clone: taken from ${t.base}.`);
    return null;
  }
  return { ticket, branch, stack };
}
