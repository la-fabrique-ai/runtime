// T-188, règles 4 et 5 : un changement du brief qui n'a plus d'objet se lève seul. Il n'en a plus quand la spec et le plan, écrits
// après le dernier renvoi du brief (la marque garde l'heure de ce renvoi, voir `briefChanged`), ont tous deux été approuvés par un
// geste de l'humain après lui (jamais par une option : `forge-auto` ne compte pas), et qu'aucune sous-tâche n'avait commencé : sinon du
// travail existe sur l'ancienne version, et seul l'humain décide. Le code ne cite aucune révision du brief dans la spec : l'ordre des
// heures est ce qui existe. Les heures viennent de la même horloge, celle de la machine du contrôle (le canal pose la marque, la base
// date les versions et leurs approbations). La note est écrite par forge.
import type { Connector } from "../tickets/connector.ts";
import type { Revision, Subtask, Ticket } from "../../../../shared/src/ticket/model.ts";
import { approvalOf } from "../../../../shared/src/ticket/approval.ts";

import { VERDICT_AUTHOR } from "../../../../shared/src/ticket/verdicts.ts";

const lastOf = (all: Revision[], file: "spec" | "split"): Revision | null =>
  all.filter((r) => r.file === file).reduce<Revision | null>((a, r) => (a === null || r.revision > a.revision ? r : a), null);

// La spec et le plan derniers, écrits puis approuvés par un geste après `since`.
export function settledAfter(all: Revision[], since: string): boolean {
  const t = Date.parse(since);
  if (Number.isNaN(t)) return false;
  return (["spec", "split"] as const).every((file) => {
    const r = lastOf(all, file);
    const a = r === null ? null : approvalOf(r);
    return r !== null && a !== null && a.kind === "gesture" && Date.parse(r.at) > t && Date.parse(a.at) > t;
  });
}

export async function liftSettledBriefChange(tickets: Connector, ticket: Ticket, subtasks: Subtask[]): Promise<boolean> {
  const c = ticket.changing;
  if (c === undefined || c.file !== "brief" || ticket.status === "done" || ticket.status === "cancelled") return false;
  if (subtasks.some((s) => s.status !== "ready")) return false;
  if (!settledAfter(await tickets.listRevisions({ ticket: ticket.id }), c.at)) return false;
  if (await tickets.setTicketChanging?.({ id: ticket.id, changing: null }) === undefined) return false;
  await tickets.addComment({
    ticket: ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null,
    text: `[forge change] settled: the change ${c.revision} of the brief is lifted, the spec and the plan written after it were approved by a person and no sub-task had started: the transitions resume`,
  });
  return true;
}
