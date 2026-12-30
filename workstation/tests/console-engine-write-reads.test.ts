// T-247.2: what the engine asks of the host around a write (rule 2, a contract between two sides: the screen counts on the engine's one reading after, and sends no
// reading of its own). A gesture reads the ticket and the team once, after the write, and gives it back beside its data as `read`; an answer reads nothing before.
import assert from "node:assert/strict";
import test from "node:test";
import { runtime, subtask, whole } from "./console-fixture.ts";

const verbs = (...names: string[]) => names.map((verb) => ({ verb, params: {} }));
const told = (more: object = {}) => ({ ticket: "T-3", already: false, phase: "interview", pilot: "told", ...more });
const refusal = (code: string, message = "m") => ({ v: 1, ok: false, error: { code, message } });
const reads = (r: ReturnType<typeof runtime>) => r.calls().filter((c) => c.verb === "ticket.read").length;

test("a pause and a comment read the ticket once, after the write, and reply with the ticket as a read gives it", async (t) => {
  for (const [action, payload, verb] of [["tickets.pause", {}, "ticket.pause"], ["tickets.comment", { text: "un mot", gesture: "g-1" }, "ticket.comment"]] as const) {
    const r = runtime(t);
    r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], actions: verbs("ticket.pause", "ticket.comment") }));
    const reply = await r.action(action, { issueKey: "T-3", ...payload });
    assert.ok(reply.data, JSON.stringify(reply.error));
    assert.equal(reply.read.key, "T-3", "the page's reading, taken from the reply");
    assert.equal(reply.read.mission.issueKey, reply.data.issueKey);
    assert.deepEqual(r.calls().map((c) => c.verb).filter((v) => v === verb || v === "ticket.read"), [verb, "ticket.read"], action);
  }
});

test("an answer to a question or to a request reads the ticket once, after the write: nothing before", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], requests: [{ id: "1", subtask: "T-3.1", text: "Quel index ?", recommended: null, answer: null }] }));
  r.put("request.answer", told());
  const reply = await r.action("requests.answer", { issueKey: "T-3", requestId: "1", text: "GIN" });
  assert.ok(reply.data, JSON.stringify(reply.error));
  assert.equal(reads(r), 1);
  assert.deepEqual(r.calls().map((c) => c.verb).filter((v) => v === "request.answer" || v === "ticket.read"), ["request.answer", "ticket.read"]);
  assert.equal(reply.read.key, "T-3");
});

test("an approval reads the ticket once, after the write; a version the host refuses reads nothing and replies with no reading", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("spec", { actions: [{ verb: "ticket.approve", params: { file: "spec", revision: 1 } }] }));
  r.put("ticket.approve", told());
  const ok = await r.action("spec.validate", { issueKey: "T-3", revision: 1 });
  assert.ok(ok.data, JSON.stringify(ok.error));
  assert.equal(reads(r), 1);
  assert.equal(ok.read.key, "T-3");
});

test("a version the host refuses is refused with no reading after it and no ticket in the reply", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("spec", { actions: [{ verb: "ticket.approve", params: { file: "spec", revision: 1 } }] }));
  r.put("ticket.approve", refusal("stale", "T-3: the last spec is revision 2, not 1: read it again"));
  const reply = await r.action("spec.validate", { issueKey: "T-3", revision: 1 });
  assert.equal(reply.error.code, "stale");
  assert.equal(reply.read, undefined);
  assert.equal(reads(r), 0);
});
