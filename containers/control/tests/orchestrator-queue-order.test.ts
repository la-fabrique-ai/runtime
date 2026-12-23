// La fonction d'ordre de la file (T-134.1) : le rang, puis dans un rang la priorité effective, puis (tickets
// commencés) le moins de sous-tâches restantes, puis le ticket le plus ancien. Règle 7 : plusieurs appelants en dépendent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { queueOrder, RANK, ticketNumber, type Rank } from "../src/orchestrator/rule.ts";
import type { Ticket } from "../../../shared/src/ticket/model.ts";

const ticket = (id: string, priority: 0 | 1 | 2 | 3 | 4 = 2): Ticket =>
  ({ id, title: id, description: "", status: "dev", priority, repositories: [], updatedAt: "", gesture: null, createdBy: null });
type Item = { ticket: Ticket; rank: Rank };
const item = (id: string, rank: Rank, priority: 0 | 1 | 2 | 3 | 4 = 2): Item => ({ ticket: ticket(id, priority), rank });
const ids = (xs: Item[]) => xs.map((x) => x.ticket.id);
const order = (xs: Item[], ctx = {}) => ids(queueOrder(xs, (x) => x.rank, ctx));

test("the rank comes before the priority: replacements, QA, begun, fresh, notebook", () => {
  const items = [
    item("T-1", RANK.notebook, 1), item("T-2", RANK.fresh, 1), item("T-3", RANK.begun, 4),
    item("T-4", RANK.qa, 4), item("T-5", RANK.rebase, 0),
  ];
  assert.deepEqual(order(items), ["T-5", "T-4", "T-3", "T-2", "T-1"]);
});

test("in a rank the priority goes first: 1 to 4, then 0; the effective priority replaces the own one", () => {
  const items = [item("T-1", RANK.fresh, 0), item("T-2", RANK.fresh, 4), item("T-3", RANK.fresh, 2), item("T-4", RANK.fresh, 3)];
  assert.deepEqual(order(items), ["T-3", "T-4", "T-2", "T-1"]);
  const effective = new Map([["T-4", { priority: 1, for: "T-9" }]]);
  assert.deepEqual(order(items, { effective }), ["T-4", "T-3", "T-2", "T-1"]);
});

test("begun tickets: fewer remaining sub-tasks first, only inside the begun rank", () => {
  const remaining = new Map([["T-1", 3], ["T-2", 1], ["T-3", 2]]);
  const begun = [item("T-1", RANK.begun), item("T-2", RANK.begun), item("T-3", RANK.begun)];
  assert.deepEqual(order(begun, { remaining }), ["T-2", "T-3", "T-1"]);
  // Un développement neuf ne compte pas ses sous-tâches : le numéro tranche.
  const fresh = [item("T-1", RANK.fresh), item("T-2", RANK.fresh), item("T-3", RANK.fresh)];
  assert.deepEqual(order(fresh, { remaining }), ["T-1", "T-2", "T-3"]);
});

test("the priority goes before the remaining sub-tasks", () => {
  const remaining = new Map([["T-1", 1], ["T-2", 5]]);
  assert.deepEqual(order([item("T-1", RANK.begun, 3), item("T-2", RANK.begun, 1)], { remaining }), ["T-2", "T-1"]);
});

test("the oldest ticket wins a tie, by number and not as text", () => {
  assert.deepEqual(order([item("T-100", RANK.qa), item("T-9", RANK.qa), item("T-20", RANK.qa)]), ["T-9", "T-20", "T-100"]);
  assert.equal(ticketNumber("T-134.2"), 134);
  assert.equal(ticketNumber("T-7"), 7);
});

test("the sort is stable for the same ticket and does not touch its input", () => {
  const items = [
    { ticket: ticket("T-1"), rank: RANK.fresh as Rank, tag: "a" }, { ticket: ticket("T-1"), rank: RANK.fresh as Rank, tag: "b" },
  ];
  const sorted = queueOrder(items, (x) => x.rank);
  assert.deepEqual(sorted.map((x) => x.tag), ["a", "b"]);
  assert.notEqual(sorted, items);
});
