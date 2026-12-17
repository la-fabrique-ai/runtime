// Les deux marques de la pause d'un exécuteur (container-api/pause.ts), des clés
// de config de l'instance : l'hôte seul les écrit, un agent ne touche pas la
// config de son instance. Lues par l'API (status, assign, release), par
// converge, et par forge team status.
//
// `user.forge.drain` : l'instant où l'humain a demandé la pause. Un exécuteur
// marqué ne reçoit plus de mission ; il attend son repos pour s'arrêter.
// `user.forge.paused` : le JSON de la pause faite, `{"at":…,"session":<id>|null}`.
// Le container est arrêté, pas supprimé : son disque garde le clone, la
// mission et la conversation de l'agent, dont `session` est l'id (Claude Code
// seulement), reprise par `forge team resume`.
export const DRAIN_KEY = "user.forge.drain";
export const PAUSED_KEY = "user.forge.paused";

export type Paused = { at: string; session: string | null };

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

// Absente : null. Abîmée (éditée à la main) : une pause sans conversation à
// reprendre, jamais un id qui deviendrait un argument de claude sans être un UUID.
export function readPaused(value: string | undefined): Paused | null {
  if (value === undefined || value === "") return null;
  try {
    const v = JSON.parse(value) as { at?: unknown; session?: unknown };
    const at = typeof v.at === "string" && Number.isFinite(Date.parse(v.at)) ? v.at : new Date(0).toISOString();
    const session = typeof v.session === "string" && UUID.test(v.session) ? v.session : null;
    return { at, session };
  } catch {
    return { at: new Date(0).toISOString(), session: null };
  }
}

// Un exécuteur en pause, ou en passe de l'être sans rien qui avance : aucune
// mission ne lui va. Celui qui tient encore sa mission et tourne garde son vrai
// état de session : son `done` doit encore arriver à l'orchestrateur.
export function pausedFor(config: Record<string, string> | undefined, holds: boolean, running: boolean): boolean {
  if (readPaused(config?.[PAUSED_KEY]) !== null) return true;
  const draining = (config?.[DRAIN_KEY] ?? "") !== "";
  return draining && (!holds || !running);
}

// La pause demandée ou faite : un assign est refusé, une reprise comprise.
export function pauseMarked(config: Record<string, string> | undefined): boolean {
  return (config?.[DRAIN_KEY] ?? "") !== "" || (config?.[PAUSED_KEY] ?? "") !== "";
}

// Posée par la copie du travail vers le miroir d'équipe (missions.ts) dans l'environnement de git, que
// `forge upload-pack` lit : l'appel vient de l'hôte, non d'un `git fetch` de l'humain (seule exception
// permise : l'humain qui demande ses commits peut démarrer un exécuteur en pause).
export const FROM_HOST_ENV = "FORGE_UPLOAD_PACK_FROM_HOST";
