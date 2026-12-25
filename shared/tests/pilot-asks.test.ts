// T-161.2 : le compte des lignes sans dépôt et la renonciation, lus des notes du ticket. Une logique dont plusieurs lecteurs dépendent
// (raison 7) et un contrat (raison 2) : les deux raisons neuves passent la forme que le poste vérifie, sans clé de plus.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pilotAsks, ASKS_MAX } from "../src/ticket/pilot-asks.ts";
import { pilotOwes } from "../src/ticket/preparation.ts";
import { reasonOk, stageAndState, type StateInput } from "../src/ticket/stage-state.ts";
import type { Comment, Preparation } from "../src/ticket/model.ts";

const note = (text: string, at: string, author = "orchestrator"): Comment =>
  ({ id: at, ticket: "T-1", author, kind: "note", subtask: null, at, text, gesture: null, by: null });
const T = (m: number) => `2026-12-23T22:${String(m).padStart(2, "0")}:00.000Z`;
const prep: Preparation = { ticket: "T-1", phase: "spec-writing", at: T(0), openedBy: null, interviewEndedAt: T(0), pilotReadAt: null, pilotWroteAt: null };

test("the count is the lines typed since the last reset or deposit; a note of an agent counts for nothing", () => {
  const notes = [note("[forge pilot] asked", T(1)), note("[forge pilot] asked", T(12)), note("[forge pilot] asked", T(1), "pilot"), note("[forge pilot] asked now", T(13))];
  assert.deepEqual(pilotAsks(notes, null), { count: 2, lastAt: T(12), gaveUp: null });
  assert.equal(pilotAsks([...notes, note("[forge pilot] reset", T(14))], null).count, 0);
  assert.equal(pilotAsks(notes, T(5)).count, 1, "a deposit of the Pilot starts the count again");
  assert.equal(ASKS_MAX, 3);
});

test("a ticket the Pilot gave up is no longer owed, until a reset or a deposit", () => {
  const given = [note("[forge pilot] asked", T(1)), note("[forge pilot] gave up silent", T(30))];
  assert.deepEqual(pilotAsks(given, null).gaveUp, { code: "silent", at: T(30) });
  assert.notEqual(pilotOwes(prep, [], []), null);
  assert.equal(pilotOwes(prep, [], given), null);
  assert.notEqual(pilotOwes(prep, [], [...given, note("[forge pilot] reset", T(31))]), null);
  assert.equal(pilotAsks([...given, note("[forge pilot] gave up forever", T(40))], null).gaveUp?.code, "silent", "an unknown code is ignored");
});

const base = (more: Partial<StateInput>): StateInput => ({
  status: "spec", prep, held: false, requests: [], revisions: [], comments: [], refusedFixes: 0, problems: [], dependsOn: [], retained: false, subtasks: [], paused: [], ready: 0, working: 0, ...more,
});

test("the two reasons are 'to you', with the time of the note; the form a station checks lets them pass, and no key more", () => {
  for (const [code, reason] of [["silent", "pilot-silent"], ["stuck", "pilot-stuck"]] as const) {
    const r = stageAndState(base({ pilotGaveUp: { code, at: T(30) } }));
    assert.deepEqual([r.state, r.reason, r.since], ["you", { code: reason }, T(30)]);
    assert.equal(reasonOk({ code: reason }), true);
    assert.equal(reasonOk({ code: reason, extra: 1 }), false);
  }
  assert.notEqual(stageAndState(base({})).reason?.code, "pilot-silent");
});
