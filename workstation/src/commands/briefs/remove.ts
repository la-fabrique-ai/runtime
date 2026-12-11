// forge briefs remove <set> (#329): a brief set removed from the host, after a yes. The host refuses the set the
// Studio keeps in step, and a set that tickets under way come from (their missions hold a copy of its files);
// finished tickets keep their links, to files then absent. What the Pilot wrote and was not pulled goes too: said
// before the question.
import { rmSync } from "node:fs";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isSetName } from "../../../../shared/src/ticket/brief-links.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { remoteExec } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";
import { recordPath, type BriefsOptions } from "../../services/briefs/local.ts";
import { readSets } from "./list.ts";

export async function remove(ctx: Context, set: string, opts: BriefsOptions): Promise<number> {
  if (!isSetName(set)) throw new ForgeError(`${printable(set)} is not a brief set name (lower-case words and dashes, such as checkout-v2)`);
  const host = await selectHost(ctx, opts.host);
  const found = (await readSets(ctx, host)).find((s) => s.set === set);
  if (found === undefined) throw new ForgeError(`no brief set ${set} on ${host.name}: forge briefs lists them`);
  ctx.out(`${set} on ${host.name}: ${found.files} ${found.files === 1 ? "file" : "files"}.`);
  if (found.pilot > 0) {
    ctx.out(`${found.pilot} ${found.pilot === 1 ? "file" : "files"} the Pilot wrote ${found.pilot === 1 ? "is" : "are"} not pulled: ${found.pilot === 1 ? "it goes" : "they go"} too (forge briefs pull brings them back first).`);
  }
  const yes = await ctx.prompt.confirm(`Remove ${set} from ${host.name}? Finished tickets that come from it keep their links, to files then absent.`);
  if (yes !== true) {
    ctx.out("Nothing removed.");
    return 1;
  }
  const r = await remoteExec(ctx, host, ["forge-host", "team", "briefs-remove", set]);
  if (r.code !== 0) throw new ForgeError(`${host.name}: ${r.stderr.trim() || `exit code ${r.code}`}`);
  // What the last push sent: a push of that name later starts afresh.
  rmSync(recordPath(host.name, set), { force: true });
  ctx.out(`Removed ${set} from ${host.name}.`);
  return 0;
}
