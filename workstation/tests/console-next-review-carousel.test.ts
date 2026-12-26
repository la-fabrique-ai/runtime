// T-180.3: the row of steps is a carousel on ONE line, never a menu (rule 3, a state machine on its model): when the pills do not fit, the row keeps a window of them with the step in hand at the
// centre and its neighbours in view, the arrows slide the window without changing the step and are off at the ends, « N sur M » says where we are, and every step stays reachable by the row.
import assert from "node:assert/strict";
import { test } from "node:test";
import { carousel, pillWidth } from "../console/screen-next/ticket/carousel.ts";

const widths = (n: number) => Array.from({ length: n }, (_, i) => pillWidth(`Step title number ${i + 1}`, i % 2 === 0));

test("pills that fit are all drawn, with no arrows and no count", () => {
  const row = carousel(widths(3), 1400, 1, null);
  assert.deepEqual([row.overflow, row.first, row.last, row.canPrev, row.canNext], [false, 0, 2, false, false]);
});

test("pills that do not fit stay in a window on one line: the step in hand at the middle, the one before and the one after beside it, « 3 sur 7 »", () => {
  const w = widths(7);
  const row = carousel(w, 900, 2, null);
  assert.equal(row.overflow, true);
  assert.ok(row.first <= 1 && row.last >= 3, "the neighbours are in view");
  assert.ok(row.last - row.first + 1 < 7, "not every pill is drawn: the rest is one slide away, not in a menu");
  assert.deepEqual([row.position, row.total], [3, 7]);
  const used = w.slice(row.first, row.last + 1).reduce((n, x) => n + x + 8, -8);
  assert.ok(used <= 900, "the drawn pills fit the room that is left by the arrows and the count");
});

test("the arrows are off at the ends, and sliding does not change the step", () => {
  const w = widths(9);
  const first = carousel(w, 800, 0, null);
  assert.deepEqual([first.first, first.canPrev, first.canNext], [0, false, true]);
  const last = carousel(w, 800, 8, null);
  assert.deepEqual([last.last, last.canPrev, last.canNext], [8, true, false]);
  const slid = carousel(w, 800, 4, 6);
  assert.deepEqual([slid.first, slid.position], [6, 5], "the row starts at 6 and the step in hand is still the fifth");
  assert.equal(carousel(w, 800, 4, 0).canPrev, false);
});

test("sliding one by one from the start reaches every step, and the last window ends on the last step", () => {
  const w = widths(60);
  const seen = new Set<number>();
  let first = 0;
  for (let i = 0; i < 80; i++) {
    const row = carousel(w, 700, 0, first);
    for (let k = row.first; k <= row.last; k++) seen.add(k);
    if (!row.canNext) break;
    first = row.first + 1;
  }
  assert.equal(seen.size, 60);
});

test("a very narrow room still keeps the step and its two neighbours, and never gives a second line (the row clips)", () => {
  const row = carousel(widths(7), 320, 3, null);
  assert.ok(row.first <= 2 && row.last >= 4);
});
