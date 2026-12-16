// forge team sync <repository>: bring a mirror up to date by its level (level 1: the host reads it with its
// deploy key; level 2: this machine pushes it; level 3: the host reads it with the human's SSH agent, forwarded
// in a connection of its own, for a gesture the human launched).
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { prepareMirrors, staleMessage } from "../../services/git/mirror-levels.ts";
import { remoteAttach, remoteAttachForwarding, TEAM_USAGE, type TeamLaptopOptions } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";

export async function sync(ctx: Context, args: string[], opts: TeamLaptopOptions): Promise<number> {
  const [a] = args;
  if (a === undefined) throw new ForgeError(`a repository name is required.\n${TEAM_USAGE}`);
  const host = await selectHost(ctx, opts.host);
  const argv = ["forge-host", "team", "sync", a];
  const prepared = await prepareMirrors(ctx, host, [a]);
  const level = prepared.levels.get(a);
  if (level === 2) {
    const late = prepared.late[0];
    if (late !== undefined) { ctx.err(staleMessage(late)); return 1; }
    ctx.out(`Synced ${a} (pushed by this machine).`);
    return 0;
  }
  return level === 1 ? remoteAttach(ctx, host, argv) : remoteAttachForwarding(ctx, host, argv);
}
