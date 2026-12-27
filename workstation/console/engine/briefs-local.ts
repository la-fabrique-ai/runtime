// The briefs folder of this machine, read and compared with the host (T-196, a critical file: it reads files of the maintainer's machine).
//
// What it reads: the folder of `briefs.folder` of the host in hosts.json (checked by `loadHosts`, as the command `forge briefs` checks it), never a path given by the
// screen, the host or a text. It lists the folder itself, with no `git` and no program: every entry is `lstat`ed, a link or anything that is not a regular file is
// neither followed nor hashed nor opened, `.git` and `.forge` are left out, and the bounds of a push (5 000 files, 25 MiB a file, 200 MiB the set) are said when passed,
// before any file is hashed. A file is read (hashed, or its beginning read for a title) only after it was found a regular file, and opened without following a link.
// The comparison is the command's own (`standings`, with the record of the last push): no second rule.
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync } from "node:fs";
import { basename, join } from "node:path";
import { isBriefPath } from "../../../shared/src/ticket/brief-links.ts";
import { briefEntries, ticketsOfEntry, type BriefFile } from "../../../shared/src/ticket/brief-entries.ts";
import { BRIEF_BOUNDS } from "../../../shared/src/workstation-api/briefs-archive.ts";
import { loadHosts } from "../../src/services/host/state.ts";
import { RECORD, briefOf, readRecord, type Record_ } from "../../src/services/briefs/local.ts";
import { parseEntries, standings, type BriefStanding, type HostBriefs } from "../../src/services/briefs/state.ts";
import { CommandError, type BriefTicketRef, type BriefsLocal, type LocalBrief } from "./contract.ts";
import { cleanLine, cleanText, titleOf } from "./brief-text.ts";
import { diffLines } from "./line-diff.ts";
import { briefTickets, plainVerb, type Forge } from "./forge.ts";
import { call, protocolCode } from "./rpc.ts";

const MARKDOWN = /\.(md|markdown)$/i;
/** How much of a main text is read to find its title. */
const HEAD_BYTES = 64 * 1024;
/** The largest file « Voir ce qui change » compares, as the host's own reads. */
export const DIFF_BYTES = 1024 * 1024;
/** At most this many files of a brief are compared at once; the others are counted. */
const DIFF_FILES = 40;

type Walked = { paths: string[]; regular: Map<string, number>; over?: { bound: "files" | "file" | "set"; limit: number; path?: string } };

/** The files of the folder, each `lstat`ed and none followed: a link or a special file is a path that is not regular. */
export function walk(root: string): Walked {
  const w: Walked = { paths: [], regular: new Map() };
  let total = 0, folders = 0;
  const visit = (abs: string, rel: string): void => {
    let names: string[];
    // Folders count against the bound too: a tree of empty folders is not walked without end.
    if (++folders > BRIEF_BOUNDS.files) { w.over = { bound: "files", limit: BRIEF_BOUNDS.files }; return; }
    try { names = readdirSync(abs).sort(); } catch { return; }
    for (const n of names) {
      if (w.over !== undefined) return;
      if (n === ".git" || n === ".forge" || (rel === "" && n === RECORD)) continue;
      const p = rel === "" ? n : `${rel}/${n}`;
      let st;
      try { st = lstatSync(join(abs, n)); } catch { continue; }
      // A folder is entered (a link to one is not: lstat says link); one too deep for a path of a set is not entered, and says so by being a path that is not regular.
      if (st.isDirectory() && Buffer.byteLength(p, "utf8") <= BRIEF_BOUNDS.pathBytes) { visit(join(abs, n), p); continue; }
      w.paths.push(p);
      if (w.paths.length > BRIEF_BOUNDS.files) { w.over = { bound: "files", limit: BRIEF_BOUNDS.files }; return; }
      if (!st.isFile()) continue;
      if (st.size > BRIEF_BOUNDS.fileBytes) { w.over = { bound: "file", limit: BRIEF_BOUNDS.fileBytes, path: cleanLine(p, 200) }; return; }
      total += st.size;
      if (total > BRIEF_BOUNDS.setBytes) { w.over = { bound: "set", limit: BRIEF_BOUNDS.setBytes }; return; }
      w.regular.set(p, st.size);
    }
  };
  visit(root, "");
  return w;
}

/** The beginning (at most `max` bytes) of a regular file, opened without following a link; null when it is not one or cannot be read. `whole`: null too when it holds more than `max`. */
export function readRegular(path: string, max: number, whole = false): Buffer | null {
  let fd: number;
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch { return null; }
  try {
    if (!fstatSync(fd).isFile()) return null;
    const buffer = Buffer.alloc(max + 1);
    const n = readSync(fd, buffer, 0, max + 1, 0);
    return whole && n > max ? null : buffer.subarray(0, Math.min(n, max));
  } catch { return null; } finally { closeSync(fd); }
}

