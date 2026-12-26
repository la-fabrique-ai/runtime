// Le changement ouvert d'un ticket parti (T-146, sous-tâche 1) : sa raison « à vous », sa place parmi les autres, et la marque lue
// avec son auteur, son heure, le fichier et la version (machine à états et contrat de lecture). Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reasonOk, stageAndState, type StateInput } from "../src/ticket/stage-state.ts";
import { parseTicket } from "../src/ticket/model.ts";
import type { Request } from "../src/ticket/model.ts";

const AT = "2026-12-23T10:00:00.000Z";
const base = (over: Partial<StateInput> = {}): StateInput => ({
  status: "dev", prep: null, held: false, requests: [], revisions: [], comments: [], refusedFixes: 0, problems: [],
  dependsOn: [], retained: false, subtasks: [], paused: [], ready: 0, working: 1, ...over,
});
const ask: Request = { id: "1", ticket: "T-1", subtask: "T-1.1", text: "?", recommended: null, answer: null, at: AT, context: null, revision: 0, answeredAt: null, answeredBy: null };

test("a ticket with a change open is « you », reason change, since the request, at every stage after the launch; its stage does not move", () => {
  for (const status of ["dev", "qa", "human-review", "pr-review"]) {
    const open = stageAndState(base({ status, changing: { at: AT } }));
    const none = stageAndState(base({ status }));
    assert.deepEqual([open.state, open.reason, open.since], ["you", { code: "change" }, AT], status);
    assert.equal(open.stage, none.stage, status);
  }
  for (const status of ["done", "cancelled"]) assert.equal(stageAndState(base({ status, changing: { at: AT } })).state, null);
});

test("the pause comes before the change, the change before every other reason", () => {
  const both = stageAndState(base({ changing: { at: AT }, parked: { at: AT } }));
  assert.deepEqual(both.reason, { code: "paused" });
  const r = stageAndState(base({ changing: { at: AT }, requests: [ask], problems: [{ code: "internal" }], refusedFixes: 1, held: true, status: "human-review" }));
  assert.deepEqual(r.reason, { code: "change" });
  assert.ok(reasonOk({ code: "change" }));
});

test("the mark is read with its author, time, file and version, and refused when malformed", () => {
  const t = { id: "T-1", title: "t", description: "d", status: "dev", priority: 0, repositories: [], updatedAt: AT, gesture: null, createdBy: null };
  const stamp = { by: "alice", at: AT, file: "split", revision: 2 };
  assert.deepEqual(parseTicket({ ...t, changing: stamp }).changing, stamp);
  assert.deepEqual(parseTicket({ ...t, changing: { ...stamp, file: "brief" } }).changing, { ...stamp, file: "brief" });
  assert.equal(parseTicket(t).changing, undefined);
  for (const bad of [{ by: "alice", at: AT }, { ...stamp, file: "other" }, { ...stamp, revision: 0 }, { ...stamp, extra: 1 }, { ...stamp, at: "yesterday" }]) {
    assert.throws(() => parseTicket({ ...t, changing: bad }), JSON.stringify(bad));
  }
});
