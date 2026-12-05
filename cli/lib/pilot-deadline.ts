// The engine and laptop share a monotonic clock. For SSH, express the same
// deadline in the remote kernel's uptime, bound to that boot. Wall clocks may differ.
import os from "node:os";
import { ForgeError, type Context, type ExecResult } from "./context.ts";
import { HostUnreachable, remoteExec } from "./laptop/remote.ts";
import type { LaptopHost } from "./laptop/state.ts";
import { pilotDiagnosticCode, PILOT_HOST_UNREACHABLE } from "./pilot-diagnostics.ts";
import { isConversationId } from "./pilot-transcript.ts";

export const PILOT_CLOCK_FAILURE = `${PILOT_HOST_UNREACHABLE}: Cannot read the host clock. Check the connection and the host’s /proc filesystem.`;
// Only this pre-action diagnostic distinguishes a failed clock probe from a lost receipt.
export function pilotHostUnreachable(result: ExecResult): boolean {
  return result.code === 2 && !result.timedOut && result.stdout === "" && pilotDiagnosticCode(result.stderr) === PILOT_HOST_UNREACHABLE;
}

const CLOCK = ["cat", "/proc/sys/kernel/random/boot_id", "/proc/uptime"];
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

function hostClock(result: ExecResult) {
  const [boot, uptime] = result.stdout.trim().split("\n");
  const seconds = /^(\d+(?:\.\d+)?)\s/.exec(uptime ?? "")?.[1];
  const ms = Math.floor(Number(seconds) * 1000);
  if (result.timedOut || result.code !== 0 || !isConversationId(boot) || !Number.isSafeInteger(ms)) {
    throw new HostUnreachable(PILOT_CLOCK_FAILURE);
  }
  return { boot, ms };
}

function engineDeadline(): number | undefined {
  const value = process.env.FORGE_PILOT_DEADLINE_MS;
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new ForgeError("Invalid Pilot deadline.");
  return Number(value);
}

// Sample first, then add only the time still available after SSH returns.
// A slow probe or a delayed second SSH connection can only shorten the budget.
export async function remotePilotEnv(ctx: Context, host: LaptopHost, expired: ForgeError): Promise<string[]> {
  const end = engineDeadline();
  if (end === undefined) return [];
  const left = end - monotonicMs();
  if (left <= 0) throw expired;
  const result = await remoteExec(ctx, host, CLOCK, undefined, left);
  // A silent host can use the entire budget. Check that the probe answered
  // before deciding that a valid sample arrived too late.
  const clock = hostClock(result);
  const remaining = end - monotonicMs();
  if (remaining <= 0) throw expired;
  return ["env", `FORGE_PILOT_BOOT_ID=${clock.boot}`, `FORGE_PILOT_DEADLINE_MS=${clock.ms + remaining}`];
}

// Keep this deadline in boot time throughout the operation, including host suspend.
export async function hostPilotDeadline(ctx: Context): Promise<number | undefined> {
  const end = engineDeadline();
  if (end === undefined) return undefined;
  const sampled = hostUptimeMs();
  const boot = process.env.FORGE_PILOT_BOOT_ID;
  if (boot === undefined) return sampled + end - monotonicMs();
  const clock = hostClock(await ctx.exec(CLOCK, { timeoutMs: PROBE_MS }));
  return boot === clock.boot ? sampled + end - clock.ms : 0;
}
