// La pause faite d'un exécuteur (T-223), ce que l'hôte dit à l'orchestrateur dans la réponse d'état : un fait de forme fermée, sans aucun texte libre.
//
// La marque `user.forge.paused` est écrite par l'hôte seul ; l'orchestrateur n'a aucun verbe de pause, il lit ce fait. Il n'existe que pour une pause
// faite : ni pour une pause seulement demandée (`user.forge.drain`), ni pour l'arrêt d'une mission, que `session: "paused"` dit déjà sans être elle.
// L'orchestrateur le demande (`pause` de la lecture d'état) à un hôte qui annonce PAUSE_STATE_CAPABILITY, jamais en devinant son âge : un orchestrateur
// plus ancien ne reçoit aucun champ de plus (sa lecture est stricte).
export type ExecutorPause = { by: "human" | "preview"; since: string };

// La capacité que l'hôte annonce (host/src/container-api/pause-state.capabilities.ts), dans la réponse de `status` et dans `hello`.
export const PAUSE_STATE_CAPABILITY = "executors.pause-state";

export const isExecutorPause = (v: unknown): v is ExecutorPause => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return Object.keys(o).length === 2 && (o.by === "human" || o.by === "preview")
    && typeof o.since === "string" && Number.isFinite(Date.parse(o.since)) && new Date(o.since).toISOString() === o.since;
};
