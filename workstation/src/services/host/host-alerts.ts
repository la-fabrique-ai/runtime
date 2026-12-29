// T-225.2: where this machine reads a host's alerts (memory, disk, a pause that lasts, the host's monitoring not read).
// A host that announces `status.host-alerts` gives them in `status`; the list's `problems` may still carry the same lines
// (until the list stops), so they are shown once. A host without the capability has them in the list only. Nothing here
// decides a gesture: the lines are texts for the display, shown through printableText by the caller.
import type { Context } from "../../../../shared/src/system/context.ts";
import { hostHas, readCapabilities } from "./capability.ts";
import { readHostAlerts } from "./reading.ts";
import type { LaptopHost } from "./state.ts";

export const HOST_ALERTS_CAPABILITY = "status.host-alerts";
/** `status` is read at most this often by one reader (the watch of `forge tickets`). */
export const HOST_ALERTS_MS = 30_000;

/**
 * A reader of the problems to show with a list: the list's own, and the host's alerts read in `status` when the host announces
 * the capability (each line once). Capability and alerts are kept for 30 seconds by a long-lived reader. A host that does not
 * answer `hello` or `status` leaves the list's problems as they are: an alert is not lost for it.
 */
export function problemsReader(ctx: Context, host: LaptopHost, now: () => number = Date.now): (listProblems: string[]) => Promise<string[]> {
  let kept: { at: number; alerts: string[] | null } | null = null;
  return async (listProblems) => {
    if (kept === null || now() - kept.at >= HOST_ALERTS_MS) {
      let alerts: string[] | null = null;
      try {
        if (hostHas(await readCapabilities(ctx, host), HOST_ALERTS_CAPABILITY)) alerts = (await readHostAlerts(ctx, host)).filter((text) => text.trim() !== "");
      } catch { alerts = null; }
      kept = { at: now(), alerts };
    }
    if (kept.alerts === null) return listProblems;
    const own = new Set(kept.alerts);
    return [...listProblems.filter((text) => !own.has(text)), ...kept.alerts];
  };
}
