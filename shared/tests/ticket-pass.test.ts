// Quels tickets passent devant la file (T-134) : un ticket marqué non terminé, et ceux qu'il attend, de proche en proche.
// Règle 7 : plusieurs appelants (le tour, le geste) en dépendent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { passedTickets } from "../src/ticket/pass.ts";
import { parseTicket } from "../src/ticket/model.ts";

const T = (id: string, status = "dev", dependsOn: string[] = [], pass?: { at: string }) => ({ id, status, dependsOn, ...(pass ? { pass } : {}) });
const AT = "2026-12-23T10:00:00.000Z";

test("a marked ticket passes, a finished or cancelled one does not: the mark ends with the ticket", () => {
  const r = passedTickets([T("T-1", "dev", [], { at: AT }), T("T-2", "done", [], { at: AT }), T("T-3", "cancelled", [], { at: AT }), T("T-4")]);
  assert.deepEqual([...r.keys()], ["T-1"]);
  assert.deepEqual(r.get("T-1"), { at: AT, marked: true });
});

test("the tickets a marked ticket waits for pass with it, without the mark, from one wait to the next", () => {
  const r = passedTickets([T("T-1", "dev", [], undefined), T("T-2", "dev", ["T-1"]), T("T-3", "dev", ["T-2"], { at: AT }), T("T-4", "done"), T("T-5", "dev", ["T-4"], { at: AT })]);
  assert.deepEqual(r.get("T-2"), { at: AT, marked: false });
  assert.deepEqual(r.get("T-1"), { at: AT, marked: false });
  // Un ticket attendu déjà terminé ne passe pas.
  assert.equal(r.has("T-4"), false);
});

test("a ticket that is marked itself keeps its own mark, and a loop of waits ends", () => {
  const LATER = "2026-12-23T11:00:00.000Z";
  const r = passedTickets([T("T-1", "dev", ["T-2"], { at: LATER }), T("T-2", "dev", ["T-1"], { at: AT })]);
  assert.deepEqual(r.get("T-1"), { at: LATER, marked: true });
  assert.deepEqual(r.get("T-2"), { at: AT, marked: true });
});

test("a ticket waited for by two marked tickets takes the older mark", () => {
  const LATER = "2026-12-23T11:00:00.000Z";
  const r = passedTickets([T("T-1"), T("T-2", "dev", ["T-1"], { at: LATER }), T("T-3", "dev", ["T-1"], { at: AT })]);
  assert.deepEqual(r.get("T-1"), { at: AT, marked: false });
});

// Règle 2 : la forme de la marque que le connecteur échange (la mission interrompue en fait partie).
test("the pass mark of a ticket is read as {by, at, interrupted?} and nothing else", () => {
  const base = { id: "T-1", title: "t", description: "", status: "dev", priority: 2, repositories: [], updatedAt: AT, gesture: null, createdBy: null };
  const ok = parseTicket({ ...base, pass: { by: "human", at: AT, interrupted: { ticket: "T-2", subtask: "T-2.1", mission: "dev" } } });
  assert.equal(ok.pass?.interrupted?.mission, "dev");
  assert.equal(parseTicket({ ...base, pass: { by: "human", at: AT, interrupted: { ticket: "T-2", subtask: null, mission: "qa" } } }).pass?.interrupted?.subtask, null);
  for (const bad of [{ by: "a\nb", at: AT }, { by: "h", at: "yesterday" }, { by: "h", at: AT, extra: 1 }, { by: "h", at: AT, interrupted: { ticket: "T-2", subtask: null, mission: "nap" } }]) {
    assert.throws(() => parseTicket({ ...base, pass: bad }));
  }
});
