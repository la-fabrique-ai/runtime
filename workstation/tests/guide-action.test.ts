// Une action de ticket.read : son libellé, et ce que la boucle demande avant de l'envoyer (plan de la
// petite CLI, tâche 2 ; design §6).
import { test } from "node:test";
import assert from "node:assert/strict";
import { labelOf, planAction } from "../src/services/host/action.ts";

const plan = (verb: string, params: Record<string, unknown> = {}) => planAction({ verb, params });

test("nothing to ask: a confirmation", () => {
  assert.deepEqual(plan("ticket.cancel"), { kind: "run", questions: [], confirm: true });
});

test("a text typed is the decision", () => {
  assert.deepEqual(plan("ticket.request-change", { file: "spec", revision: 3 }),
    { kind: "run", questions: [{ key: "text", kind: "text" }], confirm: false });
});

test("retry asks nothing", () => {
  assert.deepEqual(plan("ticket.retry"), { kind: "run", questions: [], confirm: false });
});

test("what is taken back is sent without a question: launch, pause, resume; what is not still asks", () => {
  for (const verb of ["ticket.launch", "ticket.pause", "ticket.resume"]) assert.deepEqual(plan(verb), { kind: "run", questions: [], confirm: false });
  for (const verb of ["ticket.cancel", "ticket.spec-request", "ticket.replace"]) assert.deepEqual(plan(verb), { kind: "run", questions: [], confirm: true });
});

test("id and gesture are never asked", () => {
  const p = plan("ticket.note");
  assert.equal(p.kind, "run");
  assert.deepEqual(p.kind === "run" && p.questions.map((q) => q.key), ["text"]);
});

test("a required key the loop cannot ask", () => {
  assert.deepEqual(plan("ticket.approve", { file: "spec" }), { kind: "unavailable", key: "revision" });
});

test("request.answer is written by hand", () => {
  assert.deepEqual(plan("request.answer", { request: 2, revision: 4 }), { kind: "answer", request: 2, revision: 4 });
  assert.deepEqual(plan("request.answer", { request: 5 }), { kind: "answer", request: 5, revision: null });
});

test("a verb of a newer host", () => {
  assert.deepEqual(plan("ticket.teleport"), { kind: "unknown-verb" });
});

test("the same verb twice, two labels", () => {
  assert.notEqual(
    labelOf({ verb: "ticket.request-change", params: { file: "spec", revision: 3 } }),
    labelOf({ verb: "ticket.request-change", params: { file: "split", revision: 1 } }));
});

// T-48.18: what the yes covers says that a fix's commits already on the fixed branch stay there.
test("the confirmation of a cancelled fix under way says its commits stay on the fixed branch", async () => {
  const { labelOf } = await import("../src/services/host/action.ts");
  const one = labelOf({ verb: "ticket.cancel-subtask", params: { subtask: "T-1.5", partial: "T-1.5" } });
  assert.ok(one.includes("stay on the branch it fixes"), one);
  const both = labelOf({ verb: "ticket.cancel-subtask", params: { subtask: "T-1.1", stacked: "T-1.5", partial: "T-1.5" } });
  assert.ok(both.includes("T-1.5 are stacked") && both.includes("stay on the branch"), both);
  assert.ok(!labelOf({ verb: "ticket.cancel-subtask", params: { subtask: "T-1.2" } }).includes("stay on"));
});

test("a sub-task cancelled asks its reason, then a yes, whatever the reason", () => {
  assert.deepEqual(plan("ticket.cancel-subtask", { subtask: "T-1.2" }), { kind: "run", questions: [{ key: "reason", kind: "text" }], confirm: true });
});
