// Un exécuteur écarté parce qu'il perd ses missions (T-183) : ce que l'orchestrateur et l'hôte se disent, à un seul endroit.
//
// - `redo` : l'orchestrateur a demandé de le refaire ; l'hôte le refait dès qu'il est libre (jamais pendant une mission, une CI ou
//   une pause) et il ne reçoit rien en attendant ;
// - `redone` : il a été refait pour cette raison et n'a pas encore fini une mission normalement : s'il perd la première, il est écarté
//   pour l'humain, sans nouvelle tentative ;
// - `human` : écarté pour l'humain, comme un exécuteur dont la préparation a échoué : aucune mission, jusqu'à `forge team remove` puis
//   `forge team converge`.
// Seul le canal de l'orchestrateur écrit un de ces états (verbe `aside`, un verbe du contrôle) ; la raison est un code de la liste fermée,
// jamais un texte d'agent.
export const ASIDE_STATES = ["redo", "redone", "human"] as const;
export type AsideState = (typeof ASIDE_STATES)[number];

export const ASIDE_ACTIONS = ["redo", "human"] as const;
export type AsideAction = (typeof ASIDE_ACTIONS)[number];
export const isAsideAction = (v: unknown): v is AsideAction => (ASIDE_ACTIONS as readonly unknown[]).includes(v);

// Pourquoi : deux pertes de suite, ou la première perte d'un exécuteur refait.
export const ASIDE_REASONS = ["lost-twice", "lost-after-redo"] as const;
export type AsideReason = (typeof ASIDE_REASONS)[number];
export const isAsideReason = (v: unknown): v is AsideReason => (ASIDE_REASONS as readonly unknown[]).includes(v);

// Ce que l'hôte a fait du verbe : `marked` (à refaire, l'exécuteur tient du travail ou l'hôte le refait tout à l'heure), `redone`,
// `human` (écarté pour l'humain), `unchanged` (rien à faire : déjà dans cet état).
export type AsideEffect = "marked" | "redone" | "human" | "unchanged";

// La capacité que l'hôte annonce (host/src/container-api/executor-aside.capabilities.ts), dans la réponse de `status` : l'orchestrateur
// n'envoie le verbe qu'à un hôte qui la porte, jamais en devinant son âge.
export const ASIDE_CAPABILITY = "executors.set-aside";

export const asideText = (reason: AsideReason): string =>
  reason === "lost-twice"
    ? "it lost two missions in a row: it gets no mission and the host redoes it"
    : "it lost the first mission it was given after being redone: it gets no mission until the human brings it back";

// Le contrôle de sortie, avant une mission (T-183) : l'hôte refuse l'assign avec cette phrase, que l'orchestrateur reconnaît ; elle ne
// reprend aucun texte venu de l'exécuteur.
export const EXIT_CHECK_FAILED = "exit check failed";
export const exitCheckFailed = (to: string, what: string): string => `${to}: ${EXIT_CHECK_FAILED}: ${what}`;
export const isExitCheckFailure = (text: string): boolean => / exit check failed: /.test(text);
