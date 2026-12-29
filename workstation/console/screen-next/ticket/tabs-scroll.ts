// The line of tabs scrolls sideways at 960 px, and the tab that is open is brought into view. Herdr App's `ScrollHandle.scroll_to_item(index)` reveals the
// zero-based direct child with the smallest scroll needed and consumes the request once after layout; this keeps the one request per change of tab (or of
// ticket), so a redraw never pulls the line back under the human's hand. No Herdr here: the handle is a stand-in in a test.
import type { LineTab, Tab } from "./tabs.ts";

export type Revealer = { scroll_to_item(index: number): void };

export class TabsScroll {
  private last: string | null = null;
  private handle: Revealer | null;
  constructor(handle: Revealer | null) { this.handle = handle; }
  /** The handle is made in `init()`, after this object. */
  use(handle: Revealer | null): void { this.handle = handle; }

  /** Asks for the open tab to be brought into view, once per (ticket, tab); returns the index asked for, or null when nothing was asked. */
  reveal(ticket: string, line: readonly LineTab[], current: Tab): number | null {
    const index = line.findIndex((t) => t.id === current);
    const key = `${ticket}/${current}`;
    if (index < 0 || this.last === key) return null;
    this.last = key;
    this.handle?.scroll_to_item(index);
    return index;
  }
}
