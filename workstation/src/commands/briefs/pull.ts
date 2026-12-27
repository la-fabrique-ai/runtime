// forge briefs pull: bring back what the host holds of the briefs that changed there since this machine saw them
// (what the Pilot wrote, what another machine pushed), never over a brief that changed on both sides: that one is left
// as it is here, and said with the way to see the host's version (T-41). Everything is decided before anything is
// written, so a refusal (a link in the folder) writes nothing.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isSetName } from "../../../../shared/src/ticket/brief-links.ts";
import { hashFile, listSet, unpackArchive, type SentFile } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { remoteExec, remoteExecFiles } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";
import { type BriefsOptions, briefOf, filesOf, readRecord, versionsOf, writeRecord } from "../../services/briefs/local.ts";
import { HostAnswered, request } from "../../services/host/answered.ts";
import { hostHasBriefsVerb } from "../../services/briefs/protocol.ts";
import { hostBriefs, standings, versionsText, type BriefStanding } from "../../services/briefs/state.ts";

// Up to this many files named under a conflict.
const SHOWN = 5;

/** What to say of a brief left alone: why, and how to see the host's version and settle it. */
export function conflictLines(set: string, s: BriefStanding): string[] {
  const out = [`${printable(s.name)}: changed here and on the host (${versionsText(s)}): left as it is here.`];
  for (const p of s.differing.slice(0, SHOWN)) out.push(`  see the host's version: forge briefs show ${printable(`${set}/${p}`)}`);
  if (s.differing.length > SHOWN) out.push(`  … and ${s.differing.length - SHOWN} more files`);
  out.push(`  keep yours: forge briefs push --brief ${printable(s.name)} --force; take the host's: move your files, then pull again`);
  return out;
}

