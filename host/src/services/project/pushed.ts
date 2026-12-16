// Les dépôts de niveau 2 : le miroir d'origine est poussé par la machine de l'humain, que l'hôte note
// (`pushed.json`, à côté de bases.json) et dit à qui le demande (`forge team repositories`). Un tel dépôt
// n'est jamais lu par l'hôte : ses rafraîchissements ne tentent ni GitHub, ni l'agent transmis.
// La note ne contient aucun secret : la date d'entrée au niveau 2 et celle de la dernière poussée reçue.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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

// Un dépôt n'est de niveau 2 que sans clé de déploiement (le niveau 1 l'emporte) et sans LFS (les objets
// LFS ne passent pas par une poussée de git : il reste aux niveaux 1 et 3). Une note devenue fausse
// (une clé ajoutée, `lfs` allumé) ne compte plus : l'hôte relit alors le dépôt lui-même.
export function eligibleForPush(p: ProjectConfig, name: string): boolean {
  const r = p.repositories[name];
  return r !== undefined && r.deployKey === null && !r.lfs;
}

export function pushedNote(p: ProjectConfig, name: string): PushedNote | null {
  return eligibleForPush(p, name) ? readNotes()[name] ?? null : null;
}

export const isPushed = (p: ProjectConfig, name: string): boolean => pushedNote(p, name) !== null;

export function markPushed(name: string, now: Date): void {
  const notes = readNotes();
  writeNotes({ ...notes, [name]: { since: notes[name]?.since ?? now.toISOString(), pushedAt: notes[name]?.pushedAt ?? null } });
}

export function markPushReceived(name: string, now: Date): void {
  const notes = readNotes();
  writeNotes({ ...notes, [name]: { since: notes[name]?.since ?? now.toISOString(), pushedAt: now.toISOString() } });
}

export function unmarkPushed(name: string): void {
  const { [name]: _gone, ...rest } = readNotes();
  writeNotes(rest);
}