/** The record of the last push of this machine. A record the old forge left in the folder is read only when it is a regular file here, never through a link. */
function recordOf(dir: string, host: string, set: string): Record_ | null {
  try {
    const old = lstatSync(join(dir, RECORD), { throwIfNoEntry: false });
    // readRecord looks at `<dir>/.forge-briefs.json` (an old forge's record) when forge's data has none, and follows a link there. Given a path that has no such file, it
    // reads only forge's own record: that is what a link in the old place gets.
    if (old !== undefined && !old.isFile()) return readRecord(join(dir, ".forge-no-record"), host, set);
    return readRecord(dir, host, set);
  } catch {
    throw new CommandError("Le relevé du dernier dépôt de ce poste est illisible : « forge briefs push » le refait.");
  }
}

export type Compared = { dir: string; set: string; walked: Walked; stands: BriefStanding[]; theirs: HostBriefs };
export type Read = { status: "no-folder" | "folder-missing" | "host-outdated" | "too-big"; answer: BriefsLocal } | { status: "ok"; compared: Compared };

/** The folder of the host in hosts.json and its set, or the named answer when there is none. */
function configured(forge: Forge) {
  const host = loadHosts().find((h) => h.name === forge.host);
  if (host === undefined) throw new CommandError("Hôte inconnu.");
  return host.briefs;
}

/** Read the folder and compare it. The named answers are the ones of the screen; anything that really fails (the host does not answer) is thrown. */
export async function compare(forge: Forge): Promise<Read> {
  const cfg = configured(forge);
  if (cfg === undefined) {
    return { status: "no-folder", answer: { host: forge.host, status: "no-folder", how: `forge project --host ${forge.host}` } };
  }
  const folder = cleanLine(basename(cfg.folder), 200);
  const st = lstatSync(cfg.folder, { throwIfNoEntry: false });
  if (st === undefined || !st.isDirectory()) {
    const why = st === undefined ? "absent" : st.isSymbolicLink() ? "link" : "not-a-folder";
    return { status: "folder-missing", answer: { host: forge.host, status: "folder-missing", folder, why } };
  }
  const walked = walk(cfg.folder);
  if (walked.over !== undefined) return { status: "too-big", answer: { host: forge.host, status: "too-big", folder, set: cfg.set, ...walked.over } };
  let theirs: HostBriefs | null;
  try {
    const { data } = await plainVerb(forge, "briefs.versions", { set: cfg.set });
    theirs = parseEntries(data.entries);
  } catch (error) {
    if (error instanceof CommandError && error.code === "host_outdated") theirs = null;
    else throw error;
  }
  if (theirs === null) return { status: "host-outdated", answer: { host: forge.host, status: "host-outdated", folder, set: cfg.set } };
  const record = recordOf(cfg.folder, forge.host, cfg.set);
  // `standings` hashes a path only after its own `lstat` says regular; the others differ from everything.
  return { status: "ok", compared: { dir: cfg.folder, set: cfg.set, walked, stands: standings(cfg.folder, walked.paths, record, theirs), theirs } };
}

const finished = (status: string) => status === "done" || status === "cancelled";

