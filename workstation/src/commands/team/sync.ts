// forge team sync <repository>: the host refreshes a mirror, the human's SSH agent forwarded.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { remoteAttachForwarding, TEAM_USAGE, type TeamLaptopOptions } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";

export async function sync(ctx: Context, args: string[], opts: TeamLaptopOptions): Promise<number> {
  const [a] = args;
  if (a === undefined) throw new ForgeError(`a repository name is required.\n${TEAM_USAGE}`);
  return remoteAttachForwarding(ctx, await selectHost(ctx, opts.host), ["forge-host", "team", "sync", a]);
}
