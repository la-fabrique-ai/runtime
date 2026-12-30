import assert from "node:assert/strict";
import { test } from "node:test";
import { HALF, PILOT_PANEL_PX, WIDE, layoutWidth, pageWidth, widthsFor, widthsKey } from "../console/screen-next/state/widths.ts";

// The page's width with the Pilot's panel: a pure function every page reads through widthsFor (T-258).
test("page width: the window less the rail, the menu and the panel when it is beside; the window's own when it goes over", () => {
  const w = widthsFor(WIDE);
  assert.equal(pageWidth(WIDE, true), WIDE - w.railPx - w.menuPx - PILOT_PANEL_PX);
  assert.equal(pageWidth(WIDE, false), WIDE - w.railPx - w.menuPx);
  assert.equal(widthsFor(1359, true).panelBeside, false);
  assert.equal(widthsFor(1360, true).panelBeside, true);
  assert.equal(widthsFor(HALF, true).panelBeside, false);
  assert.equal(layoutWidth(1359, widthsFor(1359, true).panelBeside), 1359);
});

test("page width: the column, the gestures and the outline follow the page's width, the menu and the rail the window's", () => {
  const open = widthsFor(WIDE, true), shut = widthsFor(WIDE);
  assert.deepEqual([open.sideBeside, open.gesturesBelow, open.outline], [false, true, true]);
  assert.deepEqual([shut.sideBeside, shut.gesturesBelow, shut.outline], [true, false, true]);
  assert.deepEqual([open.railPx, open.menuPx, open.menuIcons], [shut.railPx, shut.menuPx, shut.menuIcons]);
  // 1 360 px less the panel is 1 020 px: over 960 px, so the outline stays; at 1 280 px the panel is over and nothing moves.
  assert.equal(widthsFor(1360, true).outline, true);
  assert.equal(widthsFor(1280, true).outline, true);
  assert.deepEqual(widthsFor(1280, true), widthsFor(1280));
});

test("page width: a page with no panel draws as before, at the two reference widths", () => {
  assert.deepEqual(widthsFor(WIDE, false), { railPx: 60, menuPx: 216, menuIcons: false, sideBeside: true, gesturesBelow: false, panelOver: false, outline: true, panelBeside: false });
  assert.deepEqual(widthsFor(HALF), { railPx: 60, menuPx: 192, menuIcons: false, sideBeside: false, gesturesBelow: true, panelOver: true, outline: false, panelBeside: false });
});

test("page width: the key changes when the panel opens or closes beside the page, not when it opens over it", () => {
  assert.notEqual(widthsKey(WIDE, true), widthsKey(WIDE, false));
  assert.equal(widthsKey(1000, true), widthsKey(1000, false));
  assert.equal(widthsKey(HALF, true), widthsKey(HALF, false));
  // A window that changes size with the panel open redraws where the page crosses a threshold: 1 540 px less 340 is 1 200.
  assert.notEqual(widthsKey(1539, true), widthsKey(1540, true));
  assert.equal(widthsKey(1400, true), widthsKey(1440, true));
});
