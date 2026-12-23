// La pause d'un ticket (T-145, sous-tâche 1) : sa raison passe avant toutes les autres, la liste des états n'a plus
// de valeur « en pause », la marque se lit à son auteur et à son heure. Règle 3 (machine à états) et règle 2 (contrat de lecture).
import { test } from "node:test";
import assert from "node:assert/strict";
import { heldByHuman, reasonOk, REASONS, STATES, stageAndState, type StateInput } from "../src/ticket/stage-state.ts";
import { parseTicket } from "../src/ticket/model.ts";
import { waitLines } from "../src/ticket/depends.ts";
import type { Request } from "../src/ticket/model.ts";

const AT = "2026-12-23T10:00:00.000Z";
const base = (over: Partial<StateInput> = {}): StateInput => ({
  status: "dev", prep: null, held: false, requests: [], revisions: [], comments: [], refusedFixes: 0, problems: [],
  dependsOn: [], retained: false, subtasks: [], paused: [], ready: 0, working: 1, ...over,
});
const ask: Request = { id: "1", ticket: "T-1", subtask: "T-1.1", text: "?", recommended: null, answer: null, at: AT, context: null, revision: 0, answeredAt: null, answeredBy: null };

test("the list of states has no « paused » value: four remain", () => {
  assert.deepEqual([...STATES], ["you", "replacement", "waiting", "running"]);
});

test("a paused ticket is « you », reason paused, since the pause, at every stage", () => {
  for (const status of ["todo", "spec", "dev", "qa", "human-review", "pr-review"]) {
    const r = stageAndState(base({ status, parked: { at: AT } }));
    assert.deepEqual([r.state, r.reason, r.since], ["you", { code: "paused" }, AT], status);
  }
  for (const status of ["done", "cancelled"]) assert.equal(stageAndState(base({ status, parked: { at: AT } })).state, null);
});

test("the reason paused comes before every other, an open question included", () => {
  const r = stageAndState(base({ requests: [ask], parked: { at: AT }, problems: [{ code: "internal" }], refusedFixes: 1, held: true, status: "human-review" }));
  assert.deepEqual(r.reason, { code: "paused" });
  assert.deepEqual(stageAndState(base({ requests: [ask] })).reason, { code: "answer" });
});

test("what the human holds back is told by the code of the reason", () => {
  assert.deepEqual(REASONS.filter((c) => heldByHuman({ code: c })), ["launch", "paused"]);
  assert.equal(heldByHuman(null), false);
  assert.ok(reasonOk({ code: "paused" }));
});

test("the mark is read with its author and time, and refused when malformed", () => {
  const t = { id: "T-1", title: "t", description: "d", status: "dev", priority: 0, repositories: [], updatedAt: AT, gesture: null, createdBy: null };
  assert.deepEqual(parseTicket({ ...t, parked: { by: "alice", at: AT } }).parked, { by: "alice", at: AT });
  assert.equal(parseTicket(t).parked, undefined);
  assert.throws(() => parseTicket({ ...t, parked: { by: "alice" } }));
});

test("a ticket that waits for a paused ticket says which is paused", () => {
  const mk = (id: string, over: object) => parseTicket({ id, title: "t", description: "d", status: "dev", priority: 0, repositories: [], updatedAt: AT, gesture: null, createdBy: null, ...over });
  const a = mk("T-1", { parked: { by: "alice", at: AT } });
  const b = mk("T-2", { dependsOn: ["T-1"] });
  assert.deepEqual(waitLines(b, new Map([[a.id, a], [b.id, b]])), [{ id: "T-1", status: "dev", satisfied: false, parked: true }]);
  const free = mk("T-1", {});
  assert.deepEqual(waitLines(b, new Map([[free.id, free]])), [{ id: "T-1", status: "dev", satisfied: false }]);
});
