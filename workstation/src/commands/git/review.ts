// `forge review <ticket>`, and « Review the diff » in the menu of a ticket in human-review (la-fabrique-ai/runtime#335,
// step 1): the ticket's stack fetched as `forge fetch <ticket>` does, then the user's own review command, run in the
// ticket's working clone (in the review folder with {tree}), on the range from the ticket's base to the top of its
// stack. forge never adds an argument: what the tool shares or publishes is not its business, and the code reviewed
// does not leave this machine.
import { basename, join } from "node:path";
import { ForgeError, mustSucceed, type Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { checkedStartsFrom } from "../../services/git/starts-from.ts";
import { agentRef, githubRef, refExists } from "../../services/git/ship-plan.ts";
import { readTicket } from "../../services/host/stack.ts";
import { laptopDataDir } from "../../services/install/paths.ts";
import { loadReviewCommand, reviewArgv, reviewSettingsPath, wantsTree } from "../../services/review/command.ts";
import { fetchTicket } from "./fetch.ts";
import { placeWorktree } from "../../services/git/worktree.ts";

/** Where a ticket's review worktree lives ({tree}): one per clone and ticket, beside the previews, never one of them. */
export function reviewDir(clonePath: string, ticket: string): string {
  return join(laptopDataDir(), "reviews", `${basename(clonePath)}-${ticket}`);
}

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
  // The base fetched by name: the clone's own refspecs miss it when the clone follows a single other branch.
  // T-23: a ticket that starts from another ticket's branch is reviewed from that branch's top (the team mirror,
  // fetched above), so the awaited ticket is not read twice.
  const branch = t.base.slice("origin/".length);
  // The base is fetched first: whether the ticket stands on the awaited branch is decided against it.
  await mustSucceed(`git fetch origin ${printable(branch)}`,
    ctx.exec(["git", "fetch", "--no-tags", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { cwd: root }));
  const from = await checkedStartsFrom(ctx, root, remote, host, team, t, "base");
  const base = from === null ? githubRef(branch) : agentRef(remote, from.branch.slice("agent/".length));
  const head = agentRef(remote, top.branch.slice("agent/".length));
  for (const ref of [base, head]) {
    if (!(await refExists(ctx, root, ref))) throw new ForgeError(`${printable(ref)} is not in your clone ${root}: nothing to review`);
  }
  // {tree}: the top of the stack checked out in a worktree of its own, apart from the clone and from a preview's.
  let tree = "";
  if (wantsTree(command)) {
    tree = reviewDir(root, id);
    const sha = (await mustSucceed("git rev-parse", ctx.exec(["git", "rev-parse", "--verify", `${head}^{commit}`], { cwd: root }))).stdout.trim();
    await placeWorktree(ctx, root, tree, sha);
  }
  const argv = reviewArgv(command, { clone: root, base, head, tree });
  ctx.out(`Reviewing ${id}: ${from?.branch ?? t.base}..${top.branch}, in ${tree ? `${tree} (its top, apart from ${root})` : root}`);
  // With {tree}, the command runs in that folder, for a tool that compares the folder it runs in.
  return ctx.attach(argv, { cwd: tree || root });
}
