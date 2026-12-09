// The workstation's side of the Pilot's deadline. The engine and laptop share a monotonic clock; for SSH,
// express the same deadline in the remote kernel's uptime, bound to that boot (the host reads it back,
// host/src/services/sessions/pilot-deadline.ts). Wall clocks may differ.
import type { ForgeError, Context } from "../../../../shared/src/system/context.ts";
import { HostUnreachable, remoteExec } from "./remote.ts";
import type { LaptopHost } from "./state.ts";
import { PILOT_CLOCK, PILOT_CLOCK_FAILURE, pilotDeadlineFromEnv, readHostClock } from "../../../../shared/src/workstation-api/pilot-checks.ts";

const monotonicMs = () => Number(process.hrtime.bigint() / 1_000_000n);

// Sample first, then add only the time still available after SSH returns.
// A slow probe or a delayed second SSH connection can only shorten the budget.
export async function remotePilotEnv(ctx: Context, host: LaptopHost, expired: ForgeError): Promise<string[]> {
  const end = pilotDeadlineFromEnv();
  if (end === undefined) return [];
  const left = end - monotonicMs();
  if (left <= 0) throw expired;
  const result = await remoteExec(ctx, host, PILOT_CLOCK, undefined, left);
  // A silent host can use the entire budget. Check that the probe answered
  // before deciding that a valid sample arrived too late.
  const clock = readHostClock(result);
  if (clock === null) throw new HostUnreachable(PILOT_CLOCK_FAILURE);
  const remaining = end - monotonicMs();
  if (remaining <= 0) throw expired;
  return ["env", `FORGE_PILOT_BOOT_ID=${clock.boot}`, `FORGE_PILOT_DEADLINE_MS=${clock.ms + remaining}`];
}
