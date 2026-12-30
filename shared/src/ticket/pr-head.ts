// L'objectif et le sujet court d'un ticket (T-244), déposés par sa QA avec les textes de pull request et gardés par
// l'orchestrateur dans une note `[forge pr-head]` (auteur : l'orchestrateur ; le texte sous la première ligne est du JSON). Rien de
// neuf dans le connecteur : un adaptateur qui ne sait rien de cela la garde comme une note. Chaque champ a sa dernière valeur : la
// dernière QA qui l'a déposé l'emporte (une QA qui n'en dit rien laisse celui d'avant).
import type { Comment } from "./model.ts";
import { REPORT_AUTHOR } from "./review.ts";

const PR_HEAD_MARK = "[forge pr-head]";

export type PrHeadFields = { goal?: string; topic?: string };

export const prHeadText = (h: PrHeadFields): string =>
  `${PR_HEAD_MARK}\n\n${JSON.stringify({ ...(h.goal === undefined ? {} : { goal: h.goal }), ...(h.topic === undefined ? {} : { topic: h.topic }) })}`;

// La valeur courante de chaque champ, lue des notes de l'orchestrateur du plus ancien au plus récent ; une note illisible est ignorée.
export function prHeadOf(comments: Comment[]): PrHeadFields {
  const out: PrHeadFields = {};
  for (const c of comments) {
    if (c.author !== REPORT_AUTHOR || c.kind !== "note" || c.text.split("\n", 1)[0] !== PR_HEAD_MARK) continue;
    try {
      const v: unknown = JSON.parse(c.text.slice(PR_HEAD_MARK.length));
      if (typeof v !== "object" || v === null || Array.isArray(v)) continue;
      const o = v as { goal?: unknown; topic?: unknown };
      if (typeof o.goal === "string" && o.goal !== "") out.goal = o.goal;
      if (typeof o.topic === "string" && o.topic !== "") out.topic = o.topic;
    } catch {
      continue;
    }
  }
  return out;
}

// Ce que la QA dépose et que le ticket ne garde pas déjà : rien à écrire quand la valeur est la même (un évènement rejoué).
export function prHeadToWrite(comments: Comment[], given: PrHeadFields): PrHeadFields | null {
  const now = prHeadOf(comments);
  const next: PrHeadFields = {
    ...(given.goal !== undefined && given.goal !== now.goal ? { goal: given.goal } : {}),
    ...(given.topic !== undefined && given.topic !== now.topic ? { topic: given.topic } : {}),
  };
  return next.goal === undefined && next.topic === undefined ? null : next;
}
