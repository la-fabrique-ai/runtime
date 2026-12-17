// forge briefs pull: bring back what the Pilot wrote, never over a file the human changed.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isSetName } from "../../../../shared/src/ticket/brief-links.ts";
import { hashFile, listSet, unpackArchive, type SentFile } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { remoteExec, remoteExecFiles } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";
import { type BriefsOptions, briefOf, filesOf, readRecord, versionsOf, writeRecord } from "../../services/briefs/local.ts";

export async function pull(ctx: Context, dir: string, set: string, opts: BriefsOptions): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  const work = mkdtempSync(join(tmpdir(), "forge-briefs-"));
  try {
    const archive = join(work, "sent.tar");
    const r = await remoteExecFiles(ctx, host, ["forge-host", "team", "briefs-send", set], { stdoutFile: archive });
    if (r.code !== 0) throw new ForgeError(`${host.name}: ${r.stderr.trim() || `exit code ${r.code}`}`);
    // Every entry checked as the host checks a deposit, into a scratch store (the
    // archive's reader is the host's: briefs-archive.ts).
    const store = join(work, "store");
    mkdirSync(store);
    if (!isSetName(set)) throw new ForgeError(`${JSON.stringify(set)} is not a brief set name (lower-case words and dashes, such as checkout-v2)`);
    unpackArchive(archive, join(store, set));
    const incoming = listSet(store, set);
    const record = readRecord(dir, host.name, set);
    const known = record?.set === set ? record.files : {};
    // Everything decided before anything is written: one refusal writes nothing.
    for (const f of incoming) {
      // Never through a link of the human's folder, nor onto one.
      const parts = f.path.split("/");
      for (let i = 1; i <= parts.length; i++) {
        const rel = parts.slice(0, i).join("/");
        if (lstatSync(join(dir, rel), { throwIfNoEntry: false })?.isSymbolicLink() === true) {
          throw new ForgeError(`${printable(f.path)}: ${printable(rel)} is a link in your folder: pull never writes through it`);
        }
      }
      const local = join(dir, f.path);
      if (!existsSync(local)) continue;
      const now = hashFile(local);
      if (now !== f.hash && now !== known[f.path]) {
        throw new ForgeError(`${printable(f.path)} changed here since your last push: keep or move it, then pull again`);
      }
    }
    for (const f of incoming) {
      const local = join(dir, f.path);
      mkdirSync(dirname(local), { recursive: true });
      const tmp = `${local}.forge-pull`;
      writeFileSync(tmp, readFileSync(join(store, set, f.path)));
      renameSync(tmp, local);
      ctx.out(`  ${printable(f.path)}`);
    }
    const sent: SentFile[] = incoming.map((f) => ({ path: f.path, hash: f.hash }));
    const files = { ...known, ...Object.fromEntries(sent.map((f) => [f.path, f.hash])) };
    const versions = versionsOf(record);
    // The version seen of a brief is the host's only when this folder holds exactly what the host holds of it:
    // pull brings back what the Pilot wrote, never the rest, so a brief the host changed in other files stays unseen.
    try {
      const v = await remoteExec(ctx, host, ["forge-host", "team", "briefs-versions", set]);
      if (v.code === 0) {
        const theirs = (JSON.parse(v.stdout.trim().split("\n").at(-1) ?? "{}") as { entries?: Record<string, { version: number; files: Record<string, string> }> }).entries ?? {};
        const here = await filesOf(ctx, dir);
        for (const [name, e] of Object.entries(theirs)) {
          const mine = here.filter((p) => briefOf(p) === name);
          const same = mine.length === Object.keys(e.files).length && mine.every((p) => e.files[p] === hashFile(join(dir, p)));
          if (same) {
            versions[name] = e.version;
            for (const p of mine) files[p] = e.files[p]!;
          }
        }
      }
    } catch { /* a host before versions: nothing seen is recorded, and its push is refused until it is updated */ }
    writeRecord(dir, { set, host: host.name, files, versions });
    const c = await remoteExec(ctx, host, ["forge-host", "team", "briefs-sent", set], JSON.stringify(sent));
    if (c.code !== 0) throw new ForgeError(`the files are written, but ${host.name} did not record it: ${c.stderr.trim()}; pull again`);
    ctx.out(incoming.length === 0 ? `${set}: nothing written by the Pilot since your last pull.`
      : `${set}: ${incoming.length} ${incoming.length === 1 ? "file" : "files"} written.`);
    return 0;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
