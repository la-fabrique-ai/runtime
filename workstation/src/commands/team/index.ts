// forge team up | assign | release | pause | resume | status | sync | summary, on the Mac: each
// runs the host's own `forge team …` over SSH; `up` then registers every
// container of the project as a machine in Herdr App.
//
// This file holds the switch over the sub-commands and the option checks shared by several of them;
// each sub-command is in its own file.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { TEAM_USAGE, type TeamLaptopOptions } from "../../services/host/remote.ts";
import { upCommand } from "./up.ts";
import { abandon } from "./abandon.ts";
import { assign } from "./assign.ts";
import { release } from "./release.ts";
import { pause, resume } from "./pause.ts";
import { remove } from "./remove.ts";
import { status } from "./status.ts";
import { summary } from "./summary.ts";
import { sync } from "./sync.ts";

export async function cmdTeamLaptop(ctx: Context, args: string[], opts: TeamLaptopOptions = {}): Promise<number> {
  const [sub] = args;
  if (opts.json && !["status", "summary"].includes(sub ?? "")) {
    throw new ForgeError(`--json only goes with status and summary: forge team status --json\n${TEAM_USAGE}`);
  }
  if (opts.watch && sub !== "status") throw new ForgeError(`--watch only goes with status: forge team status --watch\n${TEAM_USAGE}`);
  if (opts.quick && sub !== "status") throw new ForgeError(`--quick only goes with status: forge team status --quick\n${TEAM_USAGE}`);
  if (opts.base !== undefined && sub !== "assign") throw new ForgeError(`--base only goes with assign\n${TEAM_USAGE}`);
  if (opts.repository !== undefined && sub !== "assign" && sub !== "abandon") {
    throw new ForgeError(`--repository only goes with assign and abandon, --base with assign\n${TEAM_USAGE}`);
  }
  switch (sub) {
    case "up": return upCommand(ctx, args.slice(1), opts);
    case "assign": return assign(ctx, args.slice(1), opts);
    case "abandon": return abandon(ctx, args.slice(1), opts);
    case "release": return release(ctx, args.slice(1), opts);
    case "pause": return pause(ctx, args.slice(1), opts);
    case "resume": return resume(ctx, args.slice(1), opts);
    case "remove": return remove(ctx, args.slice(1), opts);
    case "status": return status(ctx, opts);
    case "summary": return summary(ctx, opts);
    case "sync": return sync(ctx, args.slice(1), opts);
    default: throw new ForgeError(TEAM_USAGE);
  }
}
