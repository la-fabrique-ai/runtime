// forge team merged <ticket> (hôte) : toutes les PR du ticket sont fusionnées, au canal réservé.
import type { Context } from "../../../../shared/src/system/context.ts";
import { humanGesture } from "../../workstation-api/control.ts";

export async function mergedCommand(ctx: Context, a: string | undefined): Promise<number> {
  return humanGesture(ctx, a, async (id) => ({ op: "merged", id }));
}
