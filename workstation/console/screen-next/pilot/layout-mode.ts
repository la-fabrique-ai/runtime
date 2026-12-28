// The page « Pilote » in blocks, passing to the layout and back (T-201.2). Pure, no Herdr: the page's copy asks `next()` at each beat of its timer, runs the action it gets
// (`run("layout.set" | "layout.select", …)`, in shell/pilot-layout.ts) and tells the result with `done()`. The tree is set once, at run time (never in install.ts), as a stack of two
// children: the page (the installed block, same id and props, so the copy keeps all its state: the open ticket, the page, the search, the host) and the Pilot's blocks. Going in and
// out is a `layout.select` on that stack, which loses nothing; a `layout.set` is made only when the tree changes (another address, a banner, another band of width).
// The window of T-200 is the way back: it is allowed where the block is not (no address, a refused layout), and never while a tree is about to be set (a set closes the windows).
import { PILOT_IDS, NEXT_MODULE, type PilotLayout } from "./page-layout.ts";

/** The theme of the console's layouts, as install.ts writes it (a `layout.set` replaces the shown layout, which carried it). */
export const NEXT_THEME = "graphite";
export const STACK = "console-next-stack";
export const CHILDREN = { page: "console-next-page", pilot: PILOT_IDS.root } as const;

/** The tree for `layout.set`: the page's block as installed, and the Pilot's blocks, under one stack that shows the Pilot's. */
export function pilotStackLayout(engine: string, pilot: PilotLayout): Record<string, unknown> {
  return {
    id: "root", type: "row", theme: NEXT_THEME, background: "#0F1115", resizable: false, children: [
      { id: STACK, type: "stack", active: CHILDREN.pilot, children: [
        { id: CHILDREN.page, type: "block", content: { mod: NEXT_MODULE, props: { engine } } },
        pilot.layout,
      ] },
    ],
  };
}

export type LayoutAction =
  | { kind: "set"; /** A set closes the windows Herdr has open. */ closesWindows: true }
  | { kind: "select"; child: "page" | "pilot" };

export type LayoutBeat = {
  /** The page « Pilote » is the one shown. */
  shown: boolean;
  /** The tree for this beat, as a text (equal texts are equal trees); nothing when there is no address for the terminal. */
  key: string | null;
};

export class PilotLayoutMode {
  /** The tree the layout holds now (set and not refused), or nothing: not set, or the stack is gone. */
  private applied: string | null = null;
  private on: "page" | "pilot" = "page";
  private refusedKey: string | null = null;
  /** The tree of the set being run. */
  private pending: string | null = null;

  /** The Pilot's blocks are the ones on screen. */
  get block(): boolean { return this.on === "pilot"; }
  /** The layout was refused for the tree of this visit: the page keeps the window and says so. */
  get refused(): boolean { return this.refusedKey !== null; }

  /** The window of the terminal may be open: the page is shown, and either there is no tree or the layout refused it. Never while the block is up, nor while one is about to be set. */
  windowAllowed(beat: LayoutBeat): boolean {
    return beat.shown && !this.block && (beat.key === null || this.refusedKey === beat.key);
  }

  /** The next thing to do for this beat, or nothing. */
  next(beat: LayoutBeat): LayoutAction | null {
    if (!beat.shown) { this.refusedKey = null; return this.on === "pilot" ? { kind: "select", child: "page" } : null; }
    if (beat.key === null) return this.on === "pilot" ? { kind: "select", child: "page" } : null;
    if (this.refusedKey === beat.key) return this.on === "pilot" ? { kind: "select", child: "page" } : null;
    this.pending = beat.key;
    if (this.applied !== beat.key) return { kind: "set", closesWindows: true };
    return this.on === "pilot" ? null : { kind: "select", child: "pilot" };
  }

  /** What running the action gave. A refused set keeps the window; a select that fails says the stack is not there (the layout was switched): the tree is set again. */
  done(action: LayoutAction, ok: boolean): void {
    if (action.kind === "set") {
      if (ok) { this.applied = this.pending; this.on = "pilot"; this.refusedKey = null; } else this.refusedKey = this.pending;
      return;
    }
    if (action.child === "page") { this.on = "page"; if (!ok) this.applied = null; return; }
    if (ok) this.on = "pilot"; else this.applied = null;
  }
}
