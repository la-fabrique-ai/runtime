// forge briefs: the brief sets on the host.
import type { Context } from "../../../../shared/src/system/context.ts";
import { request } from "../../services/host/answered.ts";
import { selectHost, type LaptopHost } from "../../services/host/state.ts";
import { existsSync, lstatSync } from "node:fs";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { MIB, filesOf, readRecord, type BriefsOptions } from "../../services/briefs/local.ts";
import { STATE_TEXT, hostBriefs, standings, versionsText } from "../../services/briefs/state.ts";

export type BriefSet = { set: string; files: number; bytes: number; modified: string; pilot: number };

// The brief sets on the host (forge briefs, and the loop of forge).
export async function readSets(ctx: Context, host: LaptopHost): Promise<BriefSet[]> {
  const data = await request(ctx, host, "briefs.list", {});
  return (data?.sets ?? []) as BriefSet[];
}

export async function listCommand(ctx: Context, opts: BriefsOptions): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  const sets = await readSets(ctx, host);
  if (sets.length === 0) ctx.out(`No brief set on ${host.name}: forge briefs push <folder>`);
  for (const s of sets) {
    const size = s.bytes >= MIB ? `${(s.bytes / MIB).toFixed(1)} MiB` : `${Math.ceil(s.bytes / 1024)} KiB`;
    ctx.out(`${s.set}  ${s.files} ${s.files === 1 ? "file" : "files"}  ${size}  ${s.modified.slice(0, 10)}${s.pilot > 0 ? `  (${s.pilot} written by the Pilot, not pulled)` : ""}`);
  }
  // The briefs of the folder forge project set for this host (T-41): where each stands against the host.
  const folder = host.briefs;
  if (folder !== undefined && existsSync(folder.folder) && lstatSync(folder.folder).isDirectory()) {
    const theirs = await hostBriefs(ctx, host, folder.set);
    const stands = standings(folder.folder, await filesOf(ctx, folder.folder), readRecord(folder.folder, host.name, folder.set), theirs);
    if (stands.length > 0) ctx.out(`${folder.set} (${printable(folder.folder)}):`);
    for (const s of stands) ctx.out(`  ${printable(s.name)}  ${STATE_TEXT[s.state]}  (${versionsText(s)})${s.refreshed === undefined ? "" : `, ${s.refreshed.length} other ${s.refreshed.length === 1 ? "file has" : "files have"} newer column values on the host: forge briefs pull`}`);
    if (theirs === null) ctx.out(`${host.name} does not give the version of its briefs: update it (forge update)`);
  }
  return 0;
}
