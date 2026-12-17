// forge briefs push: send the briefs that changed here (or the one named) to the host, an archive on SSH's stdin.
// A brief is an entry of the set (a file, or a folder with its annexes): the push replaces its content exactly and
// never removes a brief that is missing here. The host refuses a brief it holds in a version this machine has not
// seen (T-41); the refusal is decided there, from the versions sent.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { hashFile, writeArchive, type SetDiff } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { noticeProblem } from "../../../../shared/src/workstation-api/pilot-diagnostics.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { remoteExecFiles } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";
import { isBriefPath } from "../../../../shared/src/ticket/brief-links.ts";
import { type BriefsOptions, type Record_, briefOf, changedBriefs, checkBounds, filesOf, readRecord, seenVersion, versionsOf, writeRecord } from "../../services/briefs/local.ts";

// Up to this many paths of each kind after a push.
const SHOWN = 20;

export async function push(ctx: Context, dir: string, set: string, opts: BriefsOptions): Promise<number> {
  let attempted = false;
  let work: string | undefined;
  try {
    const all = await filesOf(ctx, dir);
    const host = await selectHost(ctx, opts.host);
    const record = readRecord(dir, host.name, set);
    const names = [...new Set(all.map(briefOf))].sort();
    let pushed: string[];
    if (opts.brief !== undefined) {
      if (!isBriefPath(opts.brief) || opts.brief.includes("/") || !names.includes(opts.brief)) {
        throw new ForgeError(`${printable(opts.brief)} is not a brief of ${printable(dir)} (a file or a folder at its root): forge briefs push --brief <brief>`);
      }
      pushed = [opts.brief];
    } else {
      pushed = changedBriefs(dir, all, record);
    }
    if (pushed.length === 0) {
      ctx.out(`Nothing to push: no brief changed here since the last push or pull.`);
      return 0;
    }
    const paths = all.filter((p) => pushed.includes(briefOf(p)));
    checkBounds(dir, paths);
    work = mkdtempSync(join(tmpdir(), "forge-briefs-"));
    const archive = join(work, "set.tar");
    writeArchive(archive, dir, paths);
    const hashes = Object.fromEntries(paths.map((p) => [p, hashFile(join(dir, p))]));
    // The version this machine has seen of each brief it sends: the host decides from it.
    const seen = Object.fromEntries(pushed.map((n) => [n, seenVersion(record, n)]));
    ctx.out(`Sending ${pushed.length} brief${pushed.length === 1 ? "" : "s"} (${paths.length} file${paths.length === 1 ? "" : "s"}) to ${host.name} as ${set}: ${pushed.map(printable).join(", ")}…`);
    attempted = true;
    const r = await remoteExecFiles(ctx, host, ["forge-host", "team", "briefs-push", set, JSON.stringify(seen)], { inputFile: archive });
    if (r.code !== 0) throw new ForgeError(`${host.name} refused the push: ${r.stderr.trim() || `exit code ${r.code}`}`);
    const d = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "null") as SetDiff & {
      entries?: Record<string, { version: number; outcome: string }>; tickets?: { ticket: string; outcome: string }[]; pilot?: string; pilotDelivery?: string;
    };
    for (const n of pushed) if (d.entries?.[n]?.outcome === "same") ctx.out(`${printable(n)}: already as on the host (version ${d.entries[n]!.version}).`);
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
    try { writeRecord(dir, afterPush(record, set, host.name, pushed, hashes, d.entries ?? {})); } catch (error) {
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

// The record after a push: the files and versions of the briefs sent replace the old ones, the others stay. A record
// from before versions gives its briefs version 0 first, so that adding a number does not make them unseen.
export function afterPush(record: Record_ | null, set: string, host: string, pushed: string[], hashes: Record<string, string>,
  entries: Record<string, { version: number }>): Record_ {
  const versions = versionsOf(record);
  const files = Object.fromEntries(Object.entries(record?.files ?? {}).filter(([p]) => !pushed.includes(briefOf(p))));
  for (const n of pushed) if (entries[n] !== undefined) versions[n] = entries[n]!.version;
  return { set, host, files: { ...files, ...hashes }, versions };
}
