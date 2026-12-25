// La note « le Pilote est à relancer » (T-167) et l'heure de son dernier démarrage frais. Deux fichiers du dossier de données de
// l'API, que seuls l'hôte (la mise à jour, un démarrage de session) et un geste de l'humain (`dropPilotRestartNote`, par le
// protocole) écrivent : aucun verbe du contrôle ni d'un exécuteur n'y touche, et ce dossier n'est monté dans aucun container.
// Le contenu est fermé : une raison d'un mot fixe et une date ; aucun texte d'agent n'y entre.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { apiDataDir } from "../config/paths.ts";

// L'unique raison d'aujourd'hui ; toute autre valeur lue d'un fichier se lit comme elle.
export const STALE_REASON = "instructions-changed";
// Passé ce délai depuis la note, les lectures disent « depuis » ; rien n'est forcé, jamais.
export const STALE_OVERDUE_MS = 60 * 60_000;

const NOTE = "pilot-instructions-stale";
const LAST = "pilot-last-fresh";
const file = (name: string): string => join(apiDataDir(), name);

export type PilotRestartReading = {
  // Absent : rien à relancer. `at` : la date écrite par l'hôte, null pour la note vide d'un hôte d'avant (date inconnue) ;
  // `since` : présent seulement passé le délai (la date de la note, ou de son fichier à défaut).
  pending?: { reason: typeof STALE_REASON; at: string | null; since?: string };
  // L'instant du dernier démarrage frais noté par l'hôte.
  last?: string;
};

const isoOrNull = (v: unknown): string | null => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null);

export const pilotInstructionsStale = (): boolean => existsSync(file(NOTE));

// Un seul fichier : une mise à jour qui renonce de nouveau ne l'empile pas, et ne repousse pas la date de la première.
export function markPilotInstructionsStale(now: number = Date.now()): void {
  if (existsSync(file(NOTE))) return;
  mkdirSync(apiDataDir(), { recursive: true });
  writeFileSync(file(NOTE), JSON.stringify({ reason: STALE_REASON, at: new Date(now).toISOString() }));
}

// Le geste « ne pas relancer » de l'humain : retire la note, sans toucher à la session. Vrai si elle y était.
export function dropPilotRestartNote(): boolean {
  const had = existsSync(file(NOTE));
  rmSync(file(NOTE), { force: true });
  return had;
}

// Un démarrage frais, par toute voie : l'heure est notée, la note s'efface.
export function noteFreshStart(now: number = Date.now()): void {
  mkdirSync(apiDataDir(), { recursive: true });
  writeFileSync(file(LAST), new Date(now).toISOString());
  rmSync(file(NOTE), { force: true });
}

export function pilotRestartReading(now: number = Date.now()): PilotRestartReading | undefined {
  const out: PilotRestartReading = {};
  if (existsSync(file(NOTE))) {
    let at: string | null = null;
    try { at = isoOrNull((JSON.parse(readFileSync(file(NOTE), "utf8")) as { at?: unknown }).at); } catch { /* le fichier vide d'un hôte d'avant */ }
    let dated = at;
    try { dated ??= statSync(file(NOTE)).mtime.toISOString(); } catch { /* retiré entre-temps */ }
    const overdue = dated !== null && now - Date.parse(dated) >= STALE_OVERDUE_MS;
    out.pending = { reason: STALE_REASON, at, ...(overdue && dated !== null ? { since: dated } : {}) };
  }
  try {
    const last = isoOrNull(readFileSync(file(LAST), "utf8"));
    if (last !== null) out.last = last;
  } catch { /* jamais noté */ }
  return out.pending === undefined && out.last === undefined ? undefined : out;
}
