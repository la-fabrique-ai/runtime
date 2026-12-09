// forge team release <executor>: relayed to the host's forge team release.
import type { Context } from "../../context.ts";
import { ForgeError } from "../../context.ts";
import { relayed, remoteExec, TEAM_USAGE, type TeamLaptopOptions } from "../../laptop/remote.ts";
import { selectHost } from "../../laptop/state.ts";

export async function release(ctx: Context, args: string[], opts: TeamLaptopOptions): Promise<number> {
  const [a] = args;
  if (a === undefined) throw new ForgeError(`an executor is required.\n${TEAM_USAGE}`);
  return relayed(ctx, await remoteExec(ctx, await selectHost(ctx, opts.host), ["forge-host", "team", "release", a]));
}
