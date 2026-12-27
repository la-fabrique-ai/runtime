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
import { readCapabilities, requireCapability } from "../../services/host/capability.ts";
import { isBriefPath } from "../../../../shared/src/ticket/brief-links.ts";
import { readTickets, Unreachable } from "../../services/host/reading.ts";
import { citingTickets } from "./entries.ts";
import { ticketsOfEntry } from "../../../../shared/src/ticket/brief-entries.ts";
import { hostBriefs, standings, versionsText } from "../../services/briefs/state.ts";
import { type BriefsOptions, type Record_, briefOf, changedBriefs, checkBounds, filesOf, readRecord, seenVersion, versionsOf, writeRecord } from "../../services/briefs/local.ts";

// Up to this many paths of each kind after a push.
const SHOWN = 20;

// The host's refusal of a brief that holds a file the Pilot wrote and nobody pulled (receive.ts).
const PILOT_REFUSAL = /was written by the Pilot and never pulled/;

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
    const seen: Record<string, number | null> = Object.fromEntries(pushed.map((n) => [n, seenVersion(record, n)]));
    // --force: the briefs the host holds in a version this machine did not see, said, with their tickets, before a
    // yes. Those briefs are then sent as seen at the version the host holds now: if it changes again meanwhile, the
    // host refuses again.
    let forced = false;
    if (opts.force) {
      const theirs = await hostBriefs(ctx, host, set);
      if (theirs === null) throw new ForgeError(`${host.name} does not give the version of its briefs: update it (forge update), then push again`);
      const over = standings(dir, all, record, theirs).filter((s) => pushed.includes(s.name) && s.host !== null && s.host !== s.seen && s.differing.length > 0);
      if (over.length > 0) {
        ctx.out(`These briefs hold something on ${host.name} that you have not seen; --force replaces it with yours:`);
        const cited = await ticketsCiting(ctx, host);
        for (const s of over) {
          const tickets = cited === null ? null : ticketsOfEntry(set, s.name, cited);
          ctx.out(`  ${printable(s.name)}  ${versionsText(s)}${tickets === null ? "  (tickets unknown)" : tickets.length > 0 ? `  tickets: ${tickets.map((t) => `${printable(t.id)} (${printable(t.status)})`).join(", ")}` : "  no ticket"}`);
        }
        ctx.out("A ticket under way that comes from one of them stops, and what the other machine or the Pilot wrote there is lost.");
        const yes = await ctx.prompt.confirm(`Replace ${over.length === 1 ? "this brief" : `these ${over.length} briefs`} on ${host.name}?`);
        if (yes !== true) {
          ctx.out("Nothing pushed.");
          return 1;
        }
        for (const s of over) seen[s.name] = s.host;
        forced = true;
      }
    }
    ctx.out(`Sending ${pushed.length} brief${pushed.length === 1 ? "" : "s"} (${paths.length} file${paths.length === 1 ? "" : "s"}) to ${host.name} as ${set}: ${pushed.map(printable).join(", ")}…`);
    attempted = true;
    // Les options de l'envoi (T-133) : un paramètre de la commande, jamais une ligne d'un brief ; un hôte qui ne les garde pas
    // refuse l'envoi plutôt que de les perdre en silence.
    const chosen = [...(opts.approveSpec ? ["approve-spec"] : []), ...(opts.approvePlan ? ["approve-plan"] : []), ...(opts.launch ? ["launch"] : [])];
    if (chosen.length > 0 || opts.chain) requireCapability(await readCapabilities(ctx, host), "briefs.options", "options on the briefs you send");
    // `--chain` (T-136) : une clé de plus de la même donnée ; un hôte qui ne la connaît pas refuse l'envoi plutôt que de la perdre.
    if (opts.chain) requireCapability(await readCapabilities(ctx, host), "briefs.chain", "the chain option on the briefs you send");
    const optionsArg = chosen.length === 0 && !opts.chain ? [] : [`options=${JSON.stringify({ by: "human", options: chosen, ...(opts.chain && { chain: true }) })}`];
    const send = () => remoteExecFiles(ctx, host, ["forge-host", "team", "briefs-push", set, JSON.stringify(seen), ...(forced ? ["force"] : []), ...optionsArg], { inputFile: archive });
    let r = await send();
    // The way out of a deadlock: the host holds a file the Pilot wrote and nobody pulled, in a brief at the version this
    // machine saw (so the versions above gave nothing to replace) and changed here, where a pull leaves it as it is.
    // --force then says it, asks, and sends again with force; without --force, the refusal names that command.
    const pilotRefusal = r.code !== 0 && PILOT_REFUSAL.test(r.stderr);
    if (pilotRefusal && !forced && opts.force) {
      ctx.out(`${host.name} holds something the Pilot wrote in these briefs that was never pulled: ${r.stderr.trim()}`);
      ctx.out("--force replaces it with yours: what the Pilot wrote there is lost.");
      const yes = await ctx.prompt.confirm(`Replace it on ${host.name}?`);
      if (yes !== true) {
        ctx.out("Nothing pushed.");
        return 1;
      }
      forced = true;
      r = await send();
    }
    if (r.code !== 0) {
      // A refusal of the deposit (nothing written) is said as one; a failure of the connection is not.
      const hint = pilotRefusal && !forced ? ` (a pull leaves a brief changed here as it is: to replace what the Pilot wrote, forge briefs push --brief <brief> --force)` : "";
      const why = `${host.name} refused the push: ${r.stderr.trim() || `exit code ${r.code}`}${hint}`;
      throw new ForgeError(/the deposit is refused/.test(r.stderr) ? `brief_push_refused: ${why}` : why);
    }
    const d = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "null") as SetDiff & {
      entries?: Record<string, { version: number; outcome: string }>; tickets?: { ticket: string; outcome: string }[]; pilot?: string; pilotDelivery?: string; recreated?: string[]; unseen?: string[];
    };
    for (const n of pushed) if (d.entries?.[n]?.outcome === "same") ctx.out(`${printable(n)}: already as on the host (version ${d.entries[n]!.version}).`);
    for (const n of d.recreated ?? []) ctx.out(`${printable(n)}: recreated, it had been removed on the host.`);
    // Des colonnes d'une base du Studio que ce poste n'a pas : dites à chaque envoi, et aucune option ne les couvre.
    for (const n of d.unseen ?? []) {
      ctx.err(`${printable(n)}: the host has column values that yours does not have: forge briefs pull shows them, once the sync has put them back.${chosen.length > 0 || opts.chain ? " No option is kept for this brief: read them, then set the options on its tickets." : ""}`);
    }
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

// The tickets as they cite briefs, for what --force says; null when the host cannot tell.
async function ticketsCiting(ctx: Context, host: Parameters<typeof readTickets>[1]) {
  try {
    return citingTickets((await readTickets(ctx, host, [])).reply.tickets);
  } catch (e) {
    if (e instanceof Unreachable) return null;
    throw e;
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
