// forge team abandon <executor> <branch> [--repository <name>]: the way out of an assignment refused with « has
// commits that team/… does not have, and the reverse ». It drops the clone's branch (its commits the team mirror
// does not have), so that the next assign starts it again from the mirror. Irreversible: it reads what the clone
// carries (executor.branch), says it, asks, and only a yes sends executor.abandon, with the tip it showed, so a
// branch that moved since is never dropped. A no (or no terminal) does nothing.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { request } from "../../services/host/answered.ts";
import { TEAM_USAGE, type TeamLaptopOptions } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export async function abandon(ctx: Context, args: string[], opts: TeamLaptopOptions): Promise<number> {
  const [executor, branch, extra] = args;
  if (executor === undefined || branch === undefined || extra !== undefined) {
    throw new ForgeError(`an executor and a branch are required.\n${TEAM_USAGE}`);
  }
  const host = await selectHost(ctx, opts.host);
  let repository = opts.repository;
  if (repository === undefined) {
    // The project's only repository, as for assign; with several, the human says which.
    const names = Object.keys((await request(ctx, host, "project.read", {}))?.project?.repositories ?? {});
    if (names.length !== 1) throw new ForgeError(`--repository <name> is required when the project has ${names.length === 0 ? "no repository" : "several"}.\n${TEAM_USAGE}`);
    repository = names[0];
  }
  const params = { executor, repository: repository as string, branch };
  const seen = await request(ctx, host, "executor.branch", params);
  if (seen === null) return 0;
  const shown = `${printable(seen.branch)} in ${printable(seen.executor)} (${printable(seen.repository)})`;
  if (seen.held !== null) throw new ForgeError(`${printable(seen.executor)} holds ${printable(seen.held)}: forge team release ${printable(seen.executor)} first. Nothing abandoned.`);
  if (seen.commits === 0) {
    ctx.out(`${shown} has no commit beyond the team mirror's: nothing to abandon.`);
    return 1;
  }
  const yes = await ctx.prompt.confirm(
    `Abandon ${shown}? It drops ${plural(seen.commits, "commit")} the team mirror does not have` +
    `${seen.marked ? " (an interrupted replacement)" : ""}, tip ${printable(seen.tip).slice(0, 12)}; this cannot be undone. The next assign starts the branch again from the mirror.`);
  if (yes !== true) {
    ctx.out("Nothing abandoned.");
    return 1;
  }
  const done = await request(ctx, host, "executor.abandon", { ...params, tip: seen.tip });
  if (done === null) return 0;
  ctx.out(`Abandoned ${plural(done.abandoned, "commit")} of ${printable(done.branch)} in ${printable(done.executor)}. Assign the sub-task again.`);
  return 0;
}
