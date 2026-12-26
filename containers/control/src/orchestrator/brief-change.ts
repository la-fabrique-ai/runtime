// Le brief qui change (spec des briefs, §6.3). Depuis T-146 un brief changé ouvre un changement du ticket (la marque `changing`, fichier
// `brief`) et laisse une note de l'orchestrateur, dont la première ligne est celle de `briefChangeText` ; il n'ouvre plus de demande. Ce
// qui reste ici sert à lire une demande `[forge brief] change <n>` ouverte avant : une ancienne demande arrête encore sa sous-tâche, sa
// réponse (la décision de l'humain) va au développeur avec les autres questions répondues.
import type { Request } from "../../../../shared/src/ticket/model.ts";

const MARK = "[forge brief] change ";

// Toujours sur une sous-tâche : une question du Pilote (lot 4), sans sous-tâche,
// n'en est jamais une, quel que soit son texte.
export const isBriefChange = (r: Request): boolean => r.subtask !== null && r.text.startsWith(MARK);

// Le numéro du changement que nomme la première ligne d'un texte, ou null.
export function briefChangeOf(text: string): number | null {
  const m = /^\[forge brief\] change ([1-9][0-9]{0,8})$/.exec(text.split("\n", 1)[0] ?? "");
  return m ? Number(m[1]) : null;
}

// `noSpec` (T-188) : le ticket n'a aucune version de la spec, rien n'est retenu : le brief lu est celui à jour.
export function briefChangeText(change: number, paths: string[], noSpec = false): string {
  const tail = noSpec ? "The ticket has no spec yet: nothing is held, the brief is up to date, write the spec from it.\n" : "";
  return [`${MARK}${change}`, ...paths, `Read the change with the human: /workspace/briefs/.forge/changes/${change}/`, tail].join("\n");
}
