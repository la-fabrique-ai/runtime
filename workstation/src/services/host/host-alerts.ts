// T-225.2: where this machine reads a host's alerts (memory, disk, a pause that lasts, the host's monitoring not read).
// A host that announces `status.host-alerts` gives them in `status`; the list carries only the control's problems. A host without the capability has them in the list only. Nothing here
// decides a gesture: the lines are texts for the display, shown through printableText by the caller.
import type { Context } from "../../../../shared/src/system/context.ts";
import { hostHas, readCapabilities } from "./capability.ts";
import { readHostAlerts } from "./reading.ts";
import type { LaptopHost } from "./state.ts";

export const HOST_ALERTS_CAPABILITY = "status.host-alerts";
/** The line shown when the host's alerts cannot be read. */
export const HOST_ALERTS_UNREAD = "The host's alerts could not be read (status did not answer).";
/** `status` is read at most this often by one reader (the watch of `forge tickets`). */
export const HOST_ALERTS_MS = 30_000;

/**
 * A reader of the problems to show with a list: the list's own, and the host's alerts read in `status` when the host announces
 * the capability. Capability and alerts are kept for 30 seconds by a long-lived reader. A host that does not
 * answer `hello` or `status` adds one line saying its alerts could not be read (T-225.5): the alerts do not vanish unseen.
 */
export function problemsReader(ctx: Context, host: LaptopHost, now: () => number = Date.now): (listProblems: string[]) => Promise<string[]> {
  let kept: { at: number; alerts: string[] | null; unread: boolean } | null = null;
  return async (listProblems) => {
    if (kept === null || now() - kept.at >= HOST_ALERTS_MS) {
      let alerts: string[] | null = null, unread = false;
      try {
        if (hostHas(await readCapabilities(ctx, host), HOST_ALERTS_CAPABILITY)) alerts = (await readHostAlerts(ctx, host)).filter((text) => text.trim() !== "");
      } catch { alerts = null; unread = true; }
      kept = { at: now(), alerts, unread };
    }
    if (kept.unread) return [...listProblems, HOST_ALERTS_UNREAD];
    if (kept.alerts === null) return listProblems;
    return [...listProblems, ...kept.alerts];
  };
}
