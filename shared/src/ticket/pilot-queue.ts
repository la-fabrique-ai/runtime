// La file du Pilote (T-161.1) : les tickets qui attendent un dépôt de sa part, dans l'ordre où il les prend. Rien n'est
// gardé : la file se calcule, à chaque lecture, de la liste des tickets avec leur préparation ; aucun état de plus.
// L'ordre ne vient que des tickets : leur priorité (l'urgence : 1 est la plus pressée, 0, « sans priorité », la dernière),
// puis l'ancienneté de ce qu'ils attendent, puis leur identifiant ; jamais de ce que dit le Pilote.
import type { Comment, Preparation, Request, Revision, ChangeStamp } from "./model.ts";
import { pilotOwes, questionsOf } from "./preparation.ts";
import { urgency } from "./effective-priority.ts";

// Ce qu'il faut lire d'un ticket pour savoir s'il attend le Pilote.
export type QueueTicket = {
  id: string; status: string; priority: number;
  parked?: unknown; changing?: ChangeStamp | null;
  prep: Preparation | null; requests: Request[]; comments: Comment[]; revisions: Revision[];
};
export type QueueEntry = { ticket: string; on: "questions" | "spec" | "split"; since: string; rank: number };

// Un ticket fini, annulé ou en pause (T-145 : l'humain l'a arrêté) n'attend personne.
const OUT = new Set(["done", "cancelled"]);

export function pilotQueue(tickets: QueueTicket[]): QueueEntry[] {
  const waiting = tickets.flatMap((t) => {
    if (t.prep === null || OUT.has(t.status) || t.parked != null) return [];
    const owes = pilotOwes(t.prep, questionsOf(t.requests), t.comments, { changing: t.changing ?? null, revisions: t.revisions });
    return owes === null ? [] : [{ t, owes }];
  });
  waiting.sort((a, b) =>
    urgency(a.t.priority) - urgency(b.t.priority) ||
    Date.parse(a.owes.since) - Date.parse(b.owes.since) ||
    (a.t.id < b.t.id ? -1 : a.t.id > b.t.id ? 1 : 0));
  return waiting.map(({ t, owes }, i) => ({ ticket: t.id, on: owes.on, since: owes.since, rank: i + 1 }));
}

// Le rang de chaque ticket en file, par identifiant.
export const rankOf = (queue: QueueEntry[]): Map<string, number> => new Map(queue.map((e) => [e.ticket, e.rank]));
