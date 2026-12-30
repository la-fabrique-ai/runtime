// The wheel of a box that scrolls inside a page (T-259): the pure decision, and the rule that no file of shell/ lays its own wheel handler.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { keepsWheel } from "../console/screen-next/shell/wheel.ts";

test("a box whose content overflows keeps the wheel; one that fits leaves it to the page", () => {
  assert.equal(keepsWheel({ axis: "vertical", boxPx: 176, contentPx: 300 }), true);
  assert.equal(keepsWheel({ axis: "vertical", boxPx: 176, contentPx: 176 }), false);
  assert.equal(keepsWheel({ axis: "vertical", boxPx: 176, contentPx: 60 }), false);
});

test("a row that scrolls sideways never keeps the vertical wheel", () => {
  assert.equal(keepsWheel({ axis: "horizontal", boxPx: null, contentPx: 5000 }), false);
  assert.equal(keepsWheel({ axis: "horizontal", boxPx: 40, rows: 99, rowPx: 10 }), false);
});

test("content not known: a bounded box keeps the wheel when it has more rows than fit", () => {
  assert.equal(keepsWheel({ axis: "vertical", boxPx: 200, rows: 11, rowPx: 19 }), true);
  assert.equal(keepsWheel({ axis: "vertical", boxPx: 200, rows: 10, rowPx: 19 }), false);
  assert.equal(keepsWheel({ axis: "vertical", boxPx: 200, rows: 3 }), false);
  assert.equal(keepsWheel({ axis: "vertical", boxPx: null, rows: 2 }), true);
  assert.equal(keepsWheel({ axis: "vertical", boxPx: null, rows: 0 }), false);
});

test("no file of shell/ lays its own wheel handler outside the shared helper", () => {
  const dir = join(import.meta.dirname, "..", "console", "screen-next", "shell");
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".ts") && n !== "wheel.ts")) {
    assert.doesNotMatch(readFileSync(join(dir, name), "utf8"), /on_scroll_wheel/, `${name} lays its own wheel handler`);
  }
});
