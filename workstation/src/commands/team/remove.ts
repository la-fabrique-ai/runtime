// forge team remove <executor> (#333): an executor left after executors.count went down, removed on the host after a
// yes here. The host refuses a member of the config, the control, and an executor that holds a mission.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { relayed, remoteExec, TEAM_USAGE, type TeamLaptopOptions } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";

export async function remove(ctx: Context, args: string[], opts: TeamLaptopOptions): Promise<number> {
  const [a] = args;
  if (a === undefined) throw new ForgeError(`an executor is required.\n${TEAM_USAGE}`);
  const host = await selectHost(ctx, opts.host);
  const yes = await ctx.prompt.confirm(`Remove ${printable(a)} from ${host.name}? It goes (its container or VM); its workspace stays on the host.`);
  if (yes !== true) {
    ctx.out("Nothing removed.");
    return 1;
  }
  // The yes is given here: the host asks nothing more (--force), and still refuses an executor with a mission.
  return relayed(ctx, await remoteExec(ctx, host, ["forge-host", "team", "remove", a, "--force"]));
}
