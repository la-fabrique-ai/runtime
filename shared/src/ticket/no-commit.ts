// T-144 : une sous-tâche de développement finie sans commit (`forge-team done --no-commit`), sans branche à livrer.
// Le connecteur n'apprend rien : la sous-tâche est `cancelled` (elle sort de sa pile, comme une sous-tâche sans objet) et
// une note `[forge no-commit] <sous-tâche>` garde la raison de l'agent, que la QA et le compte rendu de relecture lisent.
import type { Comment } from "./model.ts";
import { isSubtaskId } from "./model.ts";
import { isNothing, sectionsOf } from "./review.ts";

// Le titre fixe sous lequel le compte rendu donne la raison ; l'hôte ne juge pas la raison, seulement sa présence.
export const NO_COMMIT_TITLE = "No commit";
const NO_COMMIT_SECTION = "no commit";
const NO_COMMIT_MARK = /^\[forge no-commit\] (\S+)$/;
export const noCommitText = (subtask: string, reason: string): string => `[forge no-commit] ${subtask}\n\n${reason}`;

// La raison du compte rendu : le texte de la section `## No commit`, ou null quand le titre manque ou que la section est vide.
export function noCommitReasonOf(report: string | null): string | null {
  if (report === null) return null;
  const text = sectionsOf(report).find((s) => s.title === NO_COMMIT_SECTION)?.text ?? "";
  return text === "" || isNothing(text) ? null : text;
}

// Les sous-tâches finies sans commit, avec la raison (la dernière de chacune). Seul l'orchestrateur écrit la marque :
// la note d'un pair, du Pilote ou de l'humain ne parle pas pour un exécuteur.
export function noCommitsOf(comments: Comment[]): { subtask: string; reason: string }[] {
  const by = new Map<string, string>();
  for (const c of comments) {
    if (c.kind !== "note" || c.author === "pilot" || c.author === "peer" || c.author === "human") continue;
    const lines = c.text.split("\n");
    const m = NO_COMMIT_MARK.exec(lines[0] ?? "");
    if (m && isSubtaskId(m[1])) by.set(m[1], lines.slice(1).join("\n").trim());
  }
  return [...by].map(([subtask, reason]) => ({ subtask, reason }));
}
