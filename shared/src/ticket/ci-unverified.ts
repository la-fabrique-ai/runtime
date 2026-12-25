// Pourquoi une branche d'une pile n'a pas été vérifiée seule (T-174), dit d'une seule façon : le compte rendu de relecture,
// `forge ship` et `forge project` reprennent cette source, trois phrases à eux finiraient par se contredire.
// L'état d'une branche, lui, ne vient que de l'hôte (les notes de CI de l'orchestrateur, `ci-notes.ts`), jamais d'un agent.

// Une liste fermée. `red` n'est pas une non-vérification : la branche a été vérifiée, et elle échoue ; `forge ship` la nomme
// avec les autres. `other-tip` : le résultat de l'hôte est celui d'un autre commit que la pointe d'aujourd'hui.
export const NOT_VERIFIED_REASONS = ["no-setting", "base-red", "base-unverified", "timeout", "breakdown", "not-run", "other-tip", "red"] as const;
export type NotVerifiedReason = (typeof NOT_VERIFIED_REASONS)[number];
export const isNotVerifiedReason = (v: unknown): v is NotVerifiedReason => (NOT_VERIFIED_REASONS as readonly unknown[]).includes(v);

// L'état d'une branche, tel que l'hôte le lit dans le ticket.
export type BranchCi = { branch: string; state: "green" | "red" | "unverified"; tip: string | null; reason: NotVerifiedReason | null };

const WHY: Record<NotVerifiedReason, string> = {
  "no-setting": "not checked alone: the repository declares no CI command (forge project)",
  "base-red": "not checked alone: the repository's CI command is red on the ticket's base",
  "base-unverified": "not checked alone: the repository's CI command could not be run on the ticket's base",
  timeout: "not checked alone: the repository's CI command ran out of time",
  breakdown: "not checked alone: the check broke down (the executor or the host failed)",
  "not-run": "not checked alone: the host did not run the repository's CI command, or does not say",
  "other-tip": "not verified on the current tip: the host's result is for another commit",
  red: "red: the repository's CI command fails on it",
};
const SHOWN = 8;

// Une ligne pour des branches de même raison ; sans branche nommée, elle parle de toute la pile.
export function notVerifiedLine(reason: NotVerifiedReason, branches: string[]): string {
  const who = branches.length === 0 ? "The stack's branches" : branches.length > SHOWN ? `${branches.slice(0, SHOWN).join(", ")} and ${branches.length - SHOWN} more` : branches.join(", ");
  return `${who} — ${WHY[reason]}.`;
}

// Une ligne par raison, pas une par branche.
export function notVerifiedLines(items: { branch: string; reason: NotVerifiedReason }[]): string[] {
  const by = new Map<NotVerifiedReason, string[]>();
  for (const i of items) by.set(i.reason, [...(by.get(i.reason) ?? []), i.branch]);
  return [...by].map(([reason, names]) => notVerifiedLine(reason, names));
}
