// Un correctif posé pour une sous-tâche fusionnée : forge ne peut pas écrire sur la branche d'une pull request fusionnée, il
// pose le correctif au sommet de la pile (ou, la pile entièrement fusionnée, crée une sous-tâche neuve sur la base) et le note,
// dans un commentaire de l'orchestrateur dont la première ligne est `[forge fixes] on merged: <sous-tâche> repairs <origine>`.
// La marque est écrite par le programme, jamais tirée d'un texte d'agent ; le connecteur ne change pas, une lecture plus ancienne
// ignore la ligne. La branche où la sous-tâche est posée se calcule : `agent/<fixes>` pour un correctif, `agent/<id>` pour une
// implémentation neuve.
import type { Comment, Subtask } from "./model.ts";

export const ORIGIN_LINE = /^\[forge fixes\] on merged: ([A-Za-z0-9.-]{1,40}) repairs ([A-Za-z0-9.-]{1,40})$/;

export const originText = (subtask: string, origin: string): string => `[forge fixes] on merged: ${subtask} repairs ${origin}\n`;

// Pour chaque sous-tâche, la sous-tâche fusionnée qu'elle répare.
export function originsOf(comments: Comment[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of comments) {
    if (c.author !== "orchestrator" || c.kind !== "note") continue;
    const m = ORIGIN_LINE.exec(c.text.split("\n", 1)[0] ?? "");
    if (m) out.set(m[1]!, m[2]!);
  }
  return out;
}

export type MergedRepair = { repairs: string; branch: string };

// Ce que la lecture dit d'une sous-tâche : undefined quand elle ne répare aucune sous-tâche fusionnée.
export function repairOf(s: Pick<Subtask, "id" | "kind" | "fixes">, origins: Map<string, string>): MergedRepair | undefined {
  const repairs = origins.get(s.id);
  if (repairs === undefined) return undefined;
  return { repairs, branch: `agent/${s.kind === "fix" && s.fixes !== null ? s.fixes : s.id}` };
}
