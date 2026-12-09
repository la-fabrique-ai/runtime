// `forge briefs`, on the human's machine (briefs spec, §6.2): deposit a folder
// as a brief set on the host, bring back what the Pilot wrote, list the sets.
// The archive travels on SSH's stdin or stdout, never a path on a command
// line; the set's name, checked first, is the only argument.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { ForgeError, type Context } from "../context.ts";
import { isBriefPath, isSetName } from "../orchestrator/links.ts";
import { BRIEF_BOUNDS, hashFile, listSet, unpackArchive, writeArchive, type SetDiff, type SentFile } from "../briefs-archive.ts";
import { noticeProblem } from "../pilot-diagnostics.ts";
import { printable, printableText } from "../printable.ts";
import { onProtocol } from "../laptop/answered.ts";
import { readBrief, Unreachable } from "../laptop/reading.ts";
import { remoteExec, remoteExecFiles } from "../laptop/remote.ts";
import { selectHost } from "../laptop/state.ts";
import { laptopDataDir } from "../laptop/paths.ts";

const USAGE = `Usage: forge briefs [--host <name>]
       forge briefs push [<folder>] [--name <set>] [--host <name>]
       forge briefs pull [<folder>] [--name <set>] [--host <name>]
       forge briefs show <set>[/<path>] [--json] [--host <name>]`;

// What a push sent, per host and set, in forge's data on this machine: never in
// the human's folder, where a `git add .` would commit it. A record an earlier
// forge left at the folder's root (RECORD) is read once, then removed; it is
// never sent.
export const RECORD = ".forge-briefs.json";
const recordPath = (host: string, set: string) => join(laptopDataDir(), "briefs", host, `${set}.json`);
type Record_ = { set: string; host: string; files: Record<string, string> };
const MIB = 1024 * 1024;
// Up to this many paths of each kind after a push.
const SHOWN = 20;

export type BriefsOptions = { host?: string; name?: string; json?: boolean };

export async function cmdBriefs(ctx: Context, args: string[], opts: BriefsOptions = {}): Promise<number> {
  const [sub, folder] = args;
  if (sub === undefined) return listCommand(ctx, opts);
  if (sub === "show") {
    if (folder === undefined || args.length > 2) throw new ForgeError(USAGE);
    return show(ctx, folder, opts);
  }
  if ((sub !== "push" && sub !== "pull") || args.length > 2) throw new ForgeError(USAGE);
  // Sans dossier : celui que forge project a retenu pour l'hôte, et son jeu.
  if (folder === undefined) {
    const host = await selectHost(ctx, opts.host);
    if (host.briefs === undefined) throw new ForgeError(`${USAGE}\nor set the folder with forge project --host ${host.name}`);
    const set = opts.name === undefined ? host.briefs.set : setName(host.briefs.folder, opts.name);
    const dir = host.briefs.folder;
    if (sub === "push" && (!existsSync(dir) || !lstatSync(dir).isDirectory())) throw new ForgeError(`${dir}, the briefs folder of ${host.name}, is not a folder`);
    if (sub === "pull") mkdirSync(dir, { recursive: true });
    ctx.out(`The briefs folder of ${host.name}: ${dir}, as ${set}.`);
    return sub === "push" ? push(ctx, dir, set, { ...opts, host: host.name }) : pull(ctx, dir, set, { ...opts, host: host.name });
  }
  const dir = resolve(folder);
  if (!existsSync(dir) || !lstatSync(dir).isDirectory()) throw new ForgeError(`${printable(folder)} is not a folder`);
  const set = setName(dir, opts.name);
  return sub === "push" ? push(ctx, dir, set, opts) : pull(ctx, dir, set, opts);
}

function setName(dir: string, wanted: string | undefined): string {
  const name = wanted ?? basename(dir).toLowerCase();
  if (!isSetName(name)) {
    throw new ForgeError(wanted === undefined
      ? `${printable(basename(dir))} is not a brief set name (lower-case words and dashes): give it a name: forge briefs push <folder> --name <set>`
      : `${printable(wanted)} is not a brief set name (lower-case words and dashes, such as checkout-v2)`);
  }
  return name;
}

