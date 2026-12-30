// Le brouillon de brief que le Pilote écrit (T-262) : ce que l'orchestrateur et l'hôte se disent, à un seul endroit.
// Un brouillon n'est pas un brief : l'hôte le range sous `.forge/drafts/<identifiant>/`, et seul l'humain le dépose ou le supprime.

// La capacité que l'hôte annonce (host/src/container-api/pilot-drafts.capabilities.ts), dans la réponse de `status` : l'orchestrateur
// n'envoie les verbes du brouillon qu'à un hôte qui la porte, jamais en devinant son âge.
export const PILOT_DRAFTS_CAPABILITY = "briefs.pilot-drafts";

// L'identifiant d'un brouillon : tiré par l'hôte (un UUID). Le Pilote ne donne jamais un nom ni un chemin, seulement un
// identifiant que l'hôte lui a rendu, validé par sa forme.
const DRAFT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isDraftId = (v: unknown): v is string => typeof v === "string" && DRAFT_ID.test(v);

// Les états qu'un brouillon prend (spec T-262, point 2) ; `deposited` et `deleted` sont des fins : il n'existe plus.
export const DRAFT_STATES = ["writing", "asking", "ready"] as const;
export type DraftState = (typeof DRAFT_STATES)[number];
// Ce que le Pilote peut dire d'un brouillon qu'il a écrit : qu'il attend une réponse, ou qu'il a fini.
export type DraftMark = "asking" | "ready";

// Ce que l'hôte rend au Pilote d'un brouillon : jamais son texte.
export type DraftStamp = { id: string; revision: number; state: DraftState };
