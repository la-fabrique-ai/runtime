// forge briefs set-columns <set>/<path> '<json>': column values of a brief filed in a database of Le Studio. The values
// are given in JSON; the header of the file, which mirrors them, is never read to write them.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isBriefPath, isSetName } from "../../../../shared/src/ticket/brief-links.ts";
import { columnValuesProblem } from "../../../../shared/src/ticket/studio-columns.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { readCapabilities, requireCapability } from "../../services/host/capability.ts";
import { sendRequest } from "../../services/host/answered.ts";
import { selectHost } from "../../services/host/state.ts";
import type { BriefsOptions } from "../../services/briefs/local.ts";

export async function setColumns(ctx: Context, target: string, json: string, opts: BriefsOptions): Promise<number> {
  const at = target.indexOf("/");
  const set = target.slice(0, Math.max(at, 0)), path = target.slice(at + 1);
  if (!isSetName(set) || !isBriefPath(path)) throw new ForgeError(`${printable(target)} is not a file of a brief set: forge briefs set-columns <set>/<path> '<json>'`);
  let values: unknown;
  try {
    values = JSON.parse(json);
  } catch {
    throw new ForgeError(`the values are not JSON: forge briefs set-columns ${printable(target)} '{"Status":"Ready"}'`);
  }
  const wrong = columnValuesProblem(values);
  if (wrong !== null) throw new ForgeError(wrong);
  const host = await selectHost(ctx, opts.host);
  requireCapability(await readCapabilities(ctx, host), "briefs.columns", "the writing of columns");
  return sendRequest(ctx, host, "briefs.columns", { set, path, values: values as Record<string, unknown> }, { json: opts.json }, (r) => [
    r.columns.length > 0 ? `Written in the Studio: ${r.columns.join(", ")}.` : "Nothing written.",
    ...(r.reread ? ["The values had changed since the last sync: these were written over the current ones."] : []),
    ...(r.ignored.length > 0 ? [`Ignored by the Studio, which computes them: ${r.ignored.join(", ")}.`] : []),
    `The header of ${set}/${path} follows at a later pass, a minute from now at the earliest.`,
  ].join(" "));
}