function readRecord(dir: string, host: string, set: string): Record_ | null {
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
function writeRecord(dir: string, r: Record_): void {
  const file = recordPath(r.host, r.set);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(r, null, 2)}\n`);
  rmSync(join(dir, RECORD), { force: true });
}

// ---------------------------------------------------------------- push

// The files to send: in a git work tree, what git lists (tracked and untracked,
// never ignored, never .git); otherwise every regular file but .git.
async function filesOf(ctx: Context, dir: string): Promise<string[]> {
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
function checkBounds(dir: string, paths: string[]): void {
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

async function push(ctx: Context, dir: string, set: string, opts: BriefsOptions): Promise<number> {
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
    const r = await remoteExecFiles(ctx, host, ["forge", "team", "briefs-receive", set], { inputFile: archive });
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

// ---------------------------------------------------------------- pull

async function pull(ctx: Context, dir: string, set: string, opts: BriefsOptions): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  const work = mkdtempSync(join(tmpdir(), "forge-briefs-"));
  try {
    const archive = join(work, "sent.tar");
    const r = await remoteExecFiles(ctx, host, ["forge", "team", "briefs-send", set], { stdoutFile: archive });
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
    writeRecord(dir, { set, host: host.name, files: { ...known, ...Object.fromEntries(sent.map((f) => [f.path, f.hash])) } });
    const c = await remoteExec(ctx, host, ["forge", "team", "briefs-sent", set], JSON.stringify(sent));
    if (c.code !== 0) throw new ForgeError(`the files are written, but ${host.name} did not record it: ${c.stderr.trim()}; pull again`);
    ctx.out(incoming.length === 0 ? `${set}: nothing written by the Pilot since your last pull.`
      : `${set}: ${incoming.length} ${incoming.length === 1 ? "file" : "files"} written.`);
    return 0;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- the list

async function listCommand(ctx: Context, opts: BriefsOptions): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  const r = await remoteExec(ctx, host, ["forge", "team", "briefs-list"]);
  if (r.code !== 0) throw new ForgeError(`${host.name}: ${r.stderr.trim() || `exit code ${r.code}`}`);
  const sets = JSON.parse(r.stdout.trim() || "[]") as { set: string; files: number; bytes: number; modified: string; pilot: number }[];
  if (sets.length === 0) ctx.out(`No brief set on ${host.name}: forge briefs push <folder>`);
  for (const s of sets) {
    const size = s.bytes >= MIB ? `${(s.bytes / MIB).toFixed(1)} MiB` : `${Math.ceil(s.bytes / 1024)} KiB`;
    ctx.out(`${s.set}  ${s.files} files  ${size}  ${s.modified.slice(0, 10)}${s.pilot > 0 ? `  (${s.pilot} written by the Pilot, not pulled)` : ""}`);
  }
  return 0;
}

// ---------------------------------------------------------------- show

// `forge briefs show <set>[/<path>]`: a set's files with their size, or one text
// file; a file that is not text is named with its size, its bytes never shown.
async function show(ctx: Context, target: string, opts: BriefsOptions): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  try {
    return await onProtocol(ctx, opts.json, async () => {
    const { raw, reply } = await readBrief(ctx, host, target);
    if (opts.json) {
      ctx.out(raw);
      return 0;
    }
    if ("set" in reply) {
      for (const f of reply.files) ctx.out(`${printable(f.path)}  ${f.bytes} bytes${f.text ? "" : "  (not text)"}`);
      if (reply.files.length === 0) ctx.out(`${reply.set}: no file`);
      return 0;
    }
    if (reply.text === null) {
      ctx.out(`${printable(reply.path)}: ${reply.bytes} bytes, not text (pull it to open it)`);
      return 0;
    }
    for (const l of printableText(reply.text).replace(/\n$/, "").split("\n")) ctx.out(l);
    return 0;
    });
  } catch (e) {
    if (!(e instanceof Unreachable)) throw e;
    ctx.err(e.message);
    return 2;
  }
}
