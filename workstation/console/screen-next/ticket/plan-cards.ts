// « Suivi »: the plan as cards (T-228.1), as data (no Herdr). One card per sub-task in the order the host lists them (the order they stack), each joined to the
// next by an arrow; at most PER_LINE cards to a line, the next ones go to the following line. « Compte rendu » is on a card only when the forge filed a report.
import type { IssueDetail } from "../../engine/contract.ts";
import { subtaskRows, type SubtaskRow } from "./subtasks.ts";

/** More than this many cards go on the next line. */
export const PER_LINE = 3;

export type PlanCard = {
  row: SubtaskRow;
  /** The sub-task of the same repository this one stacks on (the one before it); null: the first of its repository. */
  on: string | null;
};
export type PlanModel = { cards: PlanCard[]; lines: PlanCard[][] };

export function planOf(rows: readonly SubtaskRow[]): PlanModel {
  const last = new Map<string, string>();
  const cards = rows.map((row): PlanCard => {
    const on = last.get(row.repository) ?? null;
    last.set(row.repository, row.id);
    return { row, on };
  });
  const lines: PlanCard[][] = [];
  for (let i = 0; i < cards.length; i += PER_LINE) lines.push(cards.slice(i, i + PER_LINE));
  return { cards, lines };
}

/** null: the detail is not read yet (grey shapes hold the places). */
export function planModel(detail: IssueDetail | undefined, now: number): PlanModel | null {
  return detail === undefined ? null : planOf(subtaskRows(detail, now));
}
