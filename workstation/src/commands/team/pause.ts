// forge team pause | resume <executor>: the host's forge team pause and resume.
// The pause waits on the host until the executor rests: attached, so its lines
// show as they come and Ctrl-C stops the wait.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { relayed, remoteAttach, remoteExec, TEAM_USAGE, type TeamLaptopOptions } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";

export async function pause(ctx: Context, args: string[], opts: TeamLaptopOptions): Promise<number> {
  const [a] = args;
  if (a === undefined) throw new ForgeError(`an executor is required.\n${TEAM_USAGE}`);
  return remoteAttach(ctx, await selectHost(ctx, opts.host), ["forge-host", "team", "pause", a], true);
}

export async function resume(ctx: Context, args: string[], opts: TeamLaptopOptions): Promise<number> {
  const [a] = args;
  if (a === undefined) throw new ForgeError(`an executor is required.\n${TEAM_USAGE}`);
  return relayed(ctx, await remoteExec(ctx, await selectHost(ctx, opts.host), ["forge-host", "team", "resume", a]));
}
