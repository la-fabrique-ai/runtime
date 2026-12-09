// Un jeu de briefs reçu ou envoyé par l'hôte (spec des briefs, §6.2). L'archive
// elle-même, des deux côtés, est dans briefs-archive.ts. Le jeu nouveau est
// déballé dans un dossier de travail du dossier des briefs, revérifié, puis
// remplace l'ancien par des renames : le jeu est l'ancien ou le nouveau, jamais
// un mélange, et tout échec retire le dossier de travail.
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { isSetFolder, isSetName, readPilotMarks, readStoreFile, writePilotMarks } from "./store.ts";
import { listSet, unpackArchive, writeArchive, type SentFile, type SetDiff } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { createHash } from "node:crypto";
import { recordChange } from "./changes.ts";

// `change` : le changement que le dépôt a enregistré dans les briefs d'un
// ticket (briefs-changes.ts), null sans.
// Les chemins de chaque ticket se relisent dans `change.json` du changement.
export type Received = SetDiff & { change: { number: number; tickets: string[] } | null };

// Le refus d'un dépôt, comme celui du lecteur d'archive (briefs-archive.ts).
const refuse = (why: string) => new ForgeError(`the deposit is refused: ${why}`);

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
  try {
    unpackArchive(archive, staging);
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
    rmSync(staging, { recursive: true, force: true });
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
