// forge-host pilot-wake <genre> <ticket>   (on the host)
//
// The tail of a gesture that asked the host to answer first (T-248.1, host/src/workstation-api/pilot-wake.ts): started detached by
// the `forge-host rpc` that answered, it wakes the Pilot (reads its session, starts it if needed, passes the hand, or types the fixed
// line of a pause or a resume), bounded to 180 s. It reads nothing from its input and prints nothing; a failed wake is rescued by
// the Pilot's queue and reminders, as before.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { loadConfig } from "../../services/config/config.ts";
import { configPath } from "../../services/config/paths.ts";
import { isWakeKind, runWake } from "../../workstation-api/pilot-wake.ts";

export async function cmdPilotWake(ctx: Context, kind: string | undefined, ticket: string | undefined): Promise<number> {
  if (!isWakeKind(kind) || !isTicketId(ticket)) throw new ForgeError("Usage: forge-host pilot-wake <wake|wake-cloned|paused|resumed> <ticket>");
  const project = loadConfig(configPath()).project;
  if (project === null) throw new ForgeError("no project on this host: forge project");
  await runWake(ctx, project, ticket, kind);
  return 0;
}
