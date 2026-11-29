// Un jeu de briefs entre la machine de l'humain et l'hôte (spec des briefs,
// §6.2) : une archive tar sur l'entrée standard de SSH, jamais un chemin dans
// une ligne de commande.
//
// L'archive vient du dehors : forge la lit lui-même (ustar, et les en-têtes pax
// ou GNU d'un nom long), sans `tar` ni listing à interpréter. Chaque entrée est
// vérifiée avant que rien ne soit déballé ; il n'écrit que des fichiers
// ordinaires et des dossiers, jamais un lien. Le jeu nouveau est déballé dans
// un dossier de travail du dossier des briefs, revérifié, puis remplace
// l'ancien par des renames : le jeu est l'ancien ou le nouveau, jamais un
// mélange, et tout échec retire le dossier de travail.
import { randomUUID } from "node:crypto";
import {
  closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { ForgeError } from "./context.ts";
import { BRIEF_BOUNDS, isBriefPath, isSetFolder, isSetName, listSet, readPilotMarks, readStoreFile, writePilotMarks } from "./briefs.ts";
import { createHash } from "node:crypto";
import { recordChange } from "./briefs-changes.ts";

const BLOCK = 512;
const MIB = 1024 * 1024;
// Un en-tête pax ou un nom GNU : quelques centaines d'octets suffisent.
const META_MAX = 64 * 1024;

export type SetDiff = { added: string[]; changed: string[]; removed: string[] };
// `change` : le changement que le dépôt a enregistré dans les briefs d'un
// ticket (briefs-changes.ts), null sans.
// Les chemins de chaque ticket se relisent dans `change.json` du changement.
export type Received = SetDiff & { change: { number: number; tickets: string[] } | null };
export type SentFile = { path: string; hash: string };

const refuse = (why: string) => new ForgeError(`the deposit is refused: ${why}`);

// ------------------------------------------------------------------ lecture

type Entry = { path: string; kind: "file" | "dir"; size: number; offset: number };

const text = (b: Buffer, from: number, len: number): string => {
  const end = b.indexOf(0, from);
  return b.toString("latin1", from, end === -1 || end > from + len ? from + len : end);
};
const octal = (b: Buffer, from: number, len: number): number => {
  if ((b[from]! & 0x80) !== 0) throw refuse("an entry has a binary size");
  const s = text(b, from, len).trim();
  if (!/^[0-7]*$/.test(s)) throw refuse("an entry's header is damaged");
  return s === "" ? 0 : parseInt(s, 8);
};
const checksumOk = (h: Buffer): boolean => {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : h[i]!;
  return sum === octal(h, 148, 8);
};
// Les enregistrements pax : « <longueur> clé=valeur\n ».
function paxPath(data: Buffer): string | null {
  let at = 0;
  let path: string | null = null;
  while (at < data.length) {
    const space = data.indexOf(0x20, at);
    const len = Number(data.toString("latin1", at, space));
    if (space === -1 || !Number.isSafeInteger(len) || len <= 0 || at + len > data.length) throw refuse("an entry's pax header is damaged");
    const record = data.toString("utf8", space + 1, at + len - 1);
    const eq = record.indexOf("=");
    if (record.slice(0, eq) === "path") path = record.slice(eq + 1);
    at += len;
  }
  return path;
}

function readAt(fd: number, length: number, position: number): Buffer {
  const b = Buffer.alloc(length);
  let got = 0;
  while (got < length) {
    const n = readSync(fd, b, got, length - got, position + got);
    if (n === 0) throw refuse("the archive is incomplete");
    got += n;
  }
  return b;
}

// Les entrées de l'archive, toutes vérifiées : chemin, genre, taille, bornes.
function entries(fd: number, total: number): Entry[] {
  const out: Entry[] = [];
  const seen = new Set<string>();
  const fileSet = new Set<string>();
  const dirSet = new Set<string>();
  let files = 0;
  let bytes = 0;
  let at = 0;
  let longName: string | null = null;
  for (;;) {
    if (at + BLOCK > total) throw refuse("the archive is incomplete");
    const h = readAt(fd, BLOCK, at);
    at += BLOCK;
    if (h.every((x) => x === 0)) {
      // La fin : deux blocs nuls.
      if (at + BLOCK > total || !readAt(fd, BLOCK, at).every((x) => x === 0)) throw refuse("the archive is incomplete");
      return out;
    }
    if (!checksumOk(h)) throw refuse("an entry's header is damaged");
    const type = String.fromCharCode(h[156]!);
    const size = octal(h, 124, 12);
    const padded = Math.ceil(size / BLOCK) * BLOCK;
    if (at + padded > total) throw refuse("the archive is incomplete");
    if (type === "x" || type === "L") {
      if (size > META_MAX) throw refuse("an entry's header is too long");
      const data = readAt(fd, size, at);
      longName = type === "x" ? paxPath(data) : text(data, 0, size);
      at += padded;
      continue;
    }
    const prefix = text(h, 345, 155);
    const name = longName ?? (prefix === "" ? text(h, 0, 100) : `${prefix}/${text(h, 0, 100)}`);
    longName = null;
    const isDir = type === "5";
    const path = isDir ? name.replace(/\/+$/, "") : name;
    if (type !== "0" && type !== "\0" && !isDir) throw refuse(`${name} is not a regular file or a folder`);
    if (!isBriefPath(path)) throw refuse(`${name} is not a path of a brief set`);
    if (seen.has(path)) throw refuse(`${path} is in the archive twice`);
    seen.add(path);
    // Un chemin est un fichier ou un dossier, jamais les deux.
    const parents = path.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"));
    const asFile = [...parents].find((q) => fileSet.has(q));
    if (asFile !== undefined) throw refuse(`${asFile} is both a file and a folder`);
    if (!isDir && dirSet.has(path)) throw refuse(`${path} is both a file and a folder`);
    for (const q of parents) dirSet.add(q);
    if (isDir) dirSet.add(path);
    else fileSet.add(path);
    if (!isDir) {
      if (size > BRIEF_BOUNDS.fileBytes) throw refuse(`${path} is larger than ${BRIEF_BOUNDS.fileBytes / MIB} MiB`);
      files += 1;
      bytes += size;
      if (files > BRIEF_BOUNDS.files) throw refuse(`the set has more than ${BRIEF_BOUNDS.files} files`);
      if (bytes > BRIEF_BOUNDS.setBytes) throw refuse(`the set is larger than ${BRIEF_BOUNDS.setBytes / MIB} MiB`);
    }
    out.push({ path, kind: isDir ? "dir" : "file", size, offset: at });
    at += padded;
  }
}

// Déballe les entrées vérifiées dans `dest` : des dossiers 0755, des fichiers
// 0644 créés en exclusif (O_EXCL ne suit aucun lien). L'hôte est le seul à
// écrire dans le dossier des briefs ; le contrôle le lit.
function unpack(fd: number, list: Entry[], dest: string): void {
  for (const e of list) {
    const target = join(dest, e.path);
    if (e.kind === "dir") {
      mkdirSync(target, { recursive: true, mode: 0o755 });
      continue;
    }
    mkdirSync(dirname(target), { recursive: true, mode: 0o755 });
    const out = openSync(target, "wx", 0o644);
    try {
      for (let done = 0; done < e.size;) {
        const chunk = readAt(fd, Math.min(MIB, e.size - done), e.offset + done);
        writeSync(out, chunk);
        done += chunk.length;
      }
    } finally {
      closeSync(out);
    }
  }
}

// Le dossier déballé ne tient que des fichiers ordinaires et des dossiers.
function walkCheck(dir: string): void {
  for (const name of readdirSync(dir)) {
    const st = lstatSync(join(dir, name));
    if (st.isDirectory()) walkCheck(join(dir, name));
    else if (!st.isFile()) throw refuse(`${name} is not a regular file or a folder`);
  }
}

// Les restes d'un dépôt interrompu (une connexion coupée, un processus tué),
// d'au moins une heure : un dépôt ou un envoi en cours en même temps garde son
// dossier de travail et son archive.
const LEFTOVER_MS = 3600 * 1000;
function dropLeftovers(store: string, keep: string): void {
  const now = Date.now();
  for (const name of readdirSync(store)) {
    if (!/^\.(staging|old|incoming|outgoing)-/.test(name) || join(store, name) === keep) continue;
    const st = lstatSync(join(store, name), { throwIfNoEntry: false });
    if (st === undefined || now - st.mtimeMs < LEFTOVER_MS) continue;
    rmSync(join(store, name), { recursive: true, force: true });
  }
}

function diff(before: { path: string; hash: string }[], after: { path: string; hash: string }[]): SetDiff {
  const old = new Map(before.map((f) => [f.path, f.hash]));
  const now = new Map(after.map((f) => [f.path, f.hash]));
  return {
    added: after.filter((f) => !old.has(f.path)).map((f) => f.path),
    changed: after.filter((f) => old.has(f.path) && old.get(f.path) !== f.hash).map((f) => f.path),
    removed: before.filter((f) => !now.has(f.path)).map((f) => f.path),
  };
}

// Un échange interrompu entre ses deux renames (un processus tué) laisse le
// jeu de côté, sans dossier à sa place : il y revient, le plus récent d'abord.
function restoreAside(store: string, set: string): void {
  if (lstatSync(join(store, set), { throwIfNoEntry: false }) !== undefined) return;
  const aside = readdirSync(store).filter((n) => n.startsWith(`.old-${set}-`))
    .map((n) => ({ n, at: lstatSync(join(store, n)).mtimeMs })).sort((a, b) => b.at - a.at);
  if (aside.length > 0) renameSync(join(store, aside[0]!.n), join(store, set));
}

// `forge team briefs-receive <set>` : l'archive `archive` remplace le jeu.
export function receiveSet(store: string, set: string, archive: string): Received {
  if (!isSetName(set)) throw new ForgeError(`${JSON.stringify(set)} is not a brief set name (lower-case words and dashes, such as checkout-v2)`);
  dropLeftovers(store, archive);
  restoreAside(store, set);
  const staging = join(store, `.staging-${set}-${randomUUID()}`);
  const fd = openSync(archive, "r");
  try {
    const list = entries(fd, statSync(archive).size);
    mkdirSync(staging, { mode: 0o755 });
    unpack(fd, list, staging);
    walkCheck(staging);
    const current = join(store, set);
    // Un jeu remplacé par un lien n'est ni lu ni remplacé.
    if (lstatSync(current, { throwIfNoEntry: false }) !== undefined && !isSetFolder(store, set)) {
      throw new ForgeError(`${set} is not a folder of the brief store: remove it on the host first`);
    }
    const exists = isSetFolder(store, set);
    const before = exists ? listSet(store, set) : [];
    const after = listSet(store, staging.slice(store.length + 1));
    // Ce que le Pilote a écrit et que personne n'a rapporté ne se perd pas.
    // Ses marques vivent hors du dossier du jeu : l'échange n'y touche jamais.
    const now = new Map(after.map((f) => [f.path, f.hash]));
    for (const [path, hash] of Object.entries(readPilotMarks(store, set))) {
      if (now.get(path) !== hash) throw refuse(`${path} was written by the Pilot and never pulled: forge briefs pull first`);
    }
    // Avant l'échange, le jeu encore là : l'avant de ce qui change dans les briefs d'un ticket.
    const d = diff(before, after);
    const record = exists ? recordChange(store, set, current, d, now) : null;
    if (exists) {
      // Mis de côté sous un nom qui dit son jeu : un échange interrompu entre
      // les deux renames est repris par le dépôt suivant (restoreAside).
      const old = join(store, `.old-${set}-${randomUUID()}`);
      renameSync(current, old);
      renameSync(staging, current);
      rmSync(old, { recursive: true, force: true });
    } else {
      renameSync(staging, current);
    }
    return { ...d, change: record === null ? null : { number: record.change, tickets: record.tickets.map((t) => t.ticket) } };
  } finally {
    closeSync(fd);
    rmSync(staging, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------ écriture

function header(name: string, type: string, size: number): Buffer {
  const h = Buffer.alloc(BLOCK);
  const put = (s: string, from: number, len: number) => h.write(s, from, len, "latin1");
  put(name, 0, 100);
  put(type === "5" ? "0000755\0" : "0000644\0", 100, 8);
  put("0000000\0", 108, 8);
  put("0000000\0", 116, 8);
  put(`${size.toString(8).padStart(11, "0")}\0`, 124, 12);
  put("00000000000\0", 136, 12);
  put("        ", 148, 8);
  put(type, 156, 1);
  put("ustar\0", 257, 6);
  put("00", 263, 2);
  let sum = 0;
  for (const x of h) sum += x;
  put(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8);
  return h;
}
// Un enregistrement pax dont la longueur se compte elle-même.
function paxRecord(key: string, value: string): Buffer {
  const body = ` ${key}=${value}\n`;
  let len = Buffer.byteLength(body) + 1;
  while (String(len).length + Buffer.byteLength(body) !== len) len = String(len).length + Buffer.byteLength(body);
  return Buffer.from(`${len}${body}`, "utf8");
}
const pad = (n: number) => Buffer.alloc((BLOCK - (n % BLOCK)) % BLOCK);

// Une archive des fichiers `paths` de `root` (des chemins de brief), dans `out`.
// `read` : comment lire un fichier (l'hôte lit son dossier des briefs sans suivre de lien).
export function writeArchive(out: string, root: string, paths: string[], read: (path: string) => Buffer = (p) => readFileSync(join(root, p))): void {
  const fd = openSync(out, "w", 0o600);
  try {
    for (const path of paths) {
      if (!isBriefPath(path)) throw new ForgeError(`${path} is not a path of a brief set`);
      const data = read(path);
      if (Buffer.byteLength(path) > 100) {
        const pax = paxRecord("path", path);
        writeSync(fd, header("pax", "x", pax.length));
        writeSync(fd, Buffer.concat([pax, pad(pax.length)]));
      }
      writeSync(fd, header(path.slice(0, 100), "0", data.length));
      writeSync(fd, Buffer.concat([data, pad(data.length)]));
    }
    writeSync(fd, Buffer.alloc(BLOCK * 2));
  } finally {
    closeSync(fd);
  }
}

// `forge team briefs-send <set>` : les fichiers que le Pilote a écrits, dans `out`.
export function sendSet(store: string, set: string, out: string): SentFile[] {
  if (!isSetName(set) || !isSetFolder(store, set)) throw new ForgeError(`no brief set ${set}`);
  // Lus une fois, sans suivre de lien : ce qui part est ce qui est haché.
  const data = new Map<string, Buffer>();
  for (const path of Object.keys(readPilotMarks(store, set)).sort()) {
    if (lstatSync(join(store, set, path), { throwIfNoEntry: false }) === undefined) continue;
    data.set(path, readStoreFile(store, `${set}/${path}`));
  }
  const files = [...data.entries()].map(([path, b]) => ({ path, hash: createHash("sha256").update(b).digest("hex") }));
  writeArchive(out, join(store, set), files.map((f) => f.path), (p) => data.get(p)!);
  return files;
}

// `forge team briefs-sent <set>` : la machine de l'humain a écrit ces fichiers ;
// une marque dont le hash a changé depuis (le Pilote a réécrit) reste.
export function confirmSent(store: string, set: string, sent: SentFile[]): void {
  if (!isSetName(set) || !isSetFolder(store, set)) throw new ForgeError(`no brief set ${set}`);
  const marks = readPilotMarks(store, set);
  for (const f of sent) if (marks[f.path] === f.hash) delete marks[f.path];
  writePilotMarks(store, set, marks);
}

// `forge team briefs-list` : chaque jeu, ses fichiers, sa taille, sa date.
export function listSets(store: string): { set: string; files: number; bytes: number; modified: string; pilot: number }[] {
  if (!existsSync(store)) return [];
  return readdirSync(store).filter((n) => isSetName(n) && isSetFolder(store, n)).sort().map((set) => {
    const files = listSet(store, set);
    return {
      set, files: files.length, bytes: files.reduce((n, f) => n + f.bytes, 0),
      modified: statSync(join(store, set)).mtime.toISOString(), pilot: Object.keys(readPilotMarks(store, set)).length,
    };
  });
}
