// Un jeu de briefs en archive, des deux côtés (spec des briefs, §6.2 ; design des sous-projets, §5) :
// la machine de l'humain écrit l'archive d'un dépôt et lit celle d'un rapport (forge briefs pull), l'hôte
// lit celle d'un dépôt et écrit celle d'un rapport. Une archive tar sur l'entrée standard de SSH, jamais
// un chemin dans une ligne de commande.
//
// L'archive vient du dehors : forge la lit lui-même (ustar, et les en-têtes pax
// ou GNU d'un nom long), sans `tar` ni listing à interpréter. Chaque entrée est
// vérifiée avant que rien ne soit déballé ; il n'écrit que des fichiers
// ordinaires et des dossiers, jamais un lien. Ce que l'hôte fait du jeu reçu
// (le dossier de travail, les renames, les marques du Pilote) est dans
// briefs-transfer.ts.
import { createHash } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { ForgeError } from "../system/context.ts";
import { isBriefPath, isSetName } from "../ticket/brief-links.ts";

// Les bornes d'un jeu, refusées au dépôt.
export const BRIEF_BOUNDS = { files: 5000, fileBytes: 26_214_400, setBytes: 209_715_200, pathBytes: 400 };

const BLOCK = 512;
const MIB = 1024 * 1024;
// Un en-tête pax ou un nom GNU : quelques centaines d'octets suffisent.
const META_MAX = 64 * 1024;

// Ce que le lecteur applique : les bornes, la règle des chemins, les droits des dossiers et des fichiers créés.
// Par défaut, ceux d'un jeu de briefs ; le script d'un projet (T-169) donne les siens, plus bas et plus stricts.
export type ArchiveRules = {
  bounds: { files: number; fileBytes: number; setBytes: number; pathBytes: number };
  pathOk: (path: string) => boolean;
  // Ce que dit le refus d'un chemin : « <nom> is not <pathWhat> ».
  pathWhat: string;
  dirMode: number;
  fileMode: number;
};
const BRIEF_RULES: ArchiveRules = { bounds: BRIEF_BOUNDS, pathOk: isBriefPath, pathWhat: "a path of a brief set", dirMode: 0o755, fileMode: 0o644 };

export type SetDiff = { added: string[]; changed: string[]; removed: string[] };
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
function entries(fd: number, total: number, rules: ArchiveRules): Entry[] {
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
    if (Buffer.byteLength(path, "utf8") > rules.bounds.pathBytes || !rules.pathOk(path)) throw refuse(`${name} is not ${rules.pathWhat}`);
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
      if (size > rules.bounds.fileBytes) throw refuse(`${path} is larger than ${rules.bounds.fileBytes / MIB} MiB`);
      files += 1;
      bytes += size;
      if (files > rules.bounds.files) throw refuse(`the set has more than ${rules.bounds.files} files`);
      if (bytes > rules.bounds.setBytes) throw refuse(`the set is larger than ${rules.bounds.setBytes / MIB} MiB`);
    }
    out.push({ path, kind: isDir ? "dir" : "file", size, offset: at });
    at += padded;
  }
}

// Déballe les entrées vérifiées dans `dest` : des dossiers 0755, des fichiers
// 0644 créés en exclusif (O_EXCL ne suit aucun lien). L'hôte est le seul à
// écrire dans le dossier des briefs ; le contrôle le lit.
function unpack(fd: number, list: Entry[], dest: string, rules: ArchiveRules): void {
  for (const e of list) {
    const target = join(dest, e.path);
    if (e.kind === "dir") {
      mkdirSync(target, { recursive: true, mode: rules.dirMode });
      continue;
    }
    mkdirSync(dirname(target), { recursive: true, mode: rules.dirMode });
    const out = openSync(target, "wx", rules.fileMode);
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

// Déballe l'archive `archive` dans `dest`, qui n'existe pas encore : chaque entrée
// vérifiée avant que rien ne soit écrit, puis le dossier revérifié.
export function unpackArchive(archive: string, dest: string, rules: ArchiveRules = BRIEF_RULES): void {
  const fd = openSync(archive, "r");
  try {
    const list = entries(fd, statSync(archive).size, rules);
    mkdirSync(dest, { mode: rules.dirMode });
    unpack(fd, list, dest, rules);
    walkCheck(dest);
  } finally {
    closeSync(fd);
  }
}

export function hashFile(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

// Les fichiers d'un jeu, par chemin : jamais un lien (ni suivi ni listé),
// jamais `.forge`.
export function listSet(store: string, set: string): { path: string; bytes: number; hash: string }[] {
  const out: { path: string; bytes: number; hash: string }[] = [];
  const walk = (dir: string, rel: string) => {
    for (const name of readdirSync(dir)) {
      if (rel === "" && name === ".forge") continue;
      const abs = join(dir, name);
      const path = rel === "" ? name : `${rel}/${name}`;
      const st = lstatSync(abs);
      if (st.isDirectory()) walk(abs, path);
      else if (st.isFile()) out.push({ path, bytes: st.size, hash: hashFile(abs) });
    }
  };
  walk(join(store, set), "");
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// Le contenu d'un fichier du dossier des briefs, lu par l'hôte. Le contrôle
// peut écrire ce dossier (son montage inscriptible) : aucun lien n'y est suivi.
// Chaque dossier du chemin est vérifié sans le suivre, le fichier est ouvert
// avec O_NOFOLLOW, et le fichier ouvert lui-même (/proc/self/fd) doit être
// dans le dossier des briefs : un dossier remplacé par un lien entre la
// vérification et l'ouverture ne fait pas lire un fichier de l'hôte.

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

// Ce que forge pilot --brief nomme : <jeu>/<chemin>.
export function isBriefName(brief: string): boolean {
  const slash = brief.indexOf("/");
  return slash >= 0 && isSetName(brief.slice(0, slash)) && isBriefPath(brief.slice(slash + 1));
}