export async function pull(ctx: Context, dir: string, set: string, opts: BriefsOptions): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  const work = mkdtempSync(join(tmpdir(), "forge-briefs-"));
  try {
    if (!isSetName(set)) throw new ForgeError(`${JSON.stringify(set)} is not a brief set name (lower-case words and dashes, such as checkout-v2)`);
    const record = readRecord(dir, host.name, set);
    const known = record?.set === set ? record.files : {};
    // What the host holds of each brief, read before its files: a version recorded is never newer than what was written.
    const theirs = await hostBriefs(ctx, host, set);
    const here = await filesOf(ctx, dir);
    const stands = new Map(standings(dir, here, record, theirs).map((s) => [s.name, s]));
    // The briefs to ask for: those the host changed since this machine saw them, and that are not changed here too.
    const wanted = theirs === null ? [] : [...stands.values()].filter((s) => s.state === "changed-on-host" || (s.state === "absent-here" && s.host !== s.seen) || s.refreshed !== undefined).map((s) => s.name);
    const archive = join(work, "sent.tar");
    const r = await remoteExecFiles(ctx, host, ["forge-host", "team", "briefs-send", set, ...(wanted.length > 0 ? [JSON.stringify(wanted)] : [])], { stdoutFile: archive });
    if (r.code !== 0) throw new ForgeError(`${host.name}: ${r.stderr.trim() || `exit code ${r.code}`}`);
    // Every entry checked as the host checks a deposit, into a scratch store (the archive's reader is the host's: briefs-archive.ts).
    const store = join(work, "store");
    mkdirSync(store);
    unpackArchive(archive, join(store, set));
    const incoming = listSet(store, set);
    const names = [...new Set(incoming.map((f) => briefOf(f.path)))].sort();
    // Which briefs are written. With versions: those whose state says the host changed and this folder did not. A host
    // before versions only sends what the Pilot wrote: a brief with a file changed here is then left, as the file was.
    const writes = new Set<string>();
    const conflicts: BriefStanding[] = [];
    const left: string[] = [];
    for (const n of names) {
      const s = stands.get(n);
      if (theirs !== null) {
        if (s !== undefined && wanted.includes(n) && s.refreshed === undefined) writes.add(n);
        else if (s?.state === "changed-both") conflicts.push(s);
        else if (s !== undefined && s.state === "changed-here") left.push(n);
      } else {
        const files = incoming.filter((f) => briefOf(f.path) === n);
        const mine = files.filter((f) => existsSync(join(dir, f.path)) && hashFile(join(dir, f.path)) !== f.hash && hashFile(join(dir, f.path)) !== known[f.path]);
        if (mine.length === 0) writes.add(n);
        else conflicts.push({ name: n, state: "changed-both", seen: null, host: null, differing: mine.map((f) => f.path) });
      }
    }
    // A brief changed on both sides that the host did not send (nothing of it written by the Pilot) is still said.
    for (const s of stands.values()) if (s.state === "changed-both" && !conflicts.some((c) => c.name === s.name)) conflicts.push(s);
    // Of a brief changed here only, the files left untouched here come back; the edited ones stay, and so does the version seen.
    const refreshed = new Set([...stands.values()].flatMap((s) => s.refreshed ?? []));
    const toWrite = incoming.filter((f) => writes.has(briefOf(f.path)) || (refreshed.has(f.path) && theirs?.[briefOf(f.path)]?.files[f.path] === f.hash));
    // What the host holds of a written brief, as it was read: the archive must be exactly that to record its version.
    const exact = (n: string): boolean => {
      const t = theirs?.[n];
      const got = incoming.filter((f) => briefOf(f.path) === n);
      return t !== undefined && got.length === Object.keys(t.files).length && got.every((f) => t.files[f.path] === f.hash);
    };
    let wholly = [...writes].filter((n) => exact(n));
    // Files the host removed from a brief that this folder did not change: said first, and only taken away after a yes
    // (your copy may be the only one). Without one, they stay, and the brief is not recorded as seen: it still reads as changed.
    const toRemove = wholly.flatMap((n) => here.filter((p) => briefOf(p) === n && theirs![n]!.files[p] === undefined));
    let removed: string[] = [];
    if (toRemove.length > 0) {
      ctx.out(`The host no longer holds ${toRemove.length === 1 ? "this file" : "these files"} of a brief it changed:`);
      for (const p of toRemove.slice(0, SHOWN * 4)) ctx.out(`  ${printable(p)}`);
      if (toRemove.length > SHOWN * 4) ctx.out(`  … and ${toRemove.length - SHOWN * 4} more`);
      if (await ctx.prompt.confirm(`Remove ${toRemove.length === 1 ? "it" : "them"} here too?`) === true) removed = toRemove;
      else {
        ctx.out("Left in place.");
        wholly = wholly.filter((n) => !toRemove.some((p) => briefOf(p) === n));
      }
    }
    for (const f of toWrite) {
      // Never through a link of the human's folder, nor onto one.
      const parts = f.path.split("/");
      for (let i = 1; i <= parts.length; i++) {
        const rel = parts.slice(0, i).join("/");
        if (lstatSync(join(dir, rel), { throwIfNoEntry: false })?.isSymbolicLink() === true) {
          throw new ForgeError(`${printable(f.path)}: ${printable(rel)} is a link in your folder: pull never writes through it`);
        }
      }
    }
    for (const f of toWrite) {
      const local = join(dir, f.path);
      mkdirSync(dirname(local), { recursive: true });
      const tmp = `${local}.forge-pull`;
      writeFileSync(tmp, readFileSync(join(store, set, f.path)));
      renameSync(tmp, local);
      ctx.out(`  ${printable(f.path)}`);
    }
    for (const p of removed) {
      // Never through a link of the folder, as for a write.
      const parts = p.split("/");
      for (let i = 1; i <= parts.length; i++) {
        if (lstatSync(join(dir, parts.slice(0, i).join("/")), { throwIfNoEntry: false })?.isSymbolicLink() === true && i < parts.length) {
          throw new ForgeError(`${printable(p)}: ${printable(parts.slice(0, i).join("/"))} is a link in your folder: pull never removes through it`);
        }
      }
      unlinkSync(join(dir, p));
      ctx.out(`  ${printable(p)}  (removed on the host)`);
    }
    // The record: what was written, and the version seen of each brief this folder now holds exactly as the host does.
    const files: Record<string, string> = { ...known };
    const versions = versionsOf(record);
    const same = (n: string) => theirs !== null && stands.get(n)?.state === "up-to-date";
    for (const n of [...wholly, ...[...stands.keys()].filter(same)]) {
      for (const p of Object.keys(files)) if (briefOf(p) === n) delete files[p];
      for (const [p, h] of Object.entries(theirs![n]!.files)) files[p] = h;
      versions[n] = theirs![n]!.version;
    }
    for (const f of toWrite) if (!wholly.includes(briefOf(f.path))) files[f.path] = f.hash;
    writeRecord(dir, { set, host: host.name, files, versions });
    const sent: SentFile[] = toWrite.map((f) => ({ path: f.path, hash: f.hash }));
    // The acknowledgement: the verb `briefs.sent` when the host lists it (T-160), else `forge-host team briefs-sent` over SSH.
    // A request of the protocol holds 2 MiB: an acknowledgement of that size (thousands of files) takes the command.
    if (JSON.stringify(sent).length < 1_500_000 && await hostHasBriefsVerb(ctx, host, "briefs.sent")) {
      try {
        await request(ctx, host, "briefs.sent", { set, files: sent });
      } catch (e) {
        if (e instanceof HostAnswered) throw new ForgeError(`the files are written, but ${host.name} did not record it: ${printable(e.message)}; pull again`);
        throw e;
      }
    } else {
      const c = await remoteExec(ctx, host, ["forge-host", "team", "briefs-sent", set], JSON.stringify(sent));
      if (c.code !== 0) throw new ForgeError(`the files are written, but ${host.name} did not record it: ${c.stderr.trim()}; pull again`);
    }
    const count = toWrite.length;
    ctx.out(count === 0 && removed.length === 0 ? `${set}: nothing new to bring back.` : `${set}: ${count} ${count === 1 ? "file" : "files"} written${removed.length > 0 ? `, ${removed.length} removed` : ""}.`);
    for (const n of left) ctx.out(`${printable(n)}: changed here, not on the host: ${stands.get(n)?.refreshed === undefined ? "left as it is" : "the files you edited are left as they are, the others got their new column values"}.`);
    for (const s of conflicts) for (const l of conflictLines(set, s)) ctx.out(l);
    return conflicts.length > 0 ? 1 : 0;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
