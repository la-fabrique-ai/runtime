// « Cette branche est-elle fusionnée dans sa base ? » (T-220) : ce que l'hôte et l'orchestrateur se disent, à un seul endroit.
//
// Une seule épreuve répond, sur l'hôte (host/src/services/git/replay.ts, `proveInBase`), à trois valeurs : fusionnée, non, pas prouvé.
// Le verbe `replace` avec `check` les rend comme `no-object` (fusionnée), `not-merged` (non) et `unproven` (pas prouvé, avec sa raison)
// seulement à une demande qui porte `proof` : un orchestrateur plus ancien n'envoie jamais `proof` et reçoit l'ancienne forme (son décodeur
// refuse toute clé inconnue). L'orchestrateur ne l'envoie qu'à un hôte qui annonce MERGED_PROOF_CAPABILITY, jamais en devinant son âge.

// La capacité que l'hôte annonce dans sa réponse d'état : la demande `proof` du verbe `replace` et les deux formes de réponse qu'elle fait rendre.
export const MERGED_PROOF_CAPABILITY = "replace.merged-proof";

// Pourquoi une branche n'est ni fusionnée ni « non » : la liste est fermée.
export const UNPROVEN_REASONS = [
  "mirror-stale", "no-common-ancestor", "conflict", "no-own-commit", "no-start-base", "over-limit", "git-error",
] as const;
export type UnprovenReason = (typeof UNPROVEN_REASONS)[number];
export const isUnprovenReason = (v: unknown): v is UnprovenReason => typeof v === "string" && (UNPROVEN_REASONS as readonly string[]).includes(v);

// Les deux formes que la demande `proof` ajoute à la réponse de `replace` avec `check`.
// `not-merged` : la base ne contient pas ce changement ; `teamAhead` : le miroir d'origine porte la branche et l'équipe porte des commits que lui n'a pas.
export type NotMerged = { kind: "not-merged"; onto: string; teamAhead: boolean };
export type Unproven = { kind: "unproven"; reason: UnprovenReason; detail: string; onto?: string };
