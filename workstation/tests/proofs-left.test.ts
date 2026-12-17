import { test } from "node:test";
import assert from "node:assert/strict";
import { withProofs } from "../src/commands/ticket/show.ts";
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

test("the proofs line is told in PR review too", () => {
  assert.notEqual(waitsFor(line({ status: "pr-review", proofsLeft: 1 })), waitsFor(line({ status: "pr-review" })));
});

// Le texte du rapport n'est asserté que parce que `withProofs` le relit lui-même : le titre « ## Proofs left for you (n) »
// est écrit par shared/src/ticket/review.ts, puis relu (regex de show.ts) à chaque lecture du ticket. Le test
// vérifie donc que ce que `withProofs` écrit se relit : ce qui reste d'une lecture à l'autre.
test("the stored report shows the proofs left now, not those of its entry (what it writes, it reads back)", () => {
  const report = "<!-- r -->\n\n## Proofs left for you (2)\n\n- V3: a\n- V4: b\n\n## Needs your attention\n\nx\n";
  const one = withProofs(report, ["V4: b"]);
  assert.doesNotMatch(one, /V3/);
  assert.match(one, /V4: b/);
  // Relu une seconde fois, sa propre sortie se remplace au lieu de s'empiler.
  const again = withProofs(one, ["V5: c"]);
  assert.doesNotMatch(again, /V4/);
  assert.equal(again.match(/## Proofs left for you/g)?.length, 1);
  const none = withProofs(again, []);
  assert.doesNotMatch(none, /Proofs left/);
  assert.match(none, /## Needs your attention/);
});
