// T-190 : le statut où un ticket relu retourne, déduit du ticket (rien n'en garde l'état d'avant) : `pr-review` quand il a été livré
// (une note de livraison, et une pull request sur chaque sous-tâche d'implémentation vivante qui n'est pas déjà fusionnée), sinon
// `human-review`. Une sous-tâche de résolution qui porte des commits par-dessus la pile n'a pas encore de pull request : le ticket
// revient alors à l'humain, qui livre la pull request de plus.
import type { Comment, Subtask } from "./model.ts";
import { live } from "./model.ts";
import { shippedOnce } from "./waiting.ts";
import { VERDICT_AUTHOR } from "./verdicts.ts";

// T-199 : une pile replacée (réécrite ou rejouée) après la dernière livraison : ses pull requests ouvertes portent encore l'ancienne
// pile. La marque se lit dans les commentaires : une note de replacement (`[forge rebase]`, ou `[forge replay] … replayed by the
// program on`) plus récente que la dernière note `[forge ship]`. « already stands on » ne réécrit rien : il ne pose pas la marque.
// Un envoi à un agent venu de l'ancienne règle (« no conflict in text ») que la sortie du replacement retire : la branche n'a pas bougé.
const isAgentNote = (line: string): boolean => line.startsWith("[forge rebase] ") && !line.includes("(no conflict in text)");

type Note = { author: string; kind: string; text: string };
export function replacedAfterShip(comments: readonly Note[]): boolean {
  const first = (c: Note): string => (c.author === VERDICT_AUTHOR && c.kind === "note" ? c.text.split("\n", 1)[0] ?? "" : "");
  const shipped = comments.reduce((n, c, i) => (first(c).startsWith("[forge ship] ") ? i : n), -1);
  if (shipped < 0) return false;
  return comments.some((c, i) => i > shipped && (isAgentNote(first(c)) || /^\[forge replay\] \S+ replayed by the program on /.test(first(c))));
}

export const RESHIP_LINE = (ticket: string): string => `to ship again: replaced after a conflict with main; \`forge ship ${ticket}\` updates the same pull requests`;
export const REPLACING_LINE = "replacement after a conflict with main";

export function reviewStatusOf(subtasks: Subtask[], comments: Comment[], merged: Set<string>): "human-review" | "pr-review" {
  if (!shippedOnce(comments)) return "human-review";
  // T-199 : la pile replacée après la livraison revient à l'humain, qui relivre (la raison d'état est la même que celle d'un correctif).
  if (replacedAfterShip(comments)) return "human-review";
  // Un correctif qui n'a pas encore de pull request (écrit après la livraison) est du travail à livrer : le ticket revient à l'humain.
  const open = live(subtasks).filter((s) => !merged.has(s.id));
  return open.some((s) => s.kind === "implementation") && open.every((s) => s.pr !== null) ? "pr-review" : "human-review";
}
