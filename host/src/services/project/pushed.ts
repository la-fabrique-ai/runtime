// Les dépôts de niveau 2 : le miroir d'origine est poussé par la machine de l'humain, que l'hôte note
// (`pushed.json`, à côté de bases.json) et dit à qui le demande (`forge team repositories`). Un tel dépôt
// n'est jamais lu par l'hôte : ses rafraîchissements ne tentent ni GitHub, ni l'agent transmis.
// La note ne contient aucun secret : la date d'entrée au niveau 2 et celle de la dernière poussée reçue.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { mirrorsDir } from "../config/paths.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";

export type PushedNote = { since: string; pushedAt: string | null };

const notePath = () => join(mirrorsDir(), "pushed.json");

function readNotes(): Record<string, PushedNote> {
  if (!existsSync(notePath())) return {};
  try {
    const v = JSON.parse(readFileSync(notePath(), "utf8")) as { version?: unknown; repositories?: unknown };
    if (v.version !== 1 || typeof v.repositories !== "object" || v.repositories === null) return {};
    const out: Record<string, PushedNote> = {};
    for (const [name, n] of Object.entries(v.repositories as Record<string, Partial<PushedNote>>)) {
      if (typeof n?.since === "string") out[name] = { since: n.since, pushedAt: typeof n.pushedAt === "string" ? n.pushedAt : null };
    }
    return out;
  } catch {
    return {};
  }
}

function writeNotes(repositories: Record<string, PushedNote>): void {
  mkdirSync(mirrorsDir(), { recursive: true });
  const tmp = `${notePath()}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: 1, repositories }, null, 2) + "\n");
  renameSync(tmp, notePath());
}

// Lire puis réécrire la note se fait sous un verrou (un dossier, que mkdir crée ou refuse d'un coup) : deux
// commandes de l'hôte en même temps (deux `pack`, un `end`) ne perdent ainsi aucune date. Un verrou plus vieux
// que STALE_MS est celui d'un processus mort ou bloqué : il est repris. Le porteur laisse son jeton dans le
// verrou et ne retire que le sien : un porteur bloqué, dont le verrou a été repris, ne retire pas celui du suivant.
const LOCK_STALE_MS = 10_000;
const LOCK_WAIT_MS = 15_000;
const TOKEN = "owner";

// `waitMs` : combien attendre un verrou tenu ; 0 : ne pas attendre (ForgeError aussitôt).
export function withLock<T>(fn: () => T, waitMs = LOCK_WAIT_MS): T {
  mkdirSync(mirrorsDir(), { recursive: true });
  const lock = `${notePath()}.lock`;
  const mine = randomUUID();
  const start = Date.now();
  for (;;) {
    try {
      mkdirSync(lock);
      // Le jeton se pose aussitôt ; un verrou sans jeton, vu par un autre, n'est jamais retiré par lui (il attend
      // que le verrou vieillisse).
      writeFileSync(join(lock, TOKEN), mine);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      try {
        if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) {
          // Reprise atomique : un seul des processus en attente réussit le rename.
          const gone = `${lock}.stale.${process.pid}`;
          renameSync(lock, gone);
          rmSync(gone, { recursive: true, force: true });
        }
      } catch { /* le verrou vient d'être levé */ }
      if (Date.now() - start >= waitMs) throw new ForgeError(`pushed.json is locked: ${lock}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
  try {
    return fn();
  } finally {
    try {
      // Le verrou n'est plus le mien (repris après STALE_MS) : il appartient au suivant, qui le retire lui-même.
      if (readFileSync(join(lock, TOKEN), "utf8") === mine) rmSync(lock, { recursive: true, force: true });
    } catch { /* déjà repris */ }
  }
}

// Un dépôt n'est de niveau 2 que sans clé de déploiement (le niveau 1 l'emporte) et sans LFS (les objets
// LFS ne passent pas par une poussée de git : il reste aux niveaux 1 et 3). Une note devenue fausse
// (une clé ajoutée, `lfs` allumé) ne compte plus : l'hôte relit alors le dépôt lui-même.
export function eligibleForPush(p: ProjectConfig, name: string): boolean {
  const r = p.repositories[name];
  return r !== undefined && r.deployKey === null && !r.lfs;
}

// Une note devenue fausse est effacée, pas seulement ignorée : sans cela, une clé de déploiement retirée
// ferait revenir la note avec son ancienne date.
export function pushedNote(p: ProjectConfig, name: string): PushedNote | null {
  if (eligibleForPush(p, name)) return readNotes()[name] ?? null;
  // Un dépôt absent du projet garde sa note : seul un dépôt connu, devenu inéligible, la perd.
  // Un verbe de lecture n'attend jamais un verrou pour cela : le nettoyage se refait à la lecture suivante.
  if (p.repositories[name] !== undefined && readNotes()[name] !== undefined) {
    try { unmarkPushed(name, 0); } catch (e) { if (!(e instanceof ForgeError)) throw e; }
  }
  return null;
}

export const isPushed = (p: ProjectConfig, name: string): boolean => pushedNote(p, name) !== null;

export function markPushed(name: string, now: Date): void {
  withLock(() => {
    const notes = readNotes();
    writeNotes({ ...notes, [name]: { since: notes[name]?.since ?? now.toISOString(), pushedAt: notes[name]?.pushedAt ?? null } });
  });
}

export function markPushReceived(name: string, now: Date): void {
  withLock(() => {
    const notes = readNotes();
    writeNotes({ ...notes, [name]: { since: notes[name]?.since ?? now.toISOString(), pushedAt: now.toISOString() } });
  });
}

export function unmarkPushed(name: string, waitMs?: number): void {
  withLock(() => {
    const { [name]: _gone, ...rest } = readNotes();
    writeNotes(rest);
  }, waitMs);
}
