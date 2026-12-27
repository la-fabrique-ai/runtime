// Which filter a ticket of the list belongs to: one source for the engine (which counts and filters a search) and the screen (which counts and filters the list).
// The host's closed words decide it (`ticketStage`, `ticketState`, the phase when an older host gives no stage), else the console's own fallback (`stateOf`); never a title or a brief's name. « En pause » is
// ranged with « À vous » and « Replacement » with « En cours », as the page « À vous » ranges them.
import { stateOf, type Stated } from "./ticket-state.ts";

export type Category = "you" | "running" | "waiting" | "done" | "cancelled" | "unknown" | "other";
export type FilterId = "all" | "you" | "running" | "waiting" | "done" | "cancelled";
/** The filters in the order they are shown. */
export const FILTERS: readonly FilterId[] = ["all", "you", "running", "waiting", "done", "cancelled"];

/** What of a ticket's line decides its category. */
export type Categorized = Stated;

export function categoryOf(issue: Categorized): Category {
  const stage = issue.ticketStage ?? (issue.phase === "done" || issue.phase === "cancelled" ? issue.phase : undefined);
  if (stage === "done") return "done";
  if (stage === "cancelled") return "cancelled";
  const { state, source } = stateOf(issue);
  if (source === "unknown") return "unknown";
  switch (state) {
    case "you": return "you";
    case "replacement": case "running": return "running";
    case "waiting": return "waiting";
    default: return "other";
  }
}

export const isOpen = (category: Category): boolean => category !== "done" && category !== "cancelled";

/** Whether a ticket of this category is shown by the filter. « Tous » shows every one, the ones with no known state too. */
export const matches = (filter: FilterId, category: Category): boolean => filter === "all" || filter === category;
