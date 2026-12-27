// forge briefs set-columns <set>/<path> ['<json>']: column values of a brief filed in a database of Le Studio. The values
// are given in JSON, or read from stdin (no shell quoting for a name such as Date d'échéance); the header of the file, which mirrors them, is never read to write them.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isBriefPath, isSetName } from "../../../../shared/src/ticket/brief-links.ts";
import { COLUMN_VALUES_BYTES, columnValuesProblem } from "../../../../shared/src/ticket/studio-columns.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { readCapabilities, requireCapability } from "../../services/host/capability.ts";
import { sendRequest } from "../../services/host/answered.ts";
import { selectHost } from "../../services/host/state.ts";
import type { BriefsOptions } from "../../services/briefs/local.ts";

const USE = "forge briefs set-columns <set>/<path> '<json>', or the JSON on stdin";

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) throw new ForgeError(`the values are missing: ${USE}`);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += (chunk as Buffer).length;
    if (size > 2 * COLUMN_VALUES_BYTES) throw new ForgeError(`the values are longer than ${COLUMN_VALUES_BYTES} bytes`);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function setColumns(ctx: Context, target: string, json: string | undefined, opts: BriefsOptions): Promise<number> {
  const at = target.indexOf("/");
  const set = target.slice(0, Math.max(at, 0)), path = target.slice(at + 1);
  if (!isSetName(set) || !isBriefPath(path)) throw new ForgeError(`${printable(target)} is not a file of a brief set: ${USE}`);
  const text = json ?? await readStdin();
  let values: unknown;
  try {
    values = JSON.parse(text);
  } catch {
    throw new ForgeError(`the values are not JSON: forge briefs set-columns ${printable(target)} '{"Status":"Ready"}'`);
  }
  const wrong = columnValuesProblem(values);
  if (wrong !== null) throw new ForgeError(wrong);
  const host = await selectHost(ctx, opts.host);
  requireCapability(await readCapabilities(ctx, host), "briefs.columns", "the writing of columns");
  return sendRequest(ctx, host, "briefs.columns", { set, path, values: values as Record<string, unknown>, ...(opts.expect !== undefined && { expect: opts.expect }) }, { json: opts.json }, (r) => [
    r.columns.length > 0 ? `Taken by the Studio: ${r.columns.join(", ")} (a rollup keeps the value the Studio computes).` : "Nothing written.",
    ...(r.replaced.length > 0 ? [`Replaced: ${r.replaced.map((x) => `${x.column} was ${JSON.stringify(x.value)}`).join("; ")}.`] : []),
    ...(r.reread && r.replaced.length > 0 ? ["The values had changed since the last sync."] : []),
    ...(r.ignored.length > 0 ? [`Ignored by the Studio, which computes them: ${r.ignored.join(", ")}.`] : []),
    `The header of ${set}/${path} follows at a later pass, a minute from now at the earliest.`,
  ].join(" "));
}
