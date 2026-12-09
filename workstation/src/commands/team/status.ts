// forge team status: relayed to the host's forge team status.
import type { Context } from "../../context.ts";
import { relayed, remoteExec, type TeamLaptopOptions } from "../../laptop/remote.ts";
import { selectHost } from "../../laptop/state.ts";

export async function status(ctx: Context, opts: TeamLaptopOptions): Promise<number> {
  return relayed(ctx, await remoteExec(ctx, await selectHost(ctx, opts.host), ["forge-host", "team", "status", ...(opts.json ? ["--json"] : []), ...(opts.quick ? ["--quick"] : [])]));
}
