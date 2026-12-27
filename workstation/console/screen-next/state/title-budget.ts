// How much of a title a row of the list shows (an estimate, kept apart from the drawing so a test reads it).
import { PILOT_PANEL_PX, type ShellWidths } from "./widths.ts";

export const PILL_PX = 104;

/**
 * About how many characters of a title a row shows before its pills, for the width the window has (an estimate: Herdr measures no text for us). Used only to decide
 * whether a passage the search found would fall in the cut part, so the title is cut at the start instead.
 */
export function titleBudget(widths: ShellWidths, pilotOpen: boolean): number {
  const page = widths.sideBeside ? 1000 : 640;
  return Math.max(20, Math.floor((page - (pilotOpen && !widths.panelOver ? PILOT_PANEL_PX : 0) - 2 * PILL_PX - 130) / 7.4));
}