/** The briefs folder of this machine against the host: the entries to send, and how many are as the host has them. */
export async function readLocal(forge: Forge): Promise<BriefsLocal> {
  const read = await compare(forge);
  if (read.status !== "ok") return read.answer;
  const { dir, set, walked, stands } = read.compared;
  const names = new Set(walked.paths.map(briefOf));
  const byName = new Map(stands.map((s) => [s.name, s]));
  // The files of each entry the screen needs: the count of its regular files, and its main text, chosen as the host's entries are.
  const entries: LocalBrief[] = [];
  let current = 0;
  let cited: { tickets: Awaited<ReturnType<typeof briefTickets>>["tickets"]; unread: number } | null | undefined;
  for (const name of [...names].sort()) {
    const mine = walked.paths.filter((p) => briefOf(p) === name);
    const stand = byName.get(name);
    if (stand === undefined) continue;
    if (stand.state === "up-to-date") { current += 1; continue; }
    const problem = mine.some((p) => !isBriefPath(p)) ? "name" as const : mine.some((p) => !walked.regular.has(p)) ? "not-a-file" as const : undefined;
    const files: BriefFile[] = mine.filter((p) => walked.regular.has(p) && isBriefPath(p)).map((path) => ({ path, bytes: walked.regular.get(path)!, text: MARKDOWN.test(path) }));
    const entry = briefEntries(files).find((e) => e.name === name);
    let text: string | null = null;
    if (problem === undefined && entry?.main != null) {
      const head = readRegular(join(dir, entry.main), HEAD_BYTES);
      text = head === null ? null : head.toString("utf8");
    }
    const state: LocalBrief["state"] = stand.state === "changed-here" ? (stand.host === null ? "new" : "modified") : stand.state === "removed-on-host" ? "new" : "behind";
    const why = state !== "behind" ? undefined : stand.state === "changed-on-host" ? "host-newer" as const : stand.seen === null ? "no-record" as const : "both" as const;
    const item: LocalBrief = {
      name: cleanLine(name, 200), kind: mine.length === 1 && mine[0] === name ? "file" : "folder", files: mine.filter((p) => walked.regular.has(p)).length,
      title: titleOf(text, name), state, seen: stand.seen, host: stand.host, ...(why === undefined ? {} : { why }), ...(problem === undefined ? {} : { problem }),
    };
    if (state === "modified") {
      // The tickets a push would retain: those not finished that cite the entry, read once. A read that fails says null, never « none ».
      if (cited === undefined) cited = await briefTickets(forge).then((r) => ({ tickets: r.tickets, unread: r.unread }), () => null);
      item.retains = cited === null || cited.unread > 0 ? null
        : ticketsOfEntry(set, name, cited.tickets).filter((t) => !finished(t.status)).map((t): BriefTicketRef => ({ key: t.key, title: t.title, status: t.status }));
    }
    entries.push(item);
  }
  return { host: forge.host, status: "ok", folder: cleanLine(basename(dir), 200), set, entries, current };
}

/** « Voir ce qui change » of a modified entry: its files that differ from the host's, this machine's text against the host's current one. */
export async function readDiff(forge: Forge, brief: unknown): Promise<{ host: string; set: string; brief: string; files: import("./contract.ts").BriefFileChange[]; more: number }> {
  if (typeof brief !== "string" || !isBriefPath(brief) || brief.includes("/")) throw new CommandError("Nom de brief invalide.");
  const read = await compare(forge);
  if (read.status !== "ok") throw new CommandError("Le dossier des briefs de ce poste ne se compare pas à l’hôte pour l’instant.");
  const { dir, set, walked, stands, theirs } = read.compared;
  const stand = stands.find((s) => s.name === brief);
  if (stand === undefined || stand.state !== "changed-here" || stand.host === null) throw new CommandError("Ce brief n’est pas un brief modifié sur ce poste.");
  const paths = stand.differing.filter((p) => isBriefPath(p) && briefOf(p) === brief);
  const files: import("./contract.ts").BriefFileChange[] = [];
  for (const path of paths.slice(0, DIFF_FILES)) {
    const side = walked.paths.includes(path) ? (theirs[brief]?.files[path] === undefined ? "here" : "both") : "host";
    // The text of this machine: a regular file only (a link is not opened), at most 1 MiB; the host's, through its own read (`brief.read`).
    let here: Buffer | null = null, hostText: string | null = null, kind: import("./contract.ts").BriefFileChange["kind"] = "text";
    if (side !== "host") {
      if (!walked.regular.has(path)) kind = "unreadable";
      else if ((walked.regular.get(path) ?? 0) > DIFF_BYTES) kind = "too-big";
      else { here = readRegular(join(dir, path), DIFF_BYTES, true); if (here === null) kind = "unreadable"; }
    }
    if (kind === "text" && side !== "here") {
      try {
        const { data } = await call(forge.host, "brief.read", { path: `${set}/${path}` });
        const reply = data as { bytes?: unknown; text?: unknown };
        if (typeof reply.text === "string") hostText = reply.text;
        else kind = typeof reply.bytes === "number" && reply.bytes > DIFF_BYTES ? "too-big" : "binary";
      } catch (error) {
        if (protocolCode(error) === undefined) throw error;
        kind = "unreadable";
      }
    }
    let mine = "";
    if (kind === "text" && here !== null) {
      try { mine = new TextDecoder("utf-8", { fatal: true }).decode(here); } catch { kind = "binary"; }
    }
    if (kind !== "text") { files.push({ path: cleanLine(path, 400), side, kind }); continue; }
    const result = diffLines(cleanText(hostText ?? ""), cleanText(mine));
    if ("tooLarge" in result) files.push({ path: cleanLine(path, 400), side, kind: "too-many-lines" });
    else files.push({ path: cleanLine(path, 400), side, kind: "text", hunks: result.hunks, added: result.added, removed: result.removed });
  }
  return { host: forge.host, set, brief, files, more: Math.max(0, paths.length - DIFF_FILES) };
}
