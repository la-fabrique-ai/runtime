// Le sort des sous-tâches dans une version du plan d'un ticket lancé (T-164), du côté du poste : ce que `ticket.read`
// donne déjà (le statut, les sous-tâches, le changement ouvert) alimente le calcul de shared/, sans verbe ni champ de plus.
// Un hôte sans la capacité `ticket.plan-fates` ne rend aucun sort : `fates` est faux et l'affichage reste celui d'avant.
import { carriesFates, isStarted, summarizePlan, type PlanItem, type PlanSummary } from "../../../../shared/src/ticket/plan-summary.ts";
import type { SplitItemLine, TicketWhole } from "./reading.ts";

/** What the calculation reads of a ticket: the status, the open change and the sub-tasks (the console's reading has the same). */
export type PlanViewWhole = Pick<TicketWhole, "changing"> & { ticket: Pick<TicketWhole["ticket"], "status"> } & { subtasks: readonly (Omit<TicketWhole["subtasks"][number], "runs"> & { runs?: { endedAt: string | null }[] })[] };

export type PlanView = {
  /** Un changement est ouvert sur un ticket lancé : un item sans sous-tâche est alors « nouvelle ». */
  changeOpen: boolean;
  /** La version dit des sorts (l'hôte a la capacité et la version en porte). */
  fates: boolean;
  /** Ce que l'approbation fait ; seulement pour une version à approuver sur un ticket lancé qui change. */
  summary: PlanSummary | null;
};

/** `pending`: la version est celle qu'on offre d'approuver. */
export function planView(whole: PlanViewWhole, items: readonly SplitItemLine[] | null, pending: boolean): PlanView {
  const list: PlanItem[] = (items ?? []).map((i) => ({ ...(i.subtask !== undefined && { subtask: i.subtask }), ...(i.fate !== undefined && { fate: i.fate }) }));
  const changeOpen = isStarted(whole.ticket.status) && whole.changing != null;
  const fates = carriesFates(list);
  const summary = fates && pending && changeOpen
    ? summarizePlan(list, whole.subtasks.map((s) => ({ ...s, runs: s.runs })), whole.ticket.status, changeOpen)
    : null;
  return { changeOpen, fates, summary };
}
