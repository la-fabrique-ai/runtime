// The Herdr side of the page « Pilote » in blocks (T-201.2): runs the actions of `PilotLayoutMode` (`layout.set`, `layout.select`, from the module, as the old console does: nothing
// is written at installation), and opens the column as a window over the terminal when the window is too narrow to hold it beside. A `layout.set` closes the windows Herdr has open:
// the windows this file opened are forgotten then, and the one of the terminal is the page's own (`pilot-window.ts`), which `leave()`s.
import { closeOverlay, openOverlay, run } from "herdr";
import { CHILDREN, PilotLayoutMode, STACK, pilotStackLayout, type LayoutBeat } from "../pilot/layout-mode.ts";
import { NEXT_MODULE, type PilotLayout } from "../pilot/page-layout.ts";

const COLUMN_KEY = "console-pilot-column";

export class PilotLayoutDriver {
  readonly mode = new PilotLayoutMode();
  private columnId: string | null = null;
  private beat: LayoutBeat = { shown: false, key: null };

  /** The window of the terminal may be open (as of the last beat). */
  get windowOk(): boolean { return this.mode.windowAllowed(this.beat); }

  /** The timer's beat: brings the layout to what the page asks. `tree`: the tree for this beat, nothing without an address. `onSet`: the windows are closed by the set. */
  step(shown: boolean, engine: string, tree: PilotLayout | null, onSet: () => void): void {
    const beat: LayoutBeat = this.beat = { shown, key: tree === null ? null : JSON.stringify(tree.layout) };
    for (let i = 0; i < 3; i++) {
      const action = this.mode.next(beat);
      if (action === null) return;
      let ok = true;
      try {
        if (action.kind === "set") { run("layout.set", { layout: pilotStackLayout(engine, tree!) }); this.columnId = null; onSet(); }
        else run("layout.select", { stack: STACK, child: action.child === "pilot" ? CHILDREN.pilot : CHILDREN.page });
      } catch { ok = false; }
      this.mode.done(action, ok);
    }
  }

  /** A part asks to leave the page: the page's child is selected whatever this copy knows of the layout (a part has no machine of its own; the page's copy reconciles at its beat). */
  back(): void {
    try { run("layout.select", { stack: STACK, child: CHILDREN.page }); } catch { /* no stack: the page is already the one shown */ }
  }

  /** The column over the terminal: open while the human asked for it and the block is up in a narrow window; closed otherwise. */
  column(want: boolean, engine: string, place: { width: number; height: number; at: { x: number; y: number } }): void {
    if (!want || !this.mode.block) {
      if (this.columnId !== null) { try { closeOverlay(this.columnId); } catch { /* already closed */ } this.columnId = null; }
      return;
    }
    if (this.columnId !== null) return;
    this.columnId = openOverlay({
      kind: "window", key: COLUMN_KEY, width: place.width, height: place.height, at: place.at,
      layout: { id: "mc-pilot-column", type: "block", content: { mod: NEXT_MODULE, props: { engine, part: "column" } } },
    });
  }
}
