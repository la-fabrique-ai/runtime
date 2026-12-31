// T-248.2: the engine asks the host to answer before it wakes the Pilot (`answerFirst`, capability `ticket.answer-first`) and, then, does not start
// the Pilot nor send the gesture again when the Pilot could not be told: the gesture is done, its warning goes to the screen. A host without the
// capability gets the form of before (the replay is its way to wake the Pilot). The fake host answers at once: no real delay.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { runtime } from "./console-fixture.ts";

const hello = (capabilities: string[]) => ({ protocol: 1, commit: null, verbs: [], capabilities });
const told = (more: object = {}) => ({ ticket: "T-3", already: false, phase: "interview", pilot: "told", ...more });
const notTold = { ...told({ pilot: "not told" }), warnings: [{ code: "pilot-not-told", message: "T-3: the gesture is applied, but the Pilot was not told" }] };
const sent = (r: ReturnType<typeof runtime>) => r.calls().filter((c) => c.verb !== "status" && c.verb !== "hello").map((c) => [c.verb, c.params]);

describe("the engine's gestures with a host that answers first", () => {
  test("a host with the capability is asked to answer first; a Pilot not told is neither started nor is the gesture sent again, and the warning comes back", async (t) => {
    const r = runtime(t);
    r.put("hello", hello(["ticket.answer-first"]));
    r.put("ticket.comment", notTold);
    const reply = await r.action("tickets.comment", { issueKey: "T-3", text: "a word", gesture: "c1", quick: true });
    assert.deepEqual(reply.warnings.map((w: any) => w.code), ["pilot-not-told"]);
    assert.deepEqual(sent(r), [["ticket.comment", { id: "T-3", text: "a word", gesture: "c1", answerFirst: true }]]);
  });

  test("a Pilot told, or still being woken (pending), leaves no warning and one call", async (t) => {
    const r = runtime(t);
    r.put("hello", hello(["ticket.answer-first"]));
    r.put("ticket.pause", told({ pilot: "pending" }));
    const reply = await r.action("tickets.pause", { issueKey: "T-3", quick: true });
    assert.equal(reply.warnings, undefined);
    assert.deepEqual(sent(r), [["ticket.pause", { id: "T-3", answerFirst: true }]]);
  });

  test("a host without the capability gets the form of before: no answerFirst, the Pilot started, the gesture sent again", async (t) => {
    const r = runtime(t);
    r.put("hello", hello([]));
    r.put("ticket.retry", [notTold, told({ already: true })]);
    await r.action("tickets.retry", { issueKey: "T-3" });
    assert.deepEqual(sent(r), [["ticket.retry", { id: "T-3" }], ["pilot.start", {}], ["ticket.retry", { id: "T-3" }]]);
  });

  test("a gesture that does not wake the Pilot is not asked to answer first", async (t) => {
    const r = runtime(t);
    r.put("hello", hello(["ticket.answer-first"]));
    await r.action("tickets.retry", { issueKey: "T-3" });
    assert.deepEqual(sent(r), [["ticket.retry", { id: "T-3" }]]);
  });
});
