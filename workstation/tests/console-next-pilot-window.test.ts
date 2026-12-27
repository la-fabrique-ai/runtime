// T-200.3: where the Pilot's terminal window goes (a pure place from the shell's widths and the window's size): on the body, the header, the banner and the column left visible;
// with no room, or no size known, the window of the delivery (0.8 of the window, centered).
import assert from "node:assert/strict";
import { test } from "node:test";
import { terminalPlace } from "../console/screen-next/pilot/terminal-window.ts";
import { widthsFor } from "../console/screen-next/state/widths.ts";

test("wide window: the window covers the body, between the menu and the column, under the header", () => {
  const w = widthsFor(1440);
  assert.deepEqual(terminalPlace({ width: 1440, height: 900 }, w, false), { width: 1440 - 60 - 216 - 280, height: 900 - 76, at: { x: 276, y: 76 } });
});

test("narrow window: the column is over the page, the body takes the whole width; a banner lowers the window", () => {
  const w = widthsFor(960);
  assert.deepEqual(terminalPlace({ width: 960, height: 700 }, w, true), { width: 960 - 60 - 192, height: 700 - 76 - 48, at: { x: 252, y: 124 } });
});

test("no room or no size: the delivery's window", () => {
  assert.deepEqual(terminalPlace({ width: 0, height: 0 }, widthsFor(1440), false), { width: 0.8, height: 0.8, at: undefined });
  assert.equal(terminalPlace({ width: 700, height: 300 }, widthsFor(700), false).at, undefined);
});
