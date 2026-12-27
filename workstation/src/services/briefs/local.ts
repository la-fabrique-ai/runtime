// The human's briefs folder, on their machine (briefs spec, §6.2): its set name, what a push sent
// (a record in forge's data, never in the folder), the files a push takes and their bounds. Read by
// forge briefs push, pull, show and the listing (commands/briefs/).
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isBriefPath, isSetName } from "../../../../shared/src/ticket/brief-links.ts";
import { BRIEF_BOUNDS, hashFile } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { laptopDataDir } from "../install/paths.ts";

export const USAGE = `Usage: forge briefs [--host <name>]
       forge briefs push [<folder>] [--name <set>] [--brief <brief>] [--force] [--host <name>]
       forge briefs pull [<folder>] [--name <set>] [--host <name>]
       forge briefs show <set>[/<path>] [--json] [--host <name>]
       forge briefs entries <set> [--host <name>]
       forge briefs remove <set>[/<brief>] [--host <name>]   (asks first)
       forge briefs set-columns <set>/<path> ['<json>'] [--expect <revision>] [--host <name>]`;

// What a push sent, per host and set, in forge's data on this machine: never in
// the human's folder, where a `git add .` would commit it. A record an earlier
// forge left at the folder's root (RECORD) is read once, then removed; it is
// never sent.
export const RECORD = ".forge-briefs.json";

export const recordPath = (host: string, set: string) => join(laptopDataDir(), "briefs", host, `${set}.json`);

// `files` : the hash of every file of the briefs this machine last sent or pulled. `versions`: the version the
// host gave each brief then (T-41); absent from a record an older forge wrote.
export type Record_ = { set: string; host: string; files: Record<string, string>; versions?: Record<string, number> };

/** The brief a path of the set belongs to: its first segment (the file itself at the root). */
export const briefOf = (path: string): string => path.split("/")[0]!;

/** The version this machine has seen of a brief, as the host's push wants it: a number, or null (never seen).
 * A record from before versions holds files but no number: what it holds is version 0, the host's number for a brief it
 * never numbered. */
export function seenVersion(record: Record_ | null, brief: string): number | null {
  if (record === null) return null;
  if (record.versions !== undefined && Object.hasOwn(record.versions, brief)) return record.versions[brief]!;
  return record.versions === undefined && Object.keys(record.files).some((p) => briefOf(p) === brief) ? 0 : null;
}

/** The versions of a record, a record from before versions giving each brief it holds version 0 (see seenVersion). */
export function versionsOf(record: Record_ | null): Record<string, number> {
  if (record === null) return Object.create(null) as Record<string, number>;
  return Object.assign(Object.create(null) as Record<string, number>, record.versions ?? Object.fromEntries([...new Set(Object.keys(record.files).map(briefOf))].map((n) => [n, 0])));
}

/** The briefs of a folder that changed here since the record: a file added, changed or removed in them. A brief
 * with no file left here is not one: a push never removes a brief. */
export function changedBriefs(dir: string, paths: string[], record: Record_ | null): string[] {
  const local = new Map(paths.map((p) => [p, hashFile(join(dir, p))]));
  const names = [...new Set(paths.map(briefOf))].sort();
  return names.filter((n) => {
    const mine = paths.filter((p) => briefOf(p) === n);
    if (mine.some((p) => local.get(p) !== record?.files[p])) return true;
    return Object.keys(record?.files ?? {}).some((p) => briefOf(p) === n && !local.has(p));
  });
}

export const MIB = 1024 * 1024;

// `approveSpec`, `approvePlan`, `launch` (T-133) : les options des tickets qui viennent des briefs envoyés, un paramètre de l'envoi.
export type BriefsOptions = {
  host?: string; name?: string; json?: boolean; brief?: string; force?: boolean; approveSpec?: boolean; approvePlan?: boolean; launch?: boolean; chain?: boolean;
  // set-columns : la révision des valeurs qu'on a lue.
  expect?: string;
};

export function setName(dir: string, wanted: string | undefined): string {
  const name = wanted ?? basename(dir).toLowerCase();
  if (!isSetName(name)) {
    throw new ForgeError(wanted === undefined
      ? `${printable(basename(dir))} is not a brief set name (lower-case words and dashes): give it a name: forge briefs push <folder> --name <set>`
      : `${printable(wanted)} is not a brief set name (lower-case words and dashes, such as checkout-v2)`);
  }
  return name;
}

export function readRecord(dir: string, host: string, set: string): Record_ | null {
  const own = recordPath(host, set);
  const old = join(dir, RECORD);
  const file = existsSync(own) ? own : existsSync(old) ? old : null;
  if (file === null) return null;
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as Record_;
    if (typeof v.files === "object" && v.files !== null) return file === own || v.set === set ? v : null;
  } catch {}
  throw new ForgeError(`${file} is damaged: remove it and push again`);
}

export function writeRecord(dir: string, r: Record_): void {
  const file = recordPath(r.host, r.set);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(r, null, 2)}\n`);
  rmSync(join(dir, RECORD), { force: true });
}

// The files to send: in a git work tree, what git lists (tracked and untracked,
// never ignored, never .git); otherwise every regular file but .git.
export async function filesOf(ctx: Context, dir: string): Promise<string[]> {
  const inTree = await ctx.exec(["git", "-C", dir, "rev-parse", "--is-inside-work-tree"]);
  let paths: string[];
  if (inTree.code === 0 && inTree.stdout.trim() === "true") {
    const r = await ctx.exec(["git", "-C", dir, "ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
    if (r.code !== 0) throw new ForgeError(`git ls-files failed in ${dir}: ${r.stderr.trim()}`);
    // A tracked file deleted from the work tree is not sent.
    paths = [...new Set(r.stdout.split("\0").filter((p) => p !== "" && lstatSync(join(dir, p), { throwIfNoEntry: false }) !== undefined))];
  } else {
    paths = [];
    const walk = (d: string, rel: string) => {
      for (const n of readdirSync(d)) {
        if (n === ".git") continue;
        const p = rel === "" ? n : `${rel}/${n}`;
        if (lstatSync(join(d, n)).isDirectory()) walk(join(d, n), p);
        else paths.push(p);
      }
    };
    walk(dir, "");
  }
  return paths.filter((p) => p !== RECORD).sort();
}

// The host's bounds, checked here first, so a refusal names the local file.
export function checkBounds(dir: string, paths: string[]): void {
  if (paths.length > BRIEF_BOUNDS.files) throw new ForgeError(`the folder has more than ${BRIEF_BOUNDS.files} files to send`);
  let total = 0;
  for (const p of paths) {
    if (!isBriefPath(p)) throw new ForgeError(`${printable(p)} is not a path a brief set takes (letters, digits, spaces, . _ -; at most 400 bytes): rename it`);
    const st = lstatSync(join(dir, p));
    if (!st.isFile()) throw new ForgeError(`${printable(p)} is not a regular file: a brief set holds files and folders only`);
    if (st.size > BRIEF_BOUNDS.fileBytes) throw new ForgeError(`${printable(p)} is larger than ${BRIEF_BOUNDS.fileBytes / MIB} MiB`);
    total += st.size;
  }
  if (total > BRIEF_BOUNDS.setBytes) throw new ForgeError(`the folder is larger than ${BRIEF_BOUNDS.setBytes / MIB} MiB`);
}
