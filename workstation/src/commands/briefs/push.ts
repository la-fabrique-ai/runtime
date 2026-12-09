// forge briefs push: deposit a folder as a brief set on the host, an archive on SSH's stdin.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { hashFile, writeArchive, type SetDiff } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { noticeProblem } from "../../../../shared/src/workstation-api/pilot-diagnostics.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { remoteExecFiles } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";
import { type BriefsOptions, writeRecord, filesOf, checkBounds } from "../../services/briefs/local.ts";

// Up to this many paths of each kind after a push.
const SHOWN = 20;

export async function push(ctx: Context, dir: string, set: string, opts: BriefsOptions): Promise<number> {
  let attempted = false;
  let work: string | undefined;
  try {
    const paths = await filesOf(ctx, dir);
    checkBounds(dir, paths);
    const host = await selectHost(ctx, opts.host);
    work = mkdtempSync(join(tmpdir(), "forge-briefs-"));
    const archive = join(work, "set.tar");
    writeArchive(archive, dir, paths);
    const hashes = Object.fromEntries(paths.map((p) => [p, hashFile(join(dir, p))]));
    ctx.out(`Sending ${paths.length} file${paths.length === 1 ? "" : "s"} to ${host.name} as ${set}…`);
    attempted = true;
    const r = await remoteExecFiles(ctx, host, ["forge-host", "team", "briefs-receive", set], { inputFile: archive });
    if (r.code !== 0) throw new ForgeError(`${host.name} refused the set: ${r.stderr.trim() || `exit code ${r.code}`}`);
    const d = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "null") as SetDiff & {
      tickets?: { ticket: string; outcome: string }[]; pilot?: string; pilotDelivery?: string;
    };
    ctx.out(`${set}: ${d.added.length} added, ${d.changed.length} changed, ${d.removed.length} removed`);
    for (const kind of ["added", "changed", "removed"] as const) {
      for (const p of d[kind].slice(0, SHOWN)) ctx.out(`  ${kind}: ${printable(p)}`);
      if (d[kind].length > SHOWN) ctx.out(`  … and ${d[kind].length - SHOWN} more ${kind}`);
    }
    // Les tickets que le changement touche, et si le Pilote l'a su.
    if (d.tickets !== undefined && d.tickets.length > 0) {
      ctx.out(`${d.tickets.length} tickets touched: ${d.tickets.map((t) => `${t.ticket} (${t.outcome})`).join(", ")}.`);
      if (d.pilot !== "nothing") {
        const problem = noticeProblem(d);
        if (problem) ctx.err(`pilot_notice_unconfirmed: ${problem} If needed, tell the Pilot about the changed briefs in its terminal.`);
        else ctx.out("The Pilot was told.");
      }
    }
    try { writeRecord(dir, { set, host: host.name, files: hashes }); } catch (error) {
      throw new ForgeError(`brief_receipt_failed: ${host.name} accepted ${set}, but its local receipt could not be saved (${(error as Error).message})`);
    }
    return 0;
  } catch (error) {
    if (!attempted) throw new ForgeError(`brief_push_refused: ${(error as Error).message}`);
    throw error;
  } finally {
    if (work) rmSync(work, { recursive: true, force: true });
  }
}
