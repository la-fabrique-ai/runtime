// `forge review <ticket>`, and « Review the diff » in the menu of a ticket in human-review (la-fabrique-ai/runtime#335,
// step 1): the ticket's stack fetched as `forge fetch <ticket>` does, then the user's own review command, run in the
// ticket's working clone, on the range from the ticket's base to the top of its stack. forge never adds an argument:
// what the tool shares or publishes is not its business, and the code reviewed does not leave this machine.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { agentRef, githubRef, refExists } from "../../services/git/ship-plan.ts";
import { readTicket } from "../../services/host/stack.ts";
import { loadReviewCommand, reviewArgv, reviewSettingsPath } from "../../services/review/command.ts";
import { fetchTicket } from "./fetch.ts";

export async function cmdReview(ctx: Context, id: string | undefined, opts: { host?: string; cwd?: string } = {}): Promise<number> {
  if (id === undefined) throw new ForgeError("forge review takes a ticket id, such as T-3: forge review <ticket>");
  const command = loadReviewCommand();
  if (command === null) {
    throw new ForgeError(`No review command set: write it in ${reviewSettingsPath()}, such as {"command": ["git", "difftool", "--dir-diff", "{base}...{head}"]} (docs/commands.md)`);
  }
  // The stack fetched and shown, as « Fetch its stack ».
  const { code, root, remote, host, team } = await fetchTicket(ctx, id, opts);
  if (code !== 0) return code;
  const t = await readTicket(ctx, host, id, team);
  const top = t.subtasks.at(-1);
  if (top === undefined) throw new ForgeError(`${id} has no stack yet: nothing to review`);
  const base = githubRef(t.base.slice("origin/".length));
  const head = agentRef(remote, top.branch.slice("agent/".length));
  for (const ref of [base, head]) {
    if (!(await refExists(ctx, root, ref))) throw new ForgeError(`${printable(ref)} is not in your clone ${root}: nothing to review`);
  }
  const argv = reviewArgv(command, { clone: root, base, head });
  ctx.out(`Reviewing ${id}: ${t.base}..${top.branch}, in ${root}`);
  return ctx.attach(argv, { cwd: root });
}
