// Which filter a ticket belongs to. The host's closed words decide it (`ticketStage`, `ticketState`, the status when an older host gives no stage), never a
// title or a brief's name. « En pause » is ranged with « À vous » and « Replacement » with « En cours », as the page « À vous » ranges them.
import type { IssueSummary } from "../../engine/contract.ts";

export type Category = "you" | "running" | "waiting" | "done" | "cancelled" | "other";
export type FilterId = "all" | "you" | "running" | "waiting" | "done" | "cancelled";
/** The filters in the order they are shown. */
export const FILTERS: readonly FilterId[] = ["all", "you", "running", "waiting", "done", "cancelled"];

export function categoryOf(issue: IssueSummary): Category {
  const stage = issue.ticketStage ?? (issue.phase === "done" || issue.phase === "cancelled" ? issue.phase : undefined);
  if (stage === "done") return "done";
  if (stage === "cancelled") return "cancelled";
  switch (issue.ticketState) {
    case "you": return "you";
    case "replacement": case "running": return "running";
    case "waiting": return "waiting";
    default: return "other";
  }
}

export const isOpen = (category: Category): boolean => category !== "done" && category !== "cancelled";

/** Whether a ticket of this category is shown by the filter. « Tous » shows every one, the ones with no known state too. */
export const matches = (filter: FilterId, category: Category): boolean => filter === "all" || filter === category;
