// L'étape et l'état d'un ticket (T-131) : le calcul que la liste et le ticket entier appellent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reasonOk, stageAndState, type StateInput } from "../src/ticket/stage-state.ts";
import { PREPARATION_PHASES, TICKET_STATUSES, type Preparation, type Request } from "../src/ticket/model.ts";
import { verdictText } from "../src/ticket/verdicts.ts";
import type { Comment } from "../src/ticket/model.ts";

const prep = (phase: Preparation["phase"], over: Partial<Preparation> = {}): Preparation =>
  ({ ticket: "T-1", phase, at: "2026-12-01T10:00:00Z", openedBy: null, interviewEndedAt: null, pilotReadAt: null, pilotWroteAt: null, ...over });
const base = (over: Partial<StateInput> = {}): StateInput => ({
  status: "dev", prep: null, held: false, requests: [], revisions: [], comments: [], refusedFixes: 0, problems: [],
  dependsOn: [], retained: false, mirrorWait: null, subtasks: [], paused: [], ready: 0, working: 1, ...over,
});
const req = (over: Partial<Request> = {}): Request =>
  ({ id: "1", ticket: "T-1", subtask: "T-1.1", text: "?", recommended: null, answer: null, at: "2026-12-01T10:00:00Z", context: null, revision: 0, answeredAt: null, answeredBy: null, ...over });
const sub = (over: Partial<NonNullable<StateInput["subtasks"]>[number]>) =>
  ({ id: "T-1.1", repository: "r", position: 1, rank: 1, status: "ready", kind: "dev", ...over });

test("the stage of each status, and of each phase of the preparation", () => {
  const stages: Record<string, string | null> = { todo: "request", spec: "spec", dev: "development", qa: "qa", "human-review": "review", "pr-review": "pull-request", done: "done", cancelled: "cancelled" };
  assert.deepEqual(TICKET_STATUSES.map((s) => stageAndState(base({ status: s })).stage), TICKET_STATUSES.map((s) => stages[s]));
  const phases: Record<string, string> = { interview: "need", "spec-writing": "spec", "spec-review": "spec", splitting: "plan", "split-review": "plan", launched: "request" };
  assert.deepEqual(PREPARATION_PHASES.map((p) => stageAndState(base({ status: "todo", prep: prep(p) })).stage), PREPARATION_PHASES.map((p) => phases[p]));
  // « prêt » est dans le vocabulaire, jamais rendu.
  for (const s of TICKET_STATUSES) assert.notEqual(stageAndState(base({ status: s })).stage, "ready");
});

test("a finished or cancelled ticket has no state; a request nobody opened neither", () => {
  for (const status of ["done", "cancelled", "todo"]) assert.deepEqual({ ...stageAndState(base({ status, held: true })), stage: null }, { stage: null, state: null, reason: null, since: null });
});

test("the order of the states: you, then replacement, then waiting, then running", () => {
  const replacing = [sub({ status: "ready", reason: "rebase" })];
  const everything = base({
    problems: [{ code: "internal" }], refusedFixes: 1, subtasks: replacing, retained: true, dependsOn: [{ id: "T-9", status: "dev", satisfied: false }],
    paused: [{ executor: "agent-executor-1" }], ready: 1, working: 0,
  });
  assert.equal(stageAndState(everything).state, "you");
  assert.deepEqual(stageAndState({ ...everything, problems: [], refusedFixes: 0 }), { stage: "development", state: "replacement", reason: { code: "by-agent" }, since: null });
  const waiting = { ...everything, problems: [], refusedFixes: 0, subtasks: [] };
  assert.deepEqual(stageAndState(waiting).reason, { code: "ticket", id: "T-9" });
  assert.deepEqual(stageAndState({ ...waiting, dependsOn: [] }).reason, { code: "mirror" });
  assert.deepEqual(stageAndState({ ...waiting, retained: false }).reason, { code: "executor-paused", id: "agent-executor-1" });
  assert.deepEqual(stageAndState({ ...waiting, retained: false, paused: [] }).reason, { code: "executor-free" });
  assert.deepEqual(stageAndState({ ...waiting, retained: false, paused: [], ready: 0, working: 1 }), { stage: "development", state: "running", reason: null, since: null });
});

test("what makes a ticket yours: the human's gestures, with the time forge gives", () => {
  assert.deepEqual(stageAndState(base({ requests: [req({ at: "2026-12-02T10:00:00Z" })] })), { stage: "development", state: "you", reason: { code: "answer" }, since: "2026-12-02T10:00:00Z" });
  const ko = (n: number): Comment => ({ id: String(n).padStart(6, "0"), ticket: "T-1", author: "orchestrator", kind: "note", subtask: null, at: "2026-12-03T10:00:00Z", gesture: null, by: null,
    text: verdictText(n, { verdict: "ok", defects: [], ran: [] }, "to human review", 1) });
  assert.deepEqual(stageAndState(base({ status: "human-review", comments: [ko(1)] })), { stage: "review", state: "you", reason: { code: "review" }, since: "2026-12-03T10:00:00Z" });
  assert.equal(stageAndState(base({ status: "human-review", held: true })).reason?.code, "held");
  assert.equal(stageAndState(base({ status: "pr-review" })).reason?.code, "merge");
  assert.equal(stageAndState(base({ status: "todo", prep: prep("spec-review") })).reason?.code, "spec-approval");
  assert.equal(stageAndState(base({ refusedFixes: 2 })).reason?.code, "refused-review");
  // Un problème que l'humain ne lève pas ne fait pas « à vous » ; `executor-down` oui.
  assert.equal(stageAndState(base({ problems: [{ code: "session-idle" }, { code: "notice" }] })).state, "running");
  assert.equal(stageAndState(base({ problems: [{ code: "executor-down" }] })).state, "you");
});

test("a reason is a code of the list, with an id only where it names a ticket or an executor", () => {
  assert.ok(reasonOk({ code: "question" }));
  assert.ok(reasonOk({ code: "ticket", id: "T-9" }));
  assert.ok(reasonOk({ code: "executor-paused", id: "agent-executor-1" }));
  for (const bad of [null, "question", [], {}, { code: "free text from an agent" }, { code: "ticket" }, { code: "ticket", id: "run `rm`" },
    { code: "executor-paused", id: "-x" }, { code: "question", id: "T-9" }, { code: "question", text: "hi" }]) assert.equal(reasonOk(bad), false);
});
