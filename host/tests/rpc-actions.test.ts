import { test } from "node:test";
import assert from "node:assert/strict";
import { actionsOf } from "../src/workstation-api/actions.ts";

// Ce qu'un ticket accepte maintenant (le protocole d'un écran, §4), lu sur une
// lecture minimale : `status` va dans le ticket, le reste à la racine.
function reading(over: { status: string } & Record<string, unknown>) {
  const { status, ...rest } = over;
  return {
    ticket: { id: "T-1", title: "t", status }, subtasks: [], requests: [], comments: [], preparation: null, problems: [], ...rest,
  } as Parameters<typeof actionsOf>[0];
}
const verbs = (t: Parameters<typeof actionsOf>[0]) => actionsOf(t).map((a) => a.verb);
const prep = (phase: string, more: Record<string, unknown> = {}) => ({
  phase, interviewEnded: false, questions: [], spec: { revisions: [] }, split: { revisions: [] }, ...more,
});

test("a developer's request without an answer can be answered", () => {
  const t = reading({ status: "dev", requests: [{ id: "2", answer: null }, { id: "1", answer: "done" }] });
  assert.deepEqual(actionsOf(t)[0], { verb: "request.answer", params: { request: 2 } });
  assert.equal(actionsOf(t).filter((a) => a.verb === "request.answer").length, 1);
});
test("in the interview, an open question is answered at its revision; once ended with none open, the spec is asked for", () => {
  const open = reading({ status: "spec", preparation: prep("interview", { questions: [{ id: "3", answer: null, revision: 0 }] }) });
  assert.deepEqual(actionsOf(open)[0], { verb: "request.answer", params: { request: 3, revision: 0 } });
  assert.ok(!verbs(open).includes("ticket.spec-request"));
  const ended = reading({ status: "spec", preparation: prep("interview", { interviewEnded: true, questions: [{ id: "3", answer: "x", revision: 1 }] }) });
  assert.ok(verbs(ended).includes("ticket.spec-request"));
});
test("a spec in review can be approved or sent back, at its last revision", () => {
  const t = reading({ status: "spec", preparation: prep("spec-review", { spec: { revisions: [{ revision: 1 }, { revision: 2 }] } }) });
  assert.deepEqual(actionsOf(t).slice(0, 2), [
    { verb: "ticket.approve", params: { file: "spec", revision: 2 } },
    { verb: "ticket.request-change", params: { file: "spec", revision: 2 } },
  ]);
});
test("a split in review can be approved or sent back, and the spec still changed (the channel accepts it)", () => {
  const t = reading({ status: "spec", preparation: prep("split-review", { spec: { revisions: [{ revision: 3 }] }, split: { revisions: [{ revision: 1 }] } }) });
  assert.deepEqual(actionsOf(t).slice(0, 3), [
    { verb: "ticket.approve", params: { file: "split", revision: 1 } },
    { verb: "ticket.request-change", params: { file: "split", revision: 1 } },
    { verb: "ticket.request-change", params: { file: "spec", revision: 3 } },
  ]);
});
test("a todo ticket not prepared can be prepared or given a note", () => {
  assert.deepEqual(verbs(reading({ status: "todo" })), ["ticket.prepare", "ticket.note", "ticket.cancel"]);
});
test("a ticket in preparation takes a message and a note, once each", () => {
  assert.deepEqual(verbs(reading({ status: "spec", preparation: prep("spec-writing") })), ["ticket.tell", "ticket.note", "ticket.cancel"]);
});
test("a ticket with a problem can be retried", () => {
  assert.ok(verbs(reading({ status: "dev", problems: [{ code: "mission-refused", text: "x", retryAt: null }] })).includes("ticket.retry"));
});
// T-56: the replacement on request is offered to a ticket in review, and only there (the channel refuses the others with `phase`).
test("a ticket in review can be replaced on request; no other status offers it", () => {
  for (const status of ["human-review", "pr-review"]) assert.ok(verbs(reading({ status })).includes("ticket.replace"), status);
  for (const status of ["todo", "dev", "qa", "done", "cancelled"]) assert.ok(!verbs(reading({ status })).includes("ticket.replace"), status);
});
test("a done ticket accepts nothing", () => assert.deepEqual(actionsOf(reading({ status: "done" })), []));

test("a ticket in dev offers to cancel each live sub-task not done; the ones stacked on it ask for the confirmation", () => {
  const sub = (id: string, position: number, status: string) => ({ id, status, kind: "implementation", repository: "web", position, fixes: null });
  const t = reading({ status: "dev", subtasks: [sub("T-1.1", 1, "in-dev"), sub("T-1.2", 2, "ready"), sub("T-1.3", 3, "cancelled"), sub("T-1.0", 0, "done")] });
  const cancels = actionsOf(t).filter((a) => a.verb === "ticket.cancel-subtask");
  assert.deepEqual(cancels, [
    { verb: "ticket.cancel-subtask", params: { subtask: "T-1.1", confirm: true, stacked: "T-1.2" } },
    { verb: "ticket.cancel-subtask", params: { subtask: "T-1.2" } },
  ]);
  // T-48.18: a fix under way, or the fixes of the one cancelled, may have left commits on the fixed branch: the action says it.
  const fx = (id: string, status: string) => ({ id, status, kind: "fix", repository: "web", position: 5, fixes: "T-1.1" });
  const withFix = actionsOf(reading({ status: "dev", subtasks: [sub("T-1.1", 1, "in-dev"), fx("T-1.5", "in-dev"), fx("T-1.6", "ready")] })).filter((a) => a.verb === "ticket.cancel-subtask");
  assert.deepEqual(withFix.map((a) => [a.params.subtask, a.params.partial ?? null]), [["T-1.1", "T-1.5"], ["T-1.5", "T-1.5"], ["T-1.6", null]]);
  // T-55: a delivered sub-task (a pull request) asks for the confirmation even with nothing above it.
  const delivered = actionsOf(reading({ status: "dev", subtasks: [{ ...sub("T-1.1", 1, "ready"), pr: "https://example.test/pull/1" }] })).filter((a) => a.verb === "ticket.cancel-subtask");
  assert.deepEqual(delivered.map((a) => [a.params.confirm, a.params.pr]), [[true, "https://example.test/pull/1"]]);
  // Not in dev: nothing to cancel by sub-task.
  assert.equal(verbs(reading({ status: "qa", subtasks: [sub("T-1.1", 1, "in-dev")] })).includes("ticket.cancel-subtask"), false);
});

test("a follow-up proposal of the QA not yet decided can be accepted or refused, on the comment the human saw; a decided one cannot (T-52)", () => {
  const pending = reading({ status: "human-review", followUp: { comment: "000004", state: "pending" } });
  assert.deepEqual(actionsOf(pending).filter((a) => a.verb.startsWith("ticket.follow-up")).map((a) => [a.verb, a.params]), [
    ["ticket.follow-up-accept", { proposal: "000004" }], ["ticket.follow-up-refuse", { proposal: "000004" }],
  ]);
  assert.ok(!verbs(reading({ status: "human-review", followUp: { comment: "000004", state: "refused" } })).includes("ticket.follow-up-accept"));
});
