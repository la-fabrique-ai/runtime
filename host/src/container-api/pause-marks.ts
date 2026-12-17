// Les deux marques de la pause d'un exécuteur (container-api/pause.ts), des clés
// de config de l'instance : l'hôte seul les écrit, un agent ne touche pas la
// config de son instance. Lues par l'API (status, assign, release), par
// converge, et par forge team status.
//
// `user.forge.drain` : la pause demandée, avec son propriétaire : l'instant en
// ISO (l'humain), ou `{"at":…,"by":"preview:<pid>@<boot_id>/<starttime>"}` (un preview). Un exécuteur
// marqué ne reçoit plus de mission ; il attend son repos pour s'arrêter.
// `user.forge.paused` : le JSON de la pause faite, `{"at":…,"session":<id>|null,"by":…}`.
// `by` dit qui l'a posée : `"human"` (elle ne se relance jamais seule), ou
// `"preview:<pid>@<boot_id>/<starttime>"` (le preview qui l'a posée : quand il n'existe plus, l'hôte
// relance l'exécuteur, voir pause.ts).
// Le container est arrêté, pas supprimé : son disque garde le clone, la
// mission et la conversation de l'agent, dont `session` est l'id (Claude Code
// seulement), reprise par `forge team resume`.
export const DRAIN_KEY = "user.forge.drain";
export const PAUSED_KEY = "user.forge.paused";

// Le propriétaire d'une pause. Une marque sans propriétaire lisible (éditée à la main, d'avant T-30) est celle de l'humain :
// jamais relancée seule.
export type PauseOwner = { by: "human" } | { by: "preview"; pid: number; identity?: string };
export type Paused = { at: string; session: string | null } & PauseOwner;

// Une date relue est toujours un ISO canonique : jamais un texte libre qu'une marque éditée à la main ferait passer dans une ligne d'état.
const isoOf = (v: unknown): string => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : new Date(0).toISOString());

// `preview:<pid>` ou `preview:<pid>@<boot_id>/<starttime>` : l'identité de démarrage du preview, qui distingue son pid d'un pid réutilisé.
export const ownerText = (o: PauseOwner): string => (o.by === "human" ? "human" : `preview:${o.pid}${o.identity === undefined ? "" : `@${o.identity.replace(" ", "/")}`}`);

export function readOwner(value: unknown): PauseOwner {
  const m = typeof value === "string" ? /^preview:([1-9]\d{0,9})(?:@([0-9a-f-]{36})\/(\d+))?$/.exec(value) : null;
  return m === null ? { by: "human" } : { by: "preview", pid: Number(m[1]), ...(m[2] === undefined ? {} : { identity: `${m[2]} ${m[3]}` }) };
}

// La marque d'attente : un ISO (l'humain), ou le JSON d'un preview. Absente : null.
export function readDrain(value: string | undefined): ({ at: string } & PauseOwner) | null {
  if (value === undefined || value === "") return null;
  if (value.startsWith("{")) {
    try {
      const v = JSON.parse(value) as { at?: unknown; by?: unknown };
      return { at: isoOf(v.at), ...readOwner(v.by) };
    } catch { /* abîmée : celle de l'humain */ }
  }
  return { at: isoOf(value), by: "human" };
}

export function drainValue(at: string, owner: PauseOwner): string {
  return owner.by === "human" ? at : JSON.stringify({ at, by: ownerText(owner) });
}

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

// Absente : null. Abîmée (éditée à la main) : une pause sans conversation à
// reprendre, jamais un id qui deviendrait un argument de claude sans être un UUID.
export function readPaused(value: string | undefined): Paused | null {
  if (value === undefined || value === "") return null;
  try {
    const v = JSON.parse(value) as { at?: unknown; session?: unknown; by?: unknown };
    const at = isoOf(v.at);
    const session = typeof v.session === "string" && UUID.test(v.session) ? v.session : null;
    return { at, session, ...readOwner(v.by) };
  } catch {
    return { at: new Date(0).toISOString(), session: null, by: "human" };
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

// Ce que converge fait d'un exécuteur marqué, d'après la règle de provision.ts : seul un exécuteur arrêté et marqué est
// « en pause » (laissé tel quel). Qui tourne avec une marque de pause faite est un état incohérent : `inconsistent`, dit
// et non sauté. Qui tourne avec une marque d'attente seule converge comme les autres.
export function convergeStance(config: Record<string, string> | undefined, status: string | undefined): "paused" | "inconsistent" | "free" {
  if (!pauseMarked(config)) return "free";
  if (status === "Stopped") return "paused";
  return readPaused(config?.[PAUSED_KEY]) !== null ? "inconsistent" : "free";
}
