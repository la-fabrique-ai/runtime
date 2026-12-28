// Where the window of the Pilot's terminal goes: on the body of the page, leaving the page's header, its banner and its column visible. Pure: the shell's widths and the
// window's size are handed in. The window is not part of the layout, so it does not follow a resize; it is placed when it opens.
import type { ShellWidths } from "../state/widths.ts";

/** The page's header and its banner have a fixed height, so the body's top is known. */
export const PILOT_HEADER_PX = 76;
export const PILOT_BANNER_PX = 48;
/** The line of the head that says how the keyboard comes back, on the page in blocks (the page's own header has none: its body says it). */
export const PILOT_HINT_PX = 28;
/** The column beside the body (wide window). */
export const PILOT_COLUMN_PX = 280;
/** Under this, the body is too small to hold a terminal: the window of the delivery's size is kept. */
const MIN_PX = 360;

export type WindowPlace = { width: number; height: number; at: { x: number; y: number } | undefined };

export function terminalPlace(size: { width: number; height: number }, widths: ShellWidths, banner: boolean): WindowPlace {
  const x = widths.railPx + widths.menuPx;
  const y = PILOT_HEADER_PX + (banner ? PILOT_BANNER_PX : 0);
  const width = size.width - x - (widths.sideBeside ? PILOT_COLUMN_PX : 0);
  const height = size.height - y;
  // Not enough room (or no size known): the window of « Livrer… », 0.8 of the window, centered.
  if (!(width >= MIN_PX && height >= MIN_PX)) return { width: 0.8, height: 0.8, at: undefined };
  return { width, height, at: { x, y } };
}

/** The column over the terminal, in blocks, when the window is too narrow to hold it beside: a window at the right of the body, under the head. */
export function columnPlace(size: { width: number; height: number }, banner: boolean): { width: number; height: number; at: { x: number; y: number } } {
  const y = PILOT_HEADER_PX + PILOT_HINT_PX + (banner ? PILOT_BANNER_PX : 0);
  return { width: PILOT_COLUMN_PX, height: Math.max(size.height - y, MIN_PX), at: { x: Math.max(size.width - PILOT_COLUMN_PX, 0), y } };
}
