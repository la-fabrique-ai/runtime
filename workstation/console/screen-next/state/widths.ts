// The shell's widths. Two are exact (the mock-ups: 1440 px and 960 px) and everything between is a blend of the two; under 960 px the menu
// shrinks to its icons. The rail and the menu follow the window's width; the page's own choices (column, gestures, outline, cards) follow the width the page
// has, which is the window's less the Pilot's panel when that panel is beside the page (`widthsFor(width, panelOpen)`).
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
  /** The Pilot's panel is open and beside the page: the page's choices above were made on the width it leaves. */
  panelBeside: boolean;
};

/** The width the page's choices are made on: the window's, less the panel when it is open beside the page (a panel over the page takes nothing). */
export const layoutWidth = (width: number, panelBeside: boolean): number => (panelBeside ? width - PILOT_PANEL_PX : width);

/** The page's width in px: the window less the rail, the menu and, with the panel beside, the panel. Pure; the choices read it through `widthsFor`, whose cuts are on `layoutWidth`. */
export function pageWidth(width: number, panelBeside: boolean): number {
  const menuIcons = width < HALF;
  const menuPx = menuIcons ? 56 : width >= SIDE_BESIDE_FROM ? 216 : 192;
  return width - (menuIcons ? 52 : 60) - menuPx - (panelBeside ? PILOT_PANEL_PX : 0);
}

/** `panelOpen`: the Pilot's panel is open on this page; it takes the page's width only from 1 360 px, under which it goes over the page. */
export function widthsFor(width: number, panelOpen = false): ShellWidths {
  const panelOver = width < PANEL_BESIDE_FROM, panelBeside = panelOpen && !panelOver;
  const menuIcons = width < HALF;
  const page = layoutWidth(width, panelBeside);
  const sideBeside = page >= SIDE_BESIDE_FROM;
  // The menu is cut on the window's width, not the page's: opening the panel never changes the menu.
  const menuPx = menuIcons ? 56 : width >= SIDE_BESIDE_FROM ? 216 : 192;
  return { railPx: menuIcons ? 52 : 60, menuPx, menuIcons, sideBeside, gesturesBelow: !sideBeside, panelOver, outline: outlineBeside(page), panelBeside };
}

/** What redraws the shell: two widths with the same key draw the same. */
export const widthsKey = (width: number, panelOpen = false): string => JSON.stringify(widthsFor(width, panelOpen));

/** A document's outline sits on its right in the full width and goes away at 960 px (the half-screen mock-up): the window's width alone decides. */
export const outlineBeside = (width: number): boolean => width > HALF;
