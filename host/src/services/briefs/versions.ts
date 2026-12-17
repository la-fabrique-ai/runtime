// Le numéro de version de chaque brief d'un jeu (T-41) : donné par l'hôte seul, il monte de un à chaque
// écriture acceptée qui change le brief (un dépôt du poste, `brief-write` du Pilote, la synchro du Studio).
// Il vit dans `.forge/versions/<jeu>.json`, jamais dans le nom ni dans le contenu d'un brief : deux postes ne
// peuvent pas en choisir un. Un brief que l'hôte tient sans numéro (déposé par l'ancien `push`) est à 0 ;
// le numéro d'un brief retiré reste, pour que celui d'un brief recréé ne retombe pas sur un numéro déjà vu.
//
// Lire, décider et écrire se font sous le verrou du dossier des briefs (`withBriefsLock`) : deux écritures en
// même temps (deux postes, le Pilote) passent l'une après l'autre, et la seconde voit le numéro de la première.
import { mkdirSync, readFileSync, renameSync, rmdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { isBriefPath, isSetName, writeAtomic } from "../../../../shared/src/ticket/brief-links.ts";

export const versionsPath = (store: string, set: string): string => join(store, ".forge", "versions", `${set}.json`);

/** Le brief d'un chemin du jeu : son premier segment (le fichier lui-même à la racine). */
export const entryOf = (path: string): string => path.split("/")[0]!;

export function readVersions(store: string, set: string): Record<string, number> {
  const file = versionsPath(store, set);
  if (!existsSync(file)) return Object.create(null) as Record<string, number>;
  const damaged = () => new ForgeError(`the brief versions of ${set} (.forge/versions/${set}.json) are damaged`);
  let v: unknown;
  try {
    v = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw damaged();
  }
  const entries = (v as { entries?: unknown })?.entries;
  if ((v as { version?: unknown })?.version !== 1 || typeof entries !== "object" || entries === null || Array.isArray(entries) ||
    !Object.entries(entries).every(([k, n]) => isBriefPath(k) && !k.includes("/") && Number.isSafeInteger(n) && (n as number) >= 0)) {
    throw damaged();
  }
  // Sans prototype : un brief nommé `constructor` ou `__proto__` n'est qu'un nom.
  return Object.assign(Object.create(null) as Record<string, number>, entries);
}

export function writeVersions(store: string, set: string, entries: Record<string, number>): void {
  if (!isSetName(set)) throw new ForgeError(`${set} is not a brief set name`);
  mkdirSync(join(store, ".forge", "versions"), { recursive: true });
  writeAtomic(versionsPath(store, set), `${JSON.stringify({ version: 1, entries }, null, 2)}\n`);
}

/** Monte de un le numéro de ces briefs ; rend les nouveaux. À appeler sous le verrou. */
export function bumpVersions(store: string, set: string, names: readonly string[]): Record<string, number> {
  const all = readVersions(store, set);
  const bumped: Record<string, number> = Object.create(null);
  for (const n of names) {
    all[n] = (all[n] ?? 0) + 1;
    bumped[n] = all[n]!;
  }
  if (names.length > 0) writeVersions(store, set, all);
  return bumped;
}

// Le verrou : un dossier que mkdir crée ou refuse d'un coup (comme celui de pushed.json). Tenu le temps d'un
// échange de dossiers, pas d'un déballage. Un verrou plus vieux que STALE_MS est celui d'un processus mort.
const STALE_MS = 60_000;
const WAIT_MS = 90_000;

export function withBriefsLock<T>(store: string, fn: () => T): T {
  mkdirSync(join(store, ".forge"), { recursive: true });
  const lock = join(store, ".forge", "briefs.lock");
  const start = Date.now();
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      try {
        if (Date.now() - statSync(lock).mtimeMs > STALE_MS) {
          // Reprise atomique : un seul des processus en attente réussit le rename.
          const gone = `${lock}.stale.${process.pid}`;
          renameSync(lock, gone);
          rmdirSync(gone);
        }
      } catch { /* le verrou vient d'être levé */ }
      if (Date.now() - start > WAIT_MS) throw new ForgeError(`the brief store is locked by another write: ${lock}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
  try {
    return fn();
  } finally {
    try { rmdirSync(lock); } catch { /* déjà repris */ }
  }
}
