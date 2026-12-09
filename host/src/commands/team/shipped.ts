// forge team shipped <ticket> (hôte) : forge ship a poussé la pile ; ses PR sur stdin, au canal réservé.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError, readStdin } from "../../../../shared/src/system/context.ts";
import type { TeamOptions } from "../../services/project/project.ts";
import { humanGesture } from "../../workstation-api/control.ts";

// Le tableau [{subtask, url}…] de `forge team shipped`, lu sur stdin.
function readPrs(text: string): unknown[] {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new ForgeError("forge team shipped reads a JSON array of {subtask, url} on stdin");
  }
  if (!Array.isArray(v)) throw new ForgeError("forge team shipped reads a JSON array of {subtask, url} on stdin");
  return v;
}

export async function shippedCommand(ctx: Context, a: string | undefined, opts: TeamOptions): Promise<number> {
  return humanGesture(ctx, a, async (id) => ({ op: "shipped", id, prs: readPrs(await (opts.stdin ?? readStdin)()) }));
}
