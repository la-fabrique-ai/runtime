// Les sous-tâches dont la pull request est fusionnée (décision 50) : gardées
// dans le ticket, dans un commentaire de l'orchestrateur dont la première
// ligne est `[forge pr] merged: <sous-tâche>…`, comme les verdicts de QA. Le
// connecteur ne change pas. Une sous-tâche fusionnée sort de la pile.
import type { Comment } from "../tickets/model.ts";

export const MERGED_LINE = /^\[forge pr\] merged: ((?:[A-Za-z0-9.-]{1,40})(?: [A-Za-z0-9.-]{1,40})*)$/;

// L'union des sous-tâches fusionnées que nomment les commentaires de l'orchestrateur.
export function mergedOf(comments: Comment[]): Set<string> {
  const out = new Set<string>();
  for (const c of comments) {
    if (c.author !== "orchestrator" || c.kind !== "note") continue;
    const m = MERGED_LINE.exec(c.text.split("\n", 1)[0] ?? "");
    if (m) for (const id of m[1]!.split(" ")) out.add(id);
  }
  return out;
}

export const mergedText = (ids: string[]): string => `[forge pr] merged: ${ids.join(" ")}\n`;
