// Les sous-tâches de correctif : un défaut (d'une QA ou d'une revue) devient
// une sous-tâche du ticket, une seule fois. Le texte du défaut est copié tel
// quel, jamais interprété.
import type { Connector } from "../tickets/connector.ts";
import type { Subtask, Ticket } from "../../../../shared/src/ticket/model.ts";
import { RuleError } from "./rule.ts";
import { createdText, REVIEW_AUTHOR, type Review } from "../../../../shared/src/ticket/deposit.ts";

// La sous-tâche d'implémentation à laquelle un défaut appartient : `id`
// lui-même, ou celle qu'il corrige quand `id` est un correctif (un correctif
// n'en corrige jamais un autre). null : transverse, ou un id que la liste n'a pas.
export function resolveFixed(subtasks: Subtask[], id: string | null): Subtask | null {
  if (id === null) return null;
  const s = subtasks.find((x) => x.id === id);
  if (!s) return null;
  // Une sous-tâche annulée n'est jamais corrigée (décision 46).
  const fixed = s.kind === "implementation" ? s : subtasks.find((x) => x.id === s.fixes && x.kind === "implementation");
  return fixed === undefined || fixed.status === "cancelled" ? null : fixed;
}

// Un correctif à la position de la sous-tâche corrigée, ou, transverse, une
// sous-tâche d'implémentation en haut de la pile du seul dépôt du ticket ; son
// rang passe après toutes les autres. Une sous-tâche pas finie, du même genre,
// de même `fixes` et de même texte, est rendue au lieu d'une seconde : un
// compte rendu relu ou une liste reprise ne crée rien deux fois.
// Le fichier finit par un saut de ligne ; deux textes qui ne diffèrent que par
// leurs sauts de ligne finaux sont le même (un correctif écrit avant compris).
// `title` : celui du Pilote ; null (un défaut d'une QA, écrit par un développeur),
// un titre que forge écrit, jamais tiré du texte du défaut (#240, lot 3).
export async function addFix(tickets: Connector, ticket: Ticket, a: { fixes: string | null; title: string | null; text: string }): Promise<Subtask> {
  const subtasks = await tickets.listSubtasks({ ticket: ticket.id });
  const fixed = resolveFixed(subtasks, a.fixes);
  const kind = fixed ? "fix" : "implementation";
  const fixes = fixed?.id ?? null;
  const bare = (t: string) => t.replace(/\n+$/, "");
  const text = `${bare(a.text)}\n`;
  const same = subtasks.find((s) => s.status !== "done" && s.status !== "cancelled" && s.kind === kind && s.fixes === fixes && bare(s.text) === bare(text));
  if (same) return same;
  const rank = subtasks.reduce((max, s) => Math.max(max, s.rank), 0) + 1;
  const title = a.title ?? fixTitle(ticket, fixed);
  if (fixed) {
    return tickets.createSubtask({
      ticket: ticket.id, repository: fixed.repository, position: fixed.position, rank, kind: "fix", fixes: fixed.id, title, text,
    });
  }
  const repository = ticket.repositories[0]?.name;
  if (repository === undefined) throw new RuleError(`${ticket.id} lists no repository`);
  // En haut de la pile, au-dessus des annulées aussi : jamais deux à une position.
  const position = subtasks.filter((s) => s.kind === "implementation" && s.repository === repository)
    .reduce((max, s) => Math.max(max, s.position), 0) + 1;
  return tickets.createSubtask({ ticket: ticket.id, repository, position, rank, kind: "implementation", title, text });
}

// Le titre d'un correctif que personne n'a nommé : la sous-tâche qu'il corrige
// et son titre, ou le ticket pour un défaut du ticket entier.
export function fixTitle(ticket: Ticket, fixed: Subtask | null): string {
  if (fixed === null) return `Fix of ${ticket.id}`;
  return fixed.title === null ? `Fix of ${fixed.id}` : `Fix of ${fixed.id}: ${fixed.title}`;
}

// Créer les correctifs d'une revue déposée (T-26) : un addFix par élément, dans
// l'ordre, le ticket en `dev`, puis la revue marquée créée. Reprise après un
// arrêt au milieu, elle ne crée que ce qui manque (addFix) et marque à la fin :
// jamais deux fois. Renvoie les sous-tâches.
export async function applyReview(tickets: Connector, ticket: Ticket, review: Review): Promise<string[]> {
  const ids: string[] = [];
  for (const item of review.fixes) ids.push((await addFix(tickets, ticket, item)).id);
  // Arrêté en `dev`, il y reste ; en `qa` ou en revue, il repasse `dev`.
  if (ticket.status !== "dev") await tickets.setTicketStatus({ id: ticket.id, status: "dev" });
  await tickets.addComment({ ticket: ticket.id, author: REVIEW_AUTHOR, kind: "note", text: createdText(review.id, ids) });
  return ids;
}
