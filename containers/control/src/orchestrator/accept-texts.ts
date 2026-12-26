// Le texte de pull request d'une sous-tâche qui porte un défaut accepté (T-155) : celui de la QA, complété par le programme. Un seul
// endroit pour les deux chemins d'acceptation : le geste sur un ticket « à vous » (le texte de la QA existe déjà) et la fin de la
// mission courte d'un ticket accepté plus tôt (ses textes viennent d'être écrits). Rejoué, rien n'est écrit deux fois.
import type { Connector } from "../tickets/connector.ts";
import type { Subtask } from "../../../../shared/src/ticket/model.ts";
import { mergedOf } from "../../../../shared/src/ticket/merged.ts";
import { prOwner, proposalsOf, proposalText, REPORT_AUTHOR, toShip } from "../../../../shared/src/ticket/review.ts";
import { acceptedPrText, type AcceptedDefect } from "../../../../shared/src/ticket/accept.ts";

// Les sous-tâches de la pile que `defects` touchent : un défaut transverse touche le haut de la pile.
export function touchedBy(subs: Subtask[], pile: string[], defects: AcceptedDefect[]): string[] {
  const touched = new Set<string>();
  for (const x of defects) {
    const owner = x.subtask === null ? pile.at(-1) : prOwner(subs, x.subtask);
    if (owner !== undefined && pile.includes(owner)) touched.add(owner);
  }
  return [...touched];
}

export async function writeAcceptedPrTexts(tickets: Connector, ticket: string, defects: AcceptedDefect[]): Promise<void> {
  const subs = await tickets.listSubtasks({ ticket });
  const pile = toShip(subs, mergedOf((await tickets.listComments({ ticket })).comments));
  for (const sub of touchedBy(subs, pile, defects)) {
    const stored = proposalsOf((await tickets.listComments({ ticket })).comments).find((p) => p.subtask === sub);
    const next = acceptedPrText(stored === undefined ? null : { title: stored.title, body: stored.body }, subs.find((s) => s.id === sub)?.title ?? sub, defects);
    if (stored === undefined || stored.title !== next.title || stored.body !== next.body) {
      await tickets.addComment({ ticket, author: REPORT_AUTHOR, kind: "note", text: proposalText(sub, next) });
    }
  }
}
