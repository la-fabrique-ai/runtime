// Where a ticket that waits for another really starts, checked in this clone (T-23). The control announces the
// branch (`startsFrom`); this clone does not take it on trust: that branch must be the top of the awaited ticket's
// stack as this clone reads it (its last sub-task in the repository), present in the team mirror, and the ticket
// must stand on it: the common point of that branch and the ticket's bottom branch is not in the repository's
// base (realStartsFrom, one rule for ship, fetch and review). A read (fetch, review, stack) falls back to the repository's
// base and says so; a ship refuses when the branch is not the top or is absent (signing from the wrong limit would sign commits that
// are not the ticket's); when the ticket does not stand on it it takes the base, as before, and says so.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { agentRef, githubRef, realStartsFrom, refExists } from "./ship-plan.ts";
import { readTicket, type TicketStack } from "../host/stack.ts";
import type { LaptopHost } from "../host/state.ts";

export type Awaited = { ticket: string; branch: string; stack: TicketStack };

export async function checkedStartsFrom(
  ctx: Context, root: string, remote: string, host: LaptopHost, team: string, t: TicketStack,
  mode: "refuse" | "base",
): Promise<Awaited | null> {
  if (t.startsFrom === null) return null;
  const { ticket, branch } = t.startsFrom;
  let stack: TicketStack;
  try {
    stack = await readTicket(ctx, host, ticket, team);
  } catch (e) {
    // A read goes on from the base; a ship cannot tell what it would sign.
    if (mode === "refuse" || !(e instanceof ForgeError)) throw e;
    ctx.err(`${t.id} starts from ${ticket}'s ${branch}, but ${ticket} cannot be read (${printable(e.message)}): read from ${t.base} instead.`);
    return null;
  }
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
  const baseRef = githubRef(t.base.slice("origin/".length));
  if (mode === "refuse" && !(await refExists(ctx, root, baseRef))) {
    throw new ForgeError(`${t.id} starts from ${ticket}'s ${branch}, but ${t.base} is not in your clone: run forge fetch ${t.id}: nothing shipped`);
  }
  const from = await realStartsFrom(ctx, root, remote, t.startsFrom, t.subtasks[0], baseRef);
  if (from === null) {
    ctx.err(`${t.id} does not stand on ${ticket}'s ${branch} in this clone: taken from ${t.base}.`);
    return null;
  }
  return { ticket, branch, stack };
}
