// T-247.4: a write the screen asks quick replies when the host has said yes (rule 2, a contract between two sides; rule 6, the bug: the engine read the ticket
// before replying, so the page waited for write plus reading). No reading is made before the reply; the reply carries no `read`; without `quick` nothing changes.
import assert from "node:assert/strict";
import test from "node:test";
import { runtime, subtask, whole } from "./console-fixture.ts";

const verbs = (...names: string[]) => names.map((verb) => ({ verb, params: {} }));
const reads = (r: ReturnType<typeof runtime>) => r.calls().filter((c) => c.verb === "ticket.read").length;

test("a quick pause and comment reply at the host's yes: no reading, no `read` in the reply", async (t) => {
  for (const [action, payload] of [["tickets.pause", {}], ["tickets.comment", { text: "un mot", gesture: "g-1" }]] as const) {
    const r = runtime(t);
    r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], actions: verbs("ticket.pause", "ticket.comment") }));
    const reply = await r.action(action, { issueKey: "T-3", quick: true, ...payload });
    assert.equal(reply.error, undefined, action);
    assert.equal(reply.data, null);
    assert.equal(reply.read, undefined);
    assert.equal(reads(r), 0, action);
  }
});

test("a quick answer to a request replies at the host's yes, with no reading", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], requests: [{ id: "1", subtask: "T-3.1", text: "Quel index ?", recommended: null, answer: null }] }));
  r.put("request.answer", { ticket: "T-3", already: false, phase: "interview", pilot: "told" });
  const reply = await r.action("requests.answer", { issueKey: "T-3", requestId: "1", text: "GIN", quick: true });
  assert.equal(reply.error, undefined);
  assert.equal(reply.read, undefined);
  assert.equal(reads(r), 0);
});
