// Un jeu de briefs reçu ou envoyé par l'hôte (spec des briefs, §6.2). L'archive
// elle-même, des deux côtés, est dans briefs-archive.ts. Le jeu nouveau est
// déballé dans un dossier de travail du dossier des briefs, revérifié, puis
// remplace l'ancien par des renames : le jeu est l'ancien ou le nouveau, jamais
// un mélange, et tout échec retire le dossier de travail.
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { isSetFolder, isSetName, readPilotMarks, readStoreFile, writePilotMarks } from "./store.ts";
import { BRIEF_BOUNDS, listSet, unpackArchive, writeArchive, type SentFile, type SetDiff } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { createHash } from "node:crypto";
import { recordChange } from "./changes.ts";
import { bumpVersions, entryOf, readVersions, withBriefsLock } from "./versions.ts";
import { briefFile } from "../../../../shared/src/ticket/brief-links.ts";
import { bodyOf, sameColumnsIn, studioHeaderOf } from "../../../../shared/src/ticket/envelope.ts";
import { splitColumns } from "../../../../shared/src/ticket/studio-columns.ts";

// Le corps d'un fichier de l'hôte qui porte un en-tête du Studio (des lignes `studio-` bornées, sans caractère
// caché : studioHeaderOf), tel que la synchro du Studio l'écrit ; null pour tout autre fichier. Cet en-tête est un
// reflet du Studio, que personne n'écrit : un dépôt ne se juge pas sur lui (spec
// docs/superpowers/specs/2026-12-25-studio-exchange-format-design.md).
// Des colonnes (une base du Studio) sont un texte libre, que le Pilote a pu écrire dans n'importe quel jeu : elles ne
// sont un reflet que dans le jeu du Studio, où la passe suivante remet les vraies, et sans marque (celle d'un
// texte que personne n'a rapporté) : c'est `mirrored`. Ailleurs, le fichier se juge entier.
function studioBody(store: string, storePath: string, mirrored: boolean): string | null {
  const held = briefFile(store, storePath);
  const read = held === null ? null : studioHeaderOf(readFileSync(held.file, "utf8"));
  return read === null || (!mirrored && splitColumns(read.fields).columns.length > 0) ? null : read.body;
}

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

// Un échange interrompu entre ses deux renames (un processus tué) laisse un brief de côté, sans rien à sa
// place : il y revient. Sous le verrou, donc aucun dépôt en cours n'a de dossier de côté vivant. Le nom du
// dossier de côté finit par un point : `.old-a.` n'est pas le préfixe de celui du jeu `a-b`.
function restoreAside(store: string, set: string): void {
  for (const n of readdirSync(store).filter((x) => x.startsWith(`.old-${set}.`))) {
    const aside = join(store, n);
    if (!lstatSync(aside).isDirectory()) continue;
    for (const entry of readdirSync(aside)) {
      if (lstatSync(join(store, set, entry), { throwIfNoEntry: false }) === undefined) renameSync(join(aside, entry), join(store, set, entry));
    }
    // Ce qui reste (un brief déjà remplacé par un dépôt plus récent) n'est plus à personne : le dossier part.
    rmSync(aside, { recursive: true, force: true });
  }
}

// Ce que l'hôte répond à un dépôt : pour chaque brief reçu, son numéro de version d'après le dépôt, et s'il a
// changé (`pushed`) ou était déjà tel quel (`same`, le numéro ne monte pas).
export type PushedEntry = { version: number; outcome: "pushed" | "same" };
// `recreated` : les briefs reçus que l'hôte avait supprimés (leur numéro reste, sans fichier) et que ce dépôt
// recrée ; absent quand il n'y en a aucun (un poste plus ancien l'ignore).
export type Pushed = Received & { entries: Record<string, PushedEntry>; recreated?: string[]; unseen?: string[] };

// `unseen` : les briefs où l'hôte tenait des colonnes que l'envoi n'avait pas, que le texte ait changé ou non : l'humain ne les a
// peut-être pas lues, aucune option de l'envoi ne vaut pour eux.

// La version qu'un poste dit avoir vue de chaque brief qu'il pousse : un numéro, ou null (il n'en a jamais vu).
export type Seen = Record<string, number | null>;

