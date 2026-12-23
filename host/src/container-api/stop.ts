// « Arrêter une mission » (T-132) : l'exécuteur est marqué `user.forge.stopping`, la session est interrompue,
// une ligne fixe lui laisse 60 s, puis l'hôte tue la session et libère. Ce fichier tient ce qui ne dépend pas
// de missions.ts : la marque, la ligne, l'attente, et un seul suivi par exécuteur. Les décisions (marquer,
// libérer) se prennent sous `exclusive()` et le verrou des missions, dans missions.ts ; l'attente, elle, se fait
// hors de l'un et de l'autre.
//
// Seuls l'orchestrateur (sa socket) et la main de l'humain l'appellent. La ligne tapée est fixe : aucun texte
// d'une requête, d'un ticket ou d'un agent n'y entre ; la raison est un code d'une liste fermée.

import type { StopLoss } from "../../../shared/src/container-api/missions.ts";
import { WIP_MESSAGE } from "./stop-commit.ts";

// La marque, une clé de config de l'instance que l'hôte seul écrit : `{"at": <ISO>, "reason"?: <code>}`.
export const STOP_KEY = "user.forge.stopping";
export const STOP_WAIT_MS = 60_000;
export const STOP_POLL_MS = 2_000;
// T-135 : l'échéance d'ensemble de la fin d'un arrêt (tuer la session, commiter, copier), tenue sous la file et le verrou
// des missions. Chaque git a la sienne ; celle-ci borne leur somme : passée, plus aucun appel n'est lancé, c'est un échec
// comme les autres et l'exécuteur est libéré. Le sauvetage qui suit un échec (défaire ce qui reste, copier ce qui est
// commité) a la sienne, plus courte : le tout tient en moins de quatre minutes, la libération mise à part.
export const STOP_FINISH_MS = 150_000;
export const STOP_SALVAGE_MS = 60_000;

export const STOP_REASONS = ["cancelled", "paused", "changes", "priority"] as const;
export type StopReason = (typeof STOP_REASONS)[number];
export const isStopReason = (v: unknown): v is StopReason => typeof v === "string" && (STOP_REASONS as readonly string[]).includes(v);

export type Stopping = { at: string; reason?: StopReason };

// Absente : null. Abîmée (éditée à la main) : une marque d'il y a longtemps, que la reprise termine tout de suite.
export function readStop(value: string | undefined): Stopping | null {
  if (value === undefined || value.trim() === "") return null;
  try {
    const v = JSON.parse(value) as { at?: unknown; reason?: unknown };
    const at = typeof v.at === "string" && Number.isFinite(Date.parse(v.at)) ? new Date(v.at).toISOString() : new Date(0).toISOString();
    return { at, ...(isStopReason(v.reason) ? { reason: v.reason } : {}) };
  } catch {
    return { at: new Date(0).toISOString() };
  }
}

export const stopValue = (at: Date, reason?: StopReason): string => JSON.stringify({ at: at.toISOString(), ...(reason === undefined ? {} : { reason }) });

// Les outils dont on sait ce que fait `hc interrupt` (esc : il arrête le tour et la commande en cours) :
// Claude Code et Codex. OpenCode lance une mission par `opencode run`, sans écran ni tour à interrompre :
// il passe de la marque à la mort de la session, sans ligne.
export const INTERRUPTIBLE: readonly string[] = ["claude", "codex"];

const REASON_TEXT: Record<StopReason, string> = {
  cancelled: "The ticket was cancelled.",
  paused: "The ticket was paused.",
  changes: "A change was requested.",
  priority: "Another ticket takes this executor first.",
};

// La ligne tapée : une constante, plus la phrase fixe d'un code de la liste.
export function stopLine(reason?: StopReason): string {
  return `[forge] This mission is being stopped by forge: you have ${STOP_WAIT_MS / 1000} seconds. ` +
    `${reason === undefined ? "" : `${REASON_TEXT[reason]} `}Commit now what holds together, and start nothing new.`;
}

// Le compte rendu minimal et fixe, quand l'agent n'a rien rendu : aucun texte d'un agent, d'un ticket ou d'une requête.
export function minimalReport(kind: string, committed: boolean, lost?: StopLoss): string {
  const work = kind === "dev"
    ? committed ? `forge committed what was not committed, in a work-in-progress commit (${WIP_MESSAGE}).` : "Nothing was left uncommitted: forge made no commit."
    : "This kind of mission leaves no commit to keep.";
  const loss = lost === undefined ? "" : ` The uncommitted work could not be kept (${lost}): the next mission restarts from what was committed.`;
  return `This mission was interrupted by forge. ${work}${loss} The agent gave no interim report.`;
}

export type StopOps = {
  // La config de l'instance, relue à chaque regard.
  config(): Promise<Record<string, string>>;
  // Interrompre la session puis y taper la ligne (au mieux : un échec ne change pas l'échéance).
  interrupt(): Promise<void>;
  // La session n'existe plus (ou l'agent est sorti) : rien à attendre.
  sessionGone(): Promise<boolean>;
  // Étape 4 et suivantes, sous `exclusive()` et le verrou : tuer la session, libérer.
  finish(): Promise<void>;
  sleep(ms: number): Promise<void>;
  now(): number;
};

// Un seul suivi par exécuteur : un arrêt demandé deux fois n'en fait qu'un.
const tracked = new Map<string, Promise<void>>();

// `fresh` : l'arrêt vient d'être marqué (interrompre et taper la ligne) ; sinon c'est une reprise après un
// redémarrage, qui n'attend que ce qui reste du délai. Faux si un suivi existe déjà pour cet exécuteur.
export function trackStop(name: string, ops: StopOps, mark: Stopping, fresh: boolean, waitMs = STOP_WAIT_MS, pollMs = STOP_POLL_MS, onError: (e: unknown) => void = () => {}): boolean {
  if (tracked.has(name)) return false;
  const run = (async () => {
    if (fresh) await ops.interrupt().catch(onError);
    const end = Date.parse(mark.at) + waitMs;
    for (;;) {
      const left = end - ops.now();
      if (left <= 0) break;
      // Libérée ailleurs (le `release` d'un orchestrateur plus ancien, la main de l'humain, un `done`) : fini.
      if (readStop((await ops.config())[STOP_KEY]) === null) return;
      if (await ops.sessionGone()) break;
      await ops.sleep(Math.min(pollMs, left));
    }
    await ops.finish();
  })().catch(onError).finally(() => { tracked.delete(name); });
  tracked.set(name, run);
  return true;
}

export const isTracked = (name: string): boolean => tracked.has(name);
// Pour les tests : attend les suivis en cours.
export async function settleStops(): Promise<void> {
  while (tracked.size > 0) await Promise.all([...tracked.values()]);
}
