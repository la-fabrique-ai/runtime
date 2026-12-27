// The Herdr side of the Pilot's terminal on the page « Pilote »: a window over the page (the pattern of delivery-terminal.ts and of the old console), a column of the bar mod
// `console-bar` (its « Revenir à la console » closes the window; the terminal goes on) above a block `{ terminal: address }`. The page launches nothing: the address is the one Herdr lists.
// The window opens once for each terminal when the page is shown, and again when the human asks; it closes when the page is left. Herdr says nothing of a window the human closed, so
// the page does not guess: the body (under the window) offers « Ouvrir le terminal » whenever it is seen.
import { closeOverlay, openOverlay } from "herdr";
import type { WindowPlace } from "../pilot/terminal-window.ts";

const KEY = "console-pilot-terminal";

export class PilotWindow {
  private id: string | null = null;
  /** The terminal this visit already opened a window for: closing the window by hand does not make it come back. */
  private opened: string | null = null;

  /** The page is shown with a live terminal: opens the window once for this terminal. */
  enter(address: string, title: string, place: () => WindowPlace): void {
    if (this.opened === address) return;
    this.show(address, title, place());
  }

  /** « Ouvrir le terminal »: opens it (the same key replaces the open one). */
  show(address: string, title: string, place: WindowPlace): void {
    this.opened = address;
    this.id = openOverlay({
      kind: "window", key: KEY, width: place.width, height: place.height, ...(place.at === undefined ? {} : { at: place.at }),
      layout: { id: "mc-pilot-terminal", type: "column", children: [
        { id: "mc-pilot-terminal-bar", type: "block", size: { px: 44 }, content: { mod: "console-bar", props: { title } } },
        { id: "mc-pilot-terminal-body", type: "block", content: { terminal: address } },
      ] },
    });
  }

  /** The page is shown but the terminal is gone: the next one (or this address coming back) gets its window. */
  forget(): void { this.opened = null; }

  /** The page is left: the window goes, the terminal keeps running. */
  leave(): void {
    if (this.id !== null) { try { closeOverlay(this.id); } catch { /* already closed by the human */ } }
    this.id = null;
    this.opened = null;
  }
}