// `forge team briefs-push <set> <seen>` : l'archive `archive` tient des briefs entiers (le fichier seul, ou le
// sous-dossier avec ses annexes), chacun remplace celui de l'hôte, dans le jeu, et rien d'autre ne bouge : un
// brief du jeu qui n'est pas dans l'archive reste, jamais retiré par un dépôt. Le refus se décide ici, sous le
// verrou, d'après `seen` : un brief que l'hôte tient dans une autre version que celle que le poste a vue (et
// avec un autre contenu) refuse tout le dépôt, rien n'est écrit. Un jeu ou un brief neuf passe.
//
// `force` (après un oui de l'humain, qui a lu ce que le Pilote avait écrit) : les fichiers du Pilote jamais
// rapportés ne refusent plus, et leurs marques sont levées (ce contenu n'est plus à rapporter). Le numéro, lui,
// refuse toujours : écraser une version, c'est la dire vue (`seen` = le numéro que l'hôte tient), et si l'hôte a
// changé entre-temps, le dépôt est refusé de nouveau.
// `studioSet` : le jeu que l'hôte tient avec le Studio, d'après sa config.
export function pushEntries(store: string, set: string, archive: string, seen: Seen, force = false, studioSet: string | null = null): Pushed {
  if (!isSetName(set)) throw new ForgeError(`${JSON.stringify(set)} is not a brief set name (lower-case words and dashes, such as checkout-v2)`);
  dropLeftovers(store, archive);
  const staging = join(store, `.staging-${set}-${randomUUID()}`);
  try {
    unpackArchive(archive, staging);
    const stagingName = staging.slice(store.length + 1);
    const after = listSet(store, stagingName);
    const names = [...new Set(after.map((f) => entryOf(f.path)))].sort();
    if (names.length === 0) throw refuse("the archive holds no brief");
    for (const n of names) {
      if (!Object.hasOwn(seen, n)) throw refuse(`no version seen was given for ${n}: update forge on your machine`);
    }
    for (const n of Object.keys(seen)) if (!names.includes(n)) throw refuse(`a version seen was given for ${n}, which is not in the archive`);
    return withBriefsLock(store, () => {
      const current = join(store, set);
      // Un jeu remplacé par un lien n'est ni lu ni remplacé.
      if (lstatSync(current, { throwIfNoEntry: false }) !== undefined && !isSetFolder(store, set)) {
        throw new ForgeError(`${set} is not a folder of the brief store: remove it on the host first`);
      }
      const exists = isSetFolder(store, set);
      if (exists) restoreAside(store, set);
      const hostFiles = exists ? listSet(store, set) : [];
      const versions = readVersions(store, set);
      const inEntries = (f: { path: string }) => names.includes(entryOf(f.path));
      // Un fichier reçu dont le corps est celui du fichier de l'hôte, quand celui-ci porte un en-tête du Studio, n'a
      // pas changé : seul l'en-tête diffère (le poste n'a pas encore rapporté celui que la synchro a écrit). Le
      // fichier de l'hôte prend sa place dans ce qui est reçu : rien n'est enregistré, aucun numéro ne monte.
      const marked = readPilotMarks(store, set);
      const unseen = new Set<string>();
      for (const f of after) {
        const host = hostFiles.find((h) => h.path === f.path);
        if (host === undefined || host.hash === f.hash) continue;
        const body = studioBody(store, `${set}/${f.path}`, set === studioSet && !Object.hasOwn(marked, f.path));
        if (body === null) continue;
        const received = readFileSync(join(staging, f.path), "utf8");
        // Même quand le texte envoyé a changé : la synchro remettra les colonnes de l'hôte, que cet envoi n'avait pas.
        if (!sameColumnsIn(received, readFileSync(join(current, f.path), "utf8"))) unseen.add(entryOf(f.path));
        if (bodyOf(received) !== body) continue;
        copyFileSync(join(current, f.path), join(staging, f.path));
        Object.assign(f, { hash: host.hash, bytes: host.bytes });
      }
      const d = diff(hostFiles.filter(inEntries), after);
      const touches = (n: string) => [...d.added, ...d.changed, ...d.removed].some((p) => entryOf(p) === n);
      const changedNames = names.filter(touches);
      // Le refus : l'hôte a de ce brief une version que ce poste n'a pas vue, et ce n'est pas le même contenu.
      const stale = changedNames.filter((n) => hostFiles.some((f) => entryOf(f.path) === n) && (versions[n] ?? 0) !== seen[n]);
      if (stale.length > 0) {
        throw refuse(`${stale.map((n) => `${n} is at version ${versions[n] ?? 0} on the host${seen[n] === null ? ", which you have never seen" : `, you last saw ${seen[n]}`}`).join("; ")}: forge briefs pull first, then push again`);
      }
      // Ce que le Pilote a écrit dans ces briefs et que personne n'a rapporté ne se perd pas.
      const now = new Map(after.map((f) => [f.path, f.hash]));
      const marks = readPilotMarks(store, set);
      for (const [path, hash] of Object.entries(marks)) {
        if (!force && names.includes(entryOf(path)) && now.get(path) !== hash) throw refuse(`${path} was written by the Pilot and never pulled: forge briefs pull first`);
      }
      // Les bornes du jeu entier : chaque dépôt n'en porte qu'une partie.
      const keep = hostFiles.filter((f) => !inEntries(f));
      if (keep.length + after.length > BRIEF_BOUNDS.files || [...keep, ...after].reduce((n, f) => n + f.bytes, 0) > BRIEF_BOUNDS.setBytes) {
        throw refuse(`the set ${set} would be over its bounds (${BRIEF_BOUNDS.files} files, ${BRIEF_BOUNDS.setBytes / (1024 * 1024)} MiB)`);
      }
      // Les numéros d'abord : un échange interrompu monte un numéro sans changer le brief (un refus de trop,
      // sûr), jamais l'inverse. Les liens des tickets prennent le nouveau numéro avec leur nouveau hash.
      const bumped = changedNames.length > 0 ? bumpVersions(store, set, changedNames) : {};
      // Avant l'échange, le jeu encore là : l'avant de ce qui change dans les briefs d'un ticket.
      const record = exists && changedNames.length > 0 ? recordChange(store, set, current, d, now, bumped) : null;
      if (changedNames.length > 0) {
        if (!exists) mkdirSync(current, { mode: 0o755 });
        // Mis de côté sous un nom qui dit son jeu : un échange interrompu entre les deux renames est repris
        // par le dépôt suivant (restoreAside).
        const old = join(store, `.old-${set}.${randomUUID()}`);
        mkdirSync(old);
        for (const n of changedNames) {
          if (lstatSync(join(current, n), { throwIfNoEntry: false }) !== undefined) renameSync(join(current, n), join(old, n));
          renameSync(join(store, stagingName, n), join(current, n));
        }
        rmSync(old, { recursive: true, force: true });
      }
      if (force && Object.keys(marks).some((path) => names.includes(entryOf(path)))) {
        writePilotMarks(store, set, Object.fromEntries(Object.entries(marks).filter(([path]) => !names.includes(entryOf(path)))));
      }
      // Un brief que l'hôte avait supprimé (un numéro, plus de fichier) et qu'un dépôt recrée : accepté, mais dit.
      const recreated = changedNames.filter((n) => (versions[n] ?? 0) > 0 && !hostFiles.some((f) => entryOf(f.path) === n));
      return {
        ...d, ...(recreated.length > 0 ? { recreated } : {}), ...(unseen.size > 0 ? { unseen: [...unseen] } : {}), change: record === null ? null : { number: record.change, tickets: record.tickets.map((t) => t.ticket) },
        entries: Object.fromEntries(names.map((n) => [n, changedNames.includes(n)
          ? { version: bumped[n]!, outcome: "pushed" as const } : { version: versions[n] ?? 0, outcome: "same" as const }])),
      };
    });
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

// `forge team briefs-versions <set>` : pour chaque brief du jeu, son numéro et le hash de ses fichiers, lus
// ensemble sous le verrou. Un jeu qui n'existe pas n'a aucun brief.
export function listVersions(store: string, set: string): Record<string, { version: number; files: Record<string, string> }> {
  if (!isSetName(set)) throw new ForgeError(`${JSON.stringify(set)} is not a brief set name`);
  if (!isSetFolder(store, set)) return {};
  return withBriefsLock(store, () => {
    const versions = readVersions(store, set);
    const out: Record<string, { version: number; files: Record<string, string> }> = Object.create(null);
    for (const f of listSet(store, set)) {
      const n = entryOf(f.path);
      (out[n] ??= { version: versions[n] ?? 0, files: Object.create(null) }).files[f.path] = f.hash;
    }
    return out;
  });
}

// `forge team briefs-send <set> [<briefs>]` : les fichiers que le Pilote a écrits, et tous ceux des briefs nommés
// (un tableau JSON de noms de briefs ; `forge briefs pull` y met ceux que l'hôte a changés depuis qu'il les a vus),
// dans `out`.
export function sendSet(store: string, set: string, out: string, briefs: readonly string[] = []): SentFile[] {
  if (!isSetName(set) || !isSetFolder(store, set)) throw new ForgeError(`no brief set ${set}`);
  // Lus une fois, sans suivre de lien : ce qui part est ce qui est haché.
  const data = new Map<string, Buffer>();
  const wanted = new Set(briefs);
  const paths = new Set(Object.keys(readPilotMarks(store, set)));
  if (wanted.size > 0) for (const f of listSet(store, set)) if (wanted.has(entryOf(f.path))) paths.add(f.path);
  for (const path of [...paths].sort()) {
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
