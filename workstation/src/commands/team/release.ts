// forge team release <executor>: relayed to the host's forge team release.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { relayed, remoteExec, TEAM_USAGE, type TeamLaptopOptions } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";

export async function release(ctx: Context, args: string[], opts: TeamLaptopOptions): Promise<number> {
  const [a] = args;
  if (a === undefined) throw new ForgeError(`an executor is required.\n${TEAM_USAGE}`);
  return relayed(ctx, await remoteExec(ctx, await selectHost(ctx, opts.host), ["forge-host", "team", "release", a]));
}
