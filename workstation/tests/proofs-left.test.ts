import { test } from "node:test";
import assert from "node:assert/strict";
import { waitsFor, type TicketLine } from "../src/services/host/reading.ts";

// #380 : une lecture qui porte des preuves restantes le dit ; sans elles, la ligne ne change pas.
const line = (more: Partial<TicketLine>): TicketLine => ({
  id: "T-1", title: "t", status: "human-review", priority: 0, waiting: 0, held: false, lastQa: "ok", prs: [],
  subtasks: { ready: 0, inDev: 0, done: 1, cancelled: 0 }, ...more,
});

test("a ticket in human-review with proofs left says so; without, it is the plain review", () => {
  const plain = waitsFor(line({}));
  assert.equal(waitsFor(line({ proofsLeft: 0 })), plain);
  assert.notEqual(waitsFor(line({ proofsLeft: 2 })), plain);
  // Le compte entre dans la ligne : deux preuves et trois ne se lisent pas pareil.
  assert.notEqual(waitsFor(line({ proofsLeft: 2 })), waitsFor(line({ proofsLeft: 3 })));
});
