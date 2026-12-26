// T-190 : le statut où un ticket relu retourne, déduit du ticket (rien n'en garde l'état d'avant) : `pr-review` quand il a été livré
// (une note de livraison, et une pull request sur chaque sous-tâche d'implémentation vivante qui n'est pas déjà fusionnée), sinon
// `human-review`. Une sous-tâche de résolution qui porte des commits par-dessus la pile n'a pas encore de pull request : le ticket
// revient alors à l'humain, qui livre la pull request de plus.
import type { Comment, Subtask } from "./model.ts";
import { live } from "./model.ts";
import { shippedOnce } from "./waiting.ts";

export function reviewStatusOf(subtasks: Subtask[], comments: Comment[], merged: Set<string>): "human-review" | "pr-review" {
  if (!shippedOnce(comments)) return "human-review";
  // Un correctif qui n'a pas encore de pull request (écrit après la livraison) est du travail à livrer : le ticket revient à l'humain.
  const open = live(subtasks).filter((s) => !merged.has(s.id));
  return open.some((s) => s.kind === "implementation") && open.every((s) => s.pr !== null) ? "pr-review" : "human-review";
}
