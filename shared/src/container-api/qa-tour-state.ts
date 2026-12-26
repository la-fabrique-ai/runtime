// L'état d'une visite guidée que l'hôte n'a pas pu contrôler, ou qu'aucune QA n'a rendue (T-166) : posé par l'hôte seul, au `done` d'une
// QA qui dit ok, jamais d'après le rapport de la QA (qui le refuse comme un champ inconnu). Deux états et, pour chacun, une cause d'une
// liste fermée : aucun texte libre, aucun texte d'agent. Une visite contrôlée n'a pas d'état.
//
// - `unchecked` : la visite n'a pas pu être contrôlée (ou, pour `subtasks-not-computed`, ses sous-tâches n'ont pas pu être calculées) ;
// - `none` : la QA n'a pas rendu de visite.
export const TOUR_UNCHECKED_CAUSES = [
  "timeout", "too-large", "unreadable-diff", "git-error", "base-missing", "subtasks-not-computed", "too-many-files",
] as const;
export type TourUncheckedCause = (typeof TOUR_UNCHECKED_CAUSES)[number];
export const TOUR_NONE_CAUSES = ["not-rendered"] as const;
export type TourNoneCause = (typeof TOUR_NONE_CAUSES)[number];

export type TourState = { state: "unchecked"; cause: TourUncheckedCause } | { state: "none"; cause: TourNoneCause };

// La forme d'un état lu (d'une note, d'un évènement de l'hôte) : null quand ce n'en est pas un, jamais un état deviné.
export function readTourState(v: unknown): TourState | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).length !== 2 || typeof o.cause !== "string") return null;
  if (o.state === "unchecked" && (TOUR_UNCHECKED_CAUSES as readonly string[]).includes(o.cause)) return { state: "unchecked", cause: o.cause as TourUncheckedCause };
  if (o.state === "none" && (TOUR_NONE_CAUSES as readonly string[]).includes(o.cause)) return { state: "none", cause: o.cause as TourNoneCause };
  return null;
}
