// A boundary of the page « Tickets » (T-178.1): the title of a ticket and the name of a brief are texts of agents or of the host. They are shown as data and decide nothing:
// not the filter a ticket is in, not the words of its pills or of its sentence, not a colour, not its place in the order.
import assert from "node:assert/strict";
import { test } from "node:test";
import { categoryOf } from "../console/screen-next/tickets/category.ts";
import { rowOf, secondLine } from "../console/screen-next/tickets/row.ts";
import { ordered } from "../console/screen-next/tickets/list-model.ts";
import { T0 } from "./console-next-fixture.ts";

const base = (key: string, more: Record<string, unknown> = {}) => ({ key, status: "x", host: "a", ticketStage: "development", ticketState: "running", priority: 3, ...more }) as any;
const TEXTS = ["Terminé", "done cancelled you", "À vous · En pause", "Annulé le 24 novembre", "urgente", "constructor __proto__", "#FF0000 <b>x</b>"];

test("a title or a brief's name that says « terminé », « à vous » or a colour changes no category, no pill, no colour and no sentence", () => {
  const plain = rowOf(base("T-1", { title: "plain", briefs: ["set/a.md"] }), T0);
  for (const text of TEXTS) {
    const row = rowOf(base("T-1", { title: text, briefs: [`${text.replace(/[^a-z]/gi, "") || "x"}/a.md`] }), T0);
    assert.equal(categoryOf(base("T-1", { title: text })), "running");
    assert.deepEqual([row.category, row.stage, row.state, row.priority, row.sentence], [plain.category, plain.stage, plain.state, plain.priority, plain.sentence]);
    assert.equal(row.title, text, "shown as it is");
  }
});

test("the order is the host's words, numbers and dates: a title that sounds urgent or recent does not move a ticket", () => {
  const rows = ["Urgent !!! first", "zzz", "2099-12-31 newest"].map((title, i) => rowOf(base(`T-${i + 1}`, { title, updatedAt: new Date(T0 - i * 86_400_000).toISOString() }), T0));
  assert.deepEqual(ordered(rows, "recent").map((r) => r.key), ["T-1", "T-2", "T-3"]);
  assert.deepEqual(ordered(rows, "priority").map((r) => r.key), ["T-1", "T-2", "T-3"]);
});

test("a word of the host that the screen does not know says nothing it was not given: no state pill, no sentence, no colour from a stage or a state it cannot name", () => {
  const row = rowOf(base("T-2", { title: "x", ticketState: "a-newer-state", stateReason: { code: "a-newer-reason" } }), T0);
  assert.equal(row.category, "other");
  assert.equal(row.state, null);
  assert.equal(row.sentence, "");
  assert.equal(secondLine(rowOf(base("T-3", { title: "x", ticketStage: "done", ticketState: undefined }), T0)), "");
});
