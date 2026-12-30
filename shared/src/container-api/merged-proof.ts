// « Cette branche est-elle fusionnée dans sa base ? » (T-220) : ce que l'hôte et l'orchestrateur se disent, à un seul endroit.
//
// Une seule épreuve répond, sur l'hôte (host/src/services/git/replay.ts, `proveInBase`), à trois valeurs : fusionnée, non, pas prouvé.
// Le verbe `replace` avec `check` les rend comme `no-object` (fusionnée), `not-merged` (non) et `unproven` (pas prouvé, avec sa raison)
// seulement à une demande qui porte `proof` : un orchestrateur plus ancien n'envoie jamais `proof` et reçoit l'ancienne forme (son décodeur
// refuse toute clé inconnue). L'orchestrateur ne l'envoie qu'à un hôte qui annonce MERGED_PROOF_CAPABILITY, jamais en devinant son âge.

// La capacité que l'hôte annonce dans sa réponse d'état : la demande `proof` du verbe `replace` et les deux formes de réponse qu'elle fait rendre.
export const MERGED_PROOF_CAPABILITY = "replace.merged-proof";

// Pourquoi une branche n'est ni fusionnée ni « non » : la liste est fermée.
// Les trois dernières (T-239) ne se rendent qu'à une demande qui porte `pr` ou `linked` (PR_MERGED_CAPABILITY).
export const UNPROVEN_REASONS = [
  "mirror-stale", "no-common-ancestor", "conflict", "no-own-commit", "no-start-base", "over-limit", "git-error",
  "merge-not-in-mirror", "pr-tip-not-in-mirror", "pr-not-read",
] as const;
export type UnprovenReason = (typeof UNPROVEN_REASONS)[number];
export const isUnprovenReason = (v: unknown): v is UnprovenReason => typeof v === "string" && (UNPROVEN_REASONS as readonly string[]).includes(v);

// Les deux formes que la demande `proof` ajoute à la réponse de `replace` avec `check`.
// `not-merged` : la base ne contient pas ce changement ; `teamAhead` : le miroir d'origine porte la branche et l'équipe porte des commits que lui n'a pas.
export type NotMerged = { kind: "not-merged"; onto: string; teamAhead: boolean };
export type Unproven = { kind: "unproven"; reason: UnprovenReason; detail: string; onto?: string };

// T-239 : « fusionnée » se lit sur la pull request que forge a ouverte. Le poste a lu GitHub ; l'hôte ne le croit pas sur parole et refait deux
// contrôles dans ses miroirs. Elle se demande par le verbe `replace` avec `check` et `pr` ({base, merge, tip} : la branche où la pull request
// est entrée, le commit de fusion, le sommet de sa branche à la fusion ; ni numéro ni dépôt GitHub n'arrivent à l'hôte). Une demande qui
// ajoute `linked` (sans `pr`) garde l'épreuve par l'arbre mais ne fait jamais dire « pas fusionné » ni « conflit » : un lien existe, la
// pull request n'est pas encore lue (`unproven`, raison `pr-not-read`). Un orchestrateur n'envoie ni l'un ni l'autre sans cette capacité :
// l'hôte d'avant refuserait la clé, et le décodeur du contrôle refuse toute forme qu'il ne connaît pas.
export const PR_MERGED_CAPABILITY = "replace.pr-merged";
// Les identifiants courts du travail non livré : au plus autant, de PR_LEFTOVER_ID_LENGTH chiffres ; jamais le texte d'un commit.
export const PR_LEFTOVER_IDS_MAX = 10;
export const PR_LEFTOVER_ID_LENGTH = 12;
// `pr-merged` : les deux contrôles passent. `leftover` : les commits de l'équipe que la pull request n'avait pas à sa fusion (0 : rien ne
// reste). `pr-other-base` : la pull request est entrée dans `base`, pas dans la base du ticket (`onto`, sans `origin/`).
export type PrMerged = { kind: "pr-merged"; onto: string; leftover: { count: number; ids: string[] } };
export type PrOtherBase = { kind: "pr-other-base"; base: string; onto: string };
