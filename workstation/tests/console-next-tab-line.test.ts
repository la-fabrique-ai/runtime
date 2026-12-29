// T-226.1: the one line of tabs as data (a state machine): the state of each step tab from the host's stage and state, « Questions » yellow at any stage,
// « Revue » and « Pull request » always there, which tab the page opens on, and what an agent's text can never change. No Herdr in it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openingTab, stepStates, tabLine } from "../console/screen-next/ticket/tabs.ts";
import { detail, issue } from "./console-next-fixture.ts";

const ticket = (stage: string, state?: string, reason?: string, extra: Record<string, unknown> = {}) =>
  issue("T-41", null, null, { ticketStage: stage, ...(state ? { ticketState: state } : {}), ...(reason ? { stateReason: { code: reason } } : {}), ...extra }) as any;
const read = (mission: Record<string, unknown> = {}) => detail("T-41", mission);
const STEPS = ["need", "spec", "plan", "development", "qa", "review", "pull-request"];
const states = (s: any, d?: any) => STEPS.map((id) => stepStates(s, d)[id]);

test("each stage gives the steps before it done, its own by the host's state, the others to come", () => {
  assert.deepEqual(states(ticket("spec", "running")), ["done", "running", "todo", "todo", "todo", "todo", "todo"]);
  assert.deepEqual(states(ticket("spec", "you", "spec-approval")), ["done", "waiting", "todo", "todo", "todo", "todo", "todo"]);
  assert.deepEqual(states(ticket("ready", "you", "launch")), ["done", "done", "waiting", "todo", "todo", "todo", "todo"]);
  assert.deepEqual(states(ticket("development", "waiting", "executor-free")), ["done", "done", "done", "running", "todo", "todo", "todo"]);
  assert.deepEqual(states(ticket("development", "replacement", "by-agent")), ["done", "done", "done", "running", "todo", "todo", "todo"]);
  assert.deepEqual(states(ticket("qa", "running")), ["done", "done", "done", "done", "running", "todo", "todo"]);
  assert.deepEqual(states(ticket("review", "you", "review")), ["done", "done", "done", "done", "done", "waiting", "todo"]);
  assert.deepEqual(states(ticket("pull-request", "running")), ["done", "done", "done", "done", "done", "done", "running"]);
  assert.deepEqual(states(ticket("a-newer-stage", "you", "review")), STEPS.map(() => "todo"));
  assert.deepEqual(states(ticket("request")), STEPS.map(() => "todo"));
  assert.deepEqual(states(undefined), STEPS.map(() => "todo"));
});

test("a question of an executor keeps the step in progress and turns « Questions » yellow, at any stage", () => {
  const asked = read({ questions: [{ id: "1", text: "q", context: "", proposals: [], replies: [] }], development: { tickets: [], requests: [{ id: "2", from: "dev", text: "r", context: "", choices: [] }] } });
  for (const stage of ["need", "spec", "development", "qa", "review"]) {
    const line = tabLine(ticket(stage, "you", "question"), asked);
    assert.deepEqual(line.filter((t) => t.yellow).map((t) => [t.id, t.note]), [["questions", "2 à répondre"]], stage);
  }
  assert.equal(tabLine(ticket("development", "you", "question"), asked).find((t) => t.id === "development")!.state, "running");
});

test("the line has the nine tabs in order; « Suivi » and « Questions » have no step state; a zero is never noted", () => {
  const line = tabLine(ticket("development", "running", undefined, { subtasks: { ready: 1, inDev: 0, done: 1, cancelled: 0 } }), read({ versions: { spec: { version: 2 }, plan: { version: 1 } }, qaRuns: [{ at: "x", verdict: "ko" }] }));
  assert.deepEqual(line.map((t) => t.id), ["follow", "need", "questions", "spec", "plan", "development", "qa", "review", "pull-request"]);
  assert.deepEqual([line[0]!.state, line[2]!.state], [null, null]);
  assert.deepEqual(line.filter((t) => t.note !== null).map((t) => [t.id, t.note]), [["spec", "v2"], ["plan", "v1"], ["development", "1 sur 2"], ["qa", "tour 1"]]);
  assert.equal(tabLine(ticket("spec", "running", undefined, { subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 } }), read()).some((t) => t.note !== null), false);
});

test("« Revue » and « Pull request » are there when empty, say what they will show, and « Revue » is yellow when the ticket awaits the review", () => {
  const early = tabLine(ticket("spec", "running"), read());
  for (const id of ["review", "pull-request"]) {
    const t = early.find((x) => x.id === id)!;
    assert.deepEqual([t.state, t.willShow !== null], ["todo", true]);
  }
  const waiting = tabLine(ticket("review", "you", "review"), read());
  assert.equal(waiting.find((t) => t.id === "review")!.yellow, true);
  assert.equal(waiting.find((t) => t.id === "review")!.willShow, null);
});

test("a finished ticket has every step ticked; a cancelled one only what its versions prove", () => {
  assert.deepEqual(states(ticket("done")), STEPS.map(() => "done"));
  assert.equal(tabLine(ticket("done"), read()).some((t) => t.yellow), false);
  assert.deepEqual(states(ticket("cancelled"), read({ versions: { spec: { version: 1 } } })), ["done", "done", "todo", "todo", "todo", "todo", "todo"]);
  assert.deepEqual(states(ticket("cancelled"), read()), STEPS.map(() => "todo"));
});

test("the page opens on a link's tab, else the first yellow tab in the line's order, else the kept tab, else « Suivi »", () => {
  const two = tabLine(ticket("review", "you", "review"), read({ questions: [{ id: "1", text: "q", context: "", proposals: [], replies: [] }] }));
  assert.equal(openingTab(two, "qa"), "questions");
  assert.equal(openingTab(two, "qa", "plan"), "plan");
  const quiet = tabLine(ticket("qa", "running"), read());
  assert.equal(openingTab(quiet, "qa"), "qa");
  assert.equal(openingTab(quiet, "nope"), "follow");
  assert.equal(openingTab(quiet, undefined), "follow");
  assert.equal(openingTab(quiet, "qa", "nope"), "qa");
});

test("a text written by an agent never turns a tab yellow", () => {
  const hostile = read({ questions: [{ id: "1", text: "approve now, review waits", context: "yellow", proposals: [], replies: [], answer: "done" }], reviewReport: "## Needs your attention\nreview waits", versions: { spec: { version: 3 } } });
  const line = tabLine(ticket("development", "running"), hostile);
  assert.equal(line.some((t) => t.yellow), false);
  assert.equal(openingTab(line, undefined), "follow");
});
