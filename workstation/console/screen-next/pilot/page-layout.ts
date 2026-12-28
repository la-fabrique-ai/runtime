// The layout tree of the page « Pilote » in blocks: the menu (with the rail), the page's head, the terminal as a block of the layout (a mod cannot draw a terminal in its own
// view), and the column « Sa file » beside it. Pure: the terminal's address (`pilotTerminalAddress`, from Herdr's `terminals()`), the engine's folder (the one the console was
// started with) and the width are handed in; no field comes from a host's, a ticket's or an agent's text. Not applied by this file: the page does that (the next sub-task).
// Model: `consoleLayout()` of the old console (screen/main.ts), not imported. The ids are stable, so the copies of the module keep their state when the tree is set again.
import { widthsFor } from "../state/widths.ts";
import { PILOT_BANNER_PX, PILOT_COLUMN_PX, PILOT_HEADER_PX, PILOT_HINT_PX } from "./terminal-window.ts";

/** The parts of the module: `page` draws everything (the default), the others are the blocks of the page « Pilote » in blocks. */
export const PARTS = ["page", "menu", "head", "column"] as const;
export type Part = (typeof PARTS)[number];

/** The module of the new console (its `mod.json` folder name). */
export const NEXT_MODULE = "console-next";

/** The `part` prop as the module reads it: anything that is not a known part is the whole page, as before. */
export const partOf = (raw: unknown): Part => (PARTS as readonly unknown[]).includes(raw) ? raw as Part : "page";

export const PILOT_IDS = {
  root: "console-next-pilot", menu: "console-next-pilot-menu", main: "console-next-pilot-main", head: "console-next-pilot-head",
  body: "console-next-pilot-body", terminal: "console-next-pilot-term", column: "console-next-pilot-column",
} as const;

export type PilotLayout = {
  /** The tree for `layout.set`. */
  layout: Record<string, unknown>;
  /** `block`: the column is a block beside the terminal. `window`: the terminal keeps the whole width, the column goes over it (a window, opened by a button), as on the page of the Pilot's window. */
  column: "block" | "window";
};

/** The tree for the Pilot's terminal at `address`; nothing without an address (the page keeps its window). `banner`: the banner of an outdated session is up, the head is that much taller. */
export function pilotPageLayout(input: { engine: string; address: string | null; width: number; banner?: boolean }): PilotLayout | null {
  const { engine, address, width } = input;
  if (address === null || address === "") return null;
  const widths = widthsFor(width);
  const column = widths.sideBeside ? "block" : "window";
  const block = (id: string, part: Exclude<Part, "page">, px: number) => ({ id, type: "block", size: { px }, content: { mod: NEXT_MODULE, props: { engine, part } } });
  return {
    column,
    layout: {
      id: PILOT_IDS.root, type: "row", background: "#0F1115", resizable: false, children: [
        block(PILOT_IDS.menu, "menu", widths.railPx + widths.menuPx),
        { id: PILOT_IDS.main, type: "column", resizable: false, children: [
          block(PILOT_IDS.head, "head", PILOT_HEADER_PX + PILOT_HINT_PX + (input.banner === true ? PILOT_BANNER_PX : 0)),
          { id: PILOT_IDS.body, type: "row", resizable: false, children: [
            { id: PILOT_IDS.terminal, type: "block", min: 180, content: { terminal: address } },
            ...(column === "block" ? [block(PILOT_IDS.column, "column", PILOT_COLUMN_PX)] : []),
          ] },
        ] },
      ],
    },
  };
}
