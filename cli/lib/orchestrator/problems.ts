// Les problèmes d'un tour de l'orchestrateur (première installation, §6.1) :
// structurés, pour que les lectures de l'humain les rattachent à leur ticket.
// `text` est la ligne d'aujourd'hui (le journal et `forge team status`
// l'impriment telle quelle) ; `ticket` et `subtask` null quand elle n'en nomme
// pas ; `retryAt` : l'instant (ISO) de la prochaine tentative d'une mission refusée.
import { isTicketId } from "../tickets/model.ts";

export type Problem = { ticket: string | null; subtask: string | null; text: string; retryAt: string | null };

export const problemText = (p: Problem): string => p.text;

// Une ligne de l'orchestrateur commence par le ticket qu'elle concerne
// (`T-3: …`) quand elle en concerne un : c'est la convention de toutes ses lignes.
export function asProblem(text: string): Problem {
  const head = /^([^\s:]+):/.exec(text)?.[1];
  return { ticket: head !== undefined && isTicketId(head) ? head : null, subtask: null, text, retryAt: null };
}
