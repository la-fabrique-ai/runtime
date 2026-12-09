// The host's side of the Pilot's deadline: its own clock, and the deadline a workstation sent in the
// host's boot clock (workstation/src/services/host/pilot-deadline.ts sends it). Wall clocks may differ.
import os from "node:os";
import type { Context } from "../../../../shared/src/system/context.ts";
import { PILOT_CLOCK, PILOT_CLOCK_FAILURE, PilotClockUnreadable, pilotDeadlineFromEnv, readHostClock } from "../../../../shared/src/workstation-api/pilot-checks.ts";

const PROBE_MS = 7_000;
// On the Linux host libuv reads /proc/uptime (or CLOCK_BOOTTIME), including suspend.
export function hostUptimeMs(): number {
  try { return os.uptime() * 1000; }
  catch (error) {
    // The Forge host runs Linux. A sandboxed macOS workstation may deny sysctl.
    if (process.platform === "linux") throw error;
    return performance.now();
  }
}
const monotonicMs = () => Number(process.hrtime.bigint() / 1_000_000n);

// Keep this deadline in boot time throughout the operation, including host suspend.
export async function hostPilotDeadline(ctx: Context): Promise<number | undefined> {
  const end = pilotDeadlineFromEnv();
  if (end === undefined) return undefined;
  const sampled = hostUptimeMs();
  const boot = process.env.FORGE_PILOT_BOOT_ID;
  if (boot === undefined) return sampled + end - monotonicMs();
  const clock = readHostClock(await ctx.exec(PILOT_CLOCK, { timeoutMs: PROBE_MS }));
  if (clock === null) throw new PilotClockUnreadable(PILOT_CLOCK_FAILURE);
  return boot === clock.boot ? sampled + end - clock.ms : 0;
}
