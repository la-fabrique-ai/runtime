// T-154 : la sous-tâche de résolution d'un replacement. Quand un agent a replacé une branche (un conflit de lignes, ou une base qui
// a touché des fichiers de la pile), l'orchestrateur crée, jamais l'agent, une sous-tâche du ticket qui porte son compte rendu et,
// quand l'agent a mis des commits par-dessus la pile, la branche de ces commits (une pull request de plus en haut).
//
// Le connecteur n'apprend rien : c'est une sous-tâche `implementation` (jamais un genre neuf : une console plus ancienne refuse un
// genre qui n'est ni `implementation` ni `fix`), marquée par la première ligne de son texte. La marque est écrite avec la création :
// il n'y a pas d'instant où la sous-tâche existe sans elle. Une console plus ancienne la lit comme une sous-tâche ordinaire.
// Sans commit par-dessus, elle est rangée annulée avec la note `[forge no-commit]` (no-commit.ts), comme une sous-tâche finie
// sans commit : son compte rendu arrive quand même aux missions suivantes, à la QA et au compte rendu de relecture.
import type { Subtask } from "./model.ts";
import { isSubtaskId } from "./model.ts";

const MARK = /^\[forge resolution\] replaced (\S+) event (\d+)$/;

export const resolutionMark = (replaced: string, event: number): string => `[forge resolution] replaced ${replaced} event ${event}`;

export const resolutionTitle = (replaced: string): string => `Resolution of the replacement of ${replaced}`;

// Le texte de la sous-tâche : la marque, puis ce que forge sait (jamais un mot de l'agent).
export function resolutionText(a: { replaced: string; branch: string; event: number; onTop: number }): string {
  return `${resolutionMark(a.replaced, a.event)}\n\n` +
    `Created by forge, not by an agent, when an agent replaced ${a.branch} after the base moved. ` +
    `The agent's report is kept under this sub-task. ` +
    (a.onTop > 0
      ? `${a.onTop} commit${a.onTop === 1 ? "" : "s"} on top of the stack, written for what the move of the base asked, ${a.onTop === 1 ? "is" : "are"} the branch of this sub-task: a pull request of its own at the top.\n`
      : `The agent added no commit on top: this sub-task has no branch to ship.\n`);
}

export type Resolution = { subtask: string; replaced: string; event: number };

// La marque d'une sous-tâche de résolution, ou null.
// Le titre est aussi celui que forge écrit : le texte d'un défaut de QA (un texte d'agent) devient le texte d'une sous-tâche
// d'implémentation sous un titre de forge (`Fix of …`) ; qu'il commence par la marque n'en fait pas une résolution.
export function resolutionOf(s: Pick<Subtask, "id" | "kind" | "text" | "title">): Resolution | null {
  if (s.kind !== "implementation") return null;
  const m = MARK.exec(s.text.split("\n", 1)[0] ?? "");
  if (m === null || !isSubtaskId(m[1]) || s.title !== resolutionTitle(m[1])) return null;
  return { subtask: s.id, replaced: m[1], event: Number(m[2]) };
}

export const isResolution = (s: Pick<Subtask, "id" | "kind" | "text" | "title">): boolean => resolutionOf(s) !== null;

// Les sous-tâches de résolution d'un ticket, de la plus ancienne à la plus récente (leur rang).
export const resolutionsOf = (subtasks: Subtask[]): Subtask[] =>
  subtasks.filter(isResolution).sort((a, b) => a.rank - b.rank);
