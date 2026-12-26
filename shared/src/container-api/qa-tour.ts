// La visite guidée d'un ticket (T-156) : une pièce du dossier de la QA, une liste d'étapes dans l'ordre de lecture, écrite par la
// QA, contrôlée et complétée par un programme de forge (l'hôte, au `done` : host/src/container-api/qa-tour.ts). Un texte d'agent :
// borné, sans secret, montré comme une donnée. Une aide à la lecture, pas un contrôle d'accès : elle ne dispense de rien et ne
// lance, n'approuve ni ne livre rien. L'orchestrateur n'en relit que la forme (les bornes sont celles de l'hôte).

import type { TourState } from "./qa-tour-state.ts";

// La sensibilité d'une étape : ce que le changement touche (un droit, un secret, un contrat, un fichier critique, des données),
// pas la chance que ça se passe mal. Une liste fermée, de la plus haute à la plus basse.
export const SENSITIVITIES = ["high", "normal", "low"] as const;
export type Sensitivity = (typeof SENSITIVITIES)[number];

// Des lignes de la version finale d'un fichier (à partir de 1, bornes comprises).
export type TourRange = { from: number; to: number };
// Un fichier d'une étape ; sans `ranges`, l'étape couvre le fichier entier.
export type TourFile = { path: string; ranges?: TourRange[] };
// `subtasks` : les sous-tâches que l'étape touche (elle cite un fichier que leur branche change), calculé par l'hôte avec git,
// jamais écrit par la QA. `generated` : l'étape que le programme a faite pour ranger ce qu'aucune n'a couvert.
export type TourStep = {
  title: string; text: string; files: TourFile[]; sensitivity: Sensitivity; reason: string;
  subtasks?: string[]; generated?: true;
};
// `commit` : le sommet testé, auquel chaque chemin et chaque plage sont vérifiés. `complete: false` : la marque « pas complète »
// (le programme a rangé ce qui manquait au troisième `done`, ou retiré une étape qui ne passait pas) ; posée par l'hôte seul.
export type QaTour = { commit: string; steps: TourStep[]; complete?: boolean };

// Les bornes : l'hôte les applique au `done`.
export const TOUR_STEPS_MAX = 60;
export const TOUR_TITLE_MAX = 200;
export const TOUR_TEXT_MAX = 1_024;
export const TOUR_REASON_MAX = 300;
export const TOUR_FILES_MAX = 40;
export const TOUR_RANGES_MAX = 20;
export const TOUR_PATH_MAX = 500;
// Tous les chemins distincts d'une visite (l'hôte lit chacun dans git) ; la taille de la visite entière, bien sous la borne d'une requête.
export const TOUR_PATHS_MAX = 400;
export const TOUR_BYTES_MAX = 200_000;
// Combien de fois au plus une visite revient à la QA dans sa session ; au `done` suivant, le programme range ce qui manque.
export const TOUR_RETURNS_MAX = 2;

const RANK: Record<Sensitivity, number> = { high: 2, normal: 1, low: 0 };
export const isSensitivity = (v: unknown): v is Sensitivity => typeof v === "string" && (SENSITIVITIES as readonly string[]).includes(v);

// La plus haute de plusieurs sensibilités ; null sans aucune.
export function highest(levels: readonly Sensitivity[]): Sensitivity | null {
  let best: Sensitivity | null = null;
  for (const l of levels) if (best === null || RANK[l] > RANK[best]) best = l;
  return best;
}

// La sensibilité d'une sous-tâche : la plus haute des étapes qui la touchent ; null si aucune étape ne la touche.
export const subtaskSensitivity = (tour: QaTour, subtask: string): Sensitivity | null =>
  highest(tour.steps.filter((s) => s.subtasks?.includes(subtask) === true).map((s) => s.sensitivity));
// Celle du ticket : la plus haute de toutes ses étapes ; null d'une visite sans étape.
export const ticketSensitivity = (tour: QaTour): Sensitivity | null => highest(tour.steps.map((s) => s.sensitivity));

// Sans visite contrôlée (l'hôte n'a pas pu la contrôler, ou la QA n'en a pas rendu : `qa-tour-state.ts`), la sensibilité n'est pas
// absente : elle est « inconnue » (un mot de plus que la liste fermée des étapes, que seules les lectures portent).
export const UNKNOWN_SENSITIVITY = "unknown";
export type ReadSensitivity = Sensitivity | typeof UNKNOWN_SENSITIVITY;

// La sensibilité du ticket telle que les lectures la disent : « inconnue » dès qu'un état est posé, sinon celle de la visite, ou null.
export const readTicketSensitivity = (tour: QaTour | null, state: TourState | null): ReadSensitivity | null =>
  state !== null ? UNKNOWN_SENSITIVITY : tour === null ? null : ticketSensitivity(tour);

// La lecture de la visite (`ticket.read`, `forge ticket --json`) : la donnée entière, la sensibilité du ticket et celle de chaque
// sous-tâche que la visite touche, et la marque « pas complète ». `subtaskIds` : les sous-tâches du ticket ; quand l'hôte n'a pas
// pu contrôler la visite, celles qu'aucune étape ne touche sont « inconnues », jamais absentes.
export type TourReading = {
  commit: string; complete: boolean; sensitivity: ReadSensitivity | null; subtasks: Record<string, ReadSensitivity>; steps: TourStep[];
};
export function tourReading(tour: QaTour | null, state: TourState | null = null, subtaskIds: readonly string[] = []): TourReading | null {
  if (tour === null) return null;
  const ids = [...new Set(tour.steps.flatMap((s) => s.subtasks ?? []))].sort();
  const subtasks: Record<string, ReadSensitivity> = {};
  for (const id of ids) { const s = subtaskSensitivity(tour, id); if (s !== null) subtasks[id] = s; }
  if (state?.state === "unchecked") for (const id of subtaskIds) if (!(id in subtasks)) subtasks[id] = UNKNOWN_SENSITIVITY;
  return { commit: tour.commit, complete: tour.complete !== false, sensitivity: readTicketSensitivity(tour, state), subtasks, steps: tour.steps };
}
