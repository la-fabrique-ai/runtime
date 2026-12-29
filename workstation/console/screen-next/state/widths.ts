// The shell's widths. Two are exact (the mock-ups: 1440 px and 960 px) and everything between is a blend of the two; under 960 px the menu
// shrinks to its icons. The window's width alone decides, since the whole shell is one block of the layout.
export const WIDE = 1440;
export const HALF = 960;
/** From this width the page's right column sits beside the list; under it, it goes below, and a row's gestures go below its text. */
export const SIDE_BESIDE_FROM = 1200;

/** The Pilot's panel: its width. */
export const PILOT_PANEL_PX = 340;
/** From this width the page keeps about 740 px or more beside the panel; under it the panel goes over the page, at its right. */
export const PANEL_BESIDE_FROM = 1360;

export type ShellWidths = {
  railPx: number;
  menuPx: number;
  /** The menu shows icons only (under 960 px). */
  menuIcons: boolean;
  /** The page's right column is beside the list (else below it). */
  sideBeside: boolean;
  /** A row's gestures are below its text (else on its right): the same cut as the column. */
  gesturesBelow: boolean;
  /** The Pilot's panel goes over the page (else beside it, and the page is that much narrower). */
  panelOver: boolean;
  /** A document's outline sits on its right (over 960 px): part of the key, so a resize across 960 px redraws. */
  outline: boolean;
};

export function widthsFor(width: number): ShellWidths {
  const menuIcons = width < HALF;
  const sideBeside = width >= SIDE_BESIDE_FROM;
  return { railPx: menuIcons ? 52 : 60, menuPx: menuIcons ? 56 : sideBeside ? 216 : 192, menuIcons, sideBeside, gesturesBelow: !sideBeside, panelOver: width < PANEL_BESIDE_FROM, outline: outlineBeside(width) };
}

/** What redraws the shell: two widths with the same key draw the same. */
export const widthsKey = (width: number): string => JSON.stringify(widthsFor(width));

/** A document's outline sits on its right in the full width and goes away at 960 px (the half-screen mock-up): the window's width alone decides. */
export const outlineBeside = (width: number): boolean => width > HALF;
