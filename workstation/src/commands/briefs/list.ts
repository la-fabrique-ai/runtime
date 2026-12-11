// forge briefs: the brief sets on the host.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { remoteExec } from "../../services/host/remote.ts";
import { selectHost, type LaptopHost } from "../../services/host/state.ts";
import { MIB, type BriefsOptions } from "../../services/briefs/local.ts";

export type BriefSet = { set: string; files: number; bytes: number; modified: string; pilot: number };

// The brief sets on the host (forge briefs, and the loop of forge).
export async function readSets(ctx: Context, host: LaptopHost): Promise<BriefSet[]> {
  const r = await remoteExec(ctx, host, ["forge-host", "team", "briefs-list"]);
  if (r.code !== 0) throw new ForgeError(`${host.name}: ${r.stderr.trim() || `exit code ${r.code}`}`);
  return JSON.parse(r.stdout.trim() || "[]") as BriefSet[];
}

export async function listCommand(ctx: Context, opts: BriefsOptions): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  const sets = await readSets(ctx, host);
  if (sets.length === 0) ctx.out(`No brief set on ${host.name}: forge briefs push <folder>`);
  for (const s of sets) {
    const size = s.bytes >= MIB ? `${(s.bytes / MIB).toFixed(1)} MiB` : `${Math.ceil(s.bytes / 1024)} KiB`;
    ctx.out(`${s.set}  ${s.files} ${s.files === 1 ? "file" : "files"}  ${size}  ${s.modified.slice(0, 10)}${s.pilot > 0 ? `  (${s.pilot} written by the Pilot, not pulled)` : ""}`);
  }
  return 0;
}
