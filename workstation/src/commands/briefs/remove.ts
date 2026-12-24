// forge briefs remove <set> (#329), or <set>/<brief> (T-41): a brief set removed from the host, after a yes. The host refuses the set the
// Studio keeps in step, and a set that tickets under way come from (their missions hold a copy of its files);
// finished tickets keep their links, to files then absent. What the Pilot wrote and was not pulled goes too: said
// before the question.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isBriefPath, isSetName } from "../../../../shared/src/ticket/brief-links.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { remoteExec } from "../../services/host/remote.ts";
import { selectHost, type LaptopHost } from "../../services/host/state.ts";
import { HostAnswered, request } from "../../services/host/answered.ts";
import { hostHasBriefsVerb } from "../../services/briefs/protocol.ts";
import { recordPath, type BriefsOptions } from "../../services/briefs/local.ts";
import { readSets } from "./list.ts";
import { readTickets, Unreachable } from "../../services/host/reading.ts";
import { ticketsOfEntry } from "../../../../shared/src/ticket/brief-entries.ts";
import { hostBriefs } from "../../services/briefs/state.ts";
import { citingTickets } from "./entries.ts";

// The hashes of the files this machine last sent or pulled in a set; none when it never did.
function recordedFiles(host: string, set: string): Record<string, string> {
  const file = recordPath(host, set);
  if (!existsSync(file)) return {};
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as { files?: Record<string, string> };
    return typeof v.files === "object" && v.files !== null ? v.files : {};
  } catch {
    return {};
  }
}

// The removal, once the human said yes: the verb `briefs.remove` when the host lists it (T-160), else `forge-host team briefs-remove`
// over SSH. The host's refusals (the Studio's set, tickets under way) are its own, the same on both paths.
async function removeOnHost(ctx: Context, host: LaptopHost, set: string, brief?: string): Promise<void> {
  if (await hostHasBriefsVerb(ctx, host, "briefs.remove")) {
    try {
      await request(ctx, host, "briefs.remove", { set, ...(brief === undefined ? {} : { brief }) });
    } catch (e) {
      if (e instanceof HostAnswered) throw new ForgeError(`${host.name}: ${printable(e.message)}`);
      throw e;
    }
    return;
  }
  const r = await remoteExec(ctx, host, ["forge-host", "team", "briefs-remove", brief === undefined ? set : `${set}/${brief}`]);
  if (r.code !== 0) throw new ForgeError(`${host.name}: ${r.stderr.trim() || `exit code ${r.code}`}`);
}

// `forge briefs remove <set>/<brief>` (T-41): one brief of the set, the only way a brief leaves the host (a push never
// removes one). Said before the question: its files, and the tickets that come from it (under way, the host refuses).
async function removeBrief(ctx: Context, set: string, brief: string, opts: BriefsOptions): Promise<number> {
  if (!isSetName(set) || !isBriefPath(brief) || brief.includes("/")) {
    throw new ForgeError(`${printable(`${set}/${brief}`)} is not a brief of a set (a file or a folder at the root of a set): forge briefs remove <set>/<brief>`);
  }
  const host = await selectHost(ctx, opts.host);
  const there = (await hostBriefs(ctx, host, set))?.[brief];
  if (there === undefined) throw new ForgeError(`no brief ${printable(brief)} in ${set} on ${host.name}: forge briefs lists them`);
  const n = Object.keys(there.files).length;
  ctx.out(`${set}/${printable(brief)} on ${host.name}: version ${there.version}, ${n} ${n === 1 ? "file" : "files"}.`);
  // What the host holds of it that this machine has not pulled (or pushed): a file the record does not know at that
  // content. It goes with the brief, so it is named before the question.
  const known = recordedFiles(host.name, set);
  const unpulled = Object.entries(there.files).filter(([p, h]) => known[p] !== h).map(([p]) => p).sort();
  if (unpulled.length > 0) {
    ctx.out(`${unpulled.length} ${unpulled.length === 1 ? "file" : "files"} here ${unpulled.length === 1 ? "is" : "are"} not as this machine last sent or pulled ${unpulled.length === 1 ? "it" : "them"} (what the Pilot wrote, or another machine): ${unpulled.slice(0, 20).map((f) => printable(f)).join(", ")}${unpulled.length > 20 ? `, … and ${unpulled.length - 20} more` : ""}; ${unpulled.length === 1 ? "it goes" : "they go"} with the brief (forge briefs pull brings ${unpulled.length === 1 ? "it" : "them"} back first).`);
  }
  let cited: ReturnType<typeof citingTickets> = null;
  try {
    cited = citingTickets((await readTickets(ctx, host, [])).reply.tickets);
  } catch (e) {
    if (!(e instanceof Unreachable)) throw e;
  }
  const mine = cited === null ? [] : ticketsOfEntry(set, brief, cited);
  if (mine.length > 0) ctx.out(`Tickets that come from it: ${mine.map((t) => `${printable(t.id)} (${printable(t.status)})`).join(", ")}.`);
  const yes = await ctx.prompt.confirm(`Remove ${set}/${brief} from ${host.name}? Your own copy stays where it is; finished tickets that come from it keep their links, to files then absent.`);
  if (yes !== true) {
    ctx.out("Nothing removed.");
    return 1;
  }
  await removeOnHost(ctx, host, set, brief);
  ctx.out(`Removed ${set}/${printable(brief)} from ${host.name}.`);
  return 0;
}

export async function remove(ctx: Context, set: string, opts: BriefsOptions): Promise<number> {
  const cut = set.indexOf("/");
  if (cut !== -1) return removeBrief(ctx, set.slice(0, cut), set.slice(cut + 1), opts);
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
  await removeOnHost(ctx, host, set);
  // What the last push sent: a push of that name later starts afresh.
  rmSync(recordPath(host.name, set), { force: true });
  ctx.out(`Removed ${set} from ${host.name}.`);
  return 0;
}
