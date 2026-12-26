// T-160: the engine's actions `tickets.chain`, `tickets.pass` and `tickets.merged` send the protocol's verbs, in their two steps (a
// read without `confirm`, the gesture with it), relay what the host answers or the code it refuses with, never run the `forge` command
// and never wake the Pilot; a host that does not announce the capability is told so and is sent nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";

const hello = (capabilities: string[], verbs: string[]) => ({ protocol: 1, commit: "a".repeat(40), verbs, capabilities });
const answers: Record<string, object> = {
  "ticket.chain": { ticket: "T-3", already: false, confirmed: false, chain: true, waits: null, effect: "e", price: null, phase: "dev", warnings: [] },
  "ticket.pass": { ticket: "T-3", already: false, confirmed: false, pass: true, effect: "e", interrupts: null, phase: "dev", warnings: [] },
  "ticket.merged": { ticket: "T-3", already: false, confirmed: false, undoes: [], merged: ["agent/T-3.1"], phase: "pr-review", warnings: [] },
};
const ACTIONS = [["tickets.chain", "ticket.chain", { on: true }], ["tickets.pass", "ticket.pass", { on: true }], ["tickets.merged", "ticket.merged", {}]] as const;

for (const [action, verb, more] of ACTIONS) {
  test(`${action} sends ${verb} twice (read, then confirm), gives the host's answer with its ticket, and runs no forge command`, async (t) => {
    const r = runtime(t);
    r.put("hello", hello([verb], [verb]));
    r.put(verb, [answers[verb]!, { ...answers[verb]!, confirmed: true }]);
    const read = await r.action(action, { issueKey: "T-3", ...more });
    assert.deepEqual([read.data.ticket, read.data.confirmed], ["T-3", false], JSON.stringify(read));
    const done = await r.action(action, { issueKey: "T-3", ...more, confirm: true });
    assert.deepEqual([done.data.ticket, done.data.confirmed], ["T-3", true]);
    assert.deepEqual(r.calls().filter((c) => c.verb === verb).map((c) => c.params), [{ id: "T-3", ...more }, { id: "T-3", ...more, confirm: true }]);
    assert.deepEqual(r.forgeCalls(), []);
  });

  test(`${action} on a host without the capability, or without the verb, says host_outdated and sends nothing`, async (t) => {
    for (const h of [hello([], [verb]), hello([verb], []), undefined]) {
      const r = runtime(t);
      if (h) r.put("hello", h);
      const answer = await r.action(action, { issueKey: "T-3", ...more, confirm: true });
      assert.equal(answer.error?.code, "host_outdated", JSON.stringify(answer));
      assert.equal(r.calls().filter((c) => c.verb === verb).length, 0);
      assert.deepEqual(r.forgeCalls(), []);
    }
  });

  test(`${action}: a refusal of the host is relayed with its sentence, and a ticket id that is not one sends nothing`, async (t) => {
    const r = runtime(t);
    r.put("hello", hello([verb], [verb]));
    r.put(verb, { v: 1, ok: false, error: { code: "refused", message: "la phrase de l'hôte" } });
    const refused = await r.action(action, { issueKey: "T-3", ...more, confirm: true });
    assert.deepEqual([refused.error?.code, refused.error?.message], ["failed", "la phrase de l'hôte"]);
    const bad = await r.action(action, { issueKey: "../x", ...more });
    assert.ok(bad.error);
    assert.equal(r.calls().filter((c) => c.verb === verb).length, 1);
  });

  test(`${action} never wakes the Pilot, whatever the host's warning says`, async (t) => {
    const r = runtime(t);
    r.put("hello", hello([verb], [verb]));
    r.put(verb, { ...answers[verb]!, warnings: [{ code: "pilot-not-told", message: "m" }] });
    const answer = await r.action(action, { issueKey: "T-3", ...more });
    assert.ok(answer.data, JSON.stringify(answer));
    assert.deepEqual(r.calls().map((c) => c.verb).filter((v) => v.startsWith("pilot.")), []);
    assert.equal(r.calls().filter((c) => c.verb === verb).length, 1);
  });
}

test("tickets.chain and tickets.pass refuse an `on` that is not a boolean, sending nothing", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["ticket.chain", "ticket.pass"], ["ticket.chain", "ticket.pass"]));
  for (const action of ["tickets.chain", "tickets.pass"]) assert.ok((await r.action(action, { issueKey: "T-3", on: "yes" })).error);
  assert.deepEqual(r.calls().filter((c) => c.verb.startsWith("ticket.")), []);
});

test("an unknown outcome of a closing is not read as done", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["ticket.merged"], ["ticket.merged"]));
  r.put("ticket.merged", { v: 1, ok: false, error: { code: "timeout", message: "m" } });
  const answer = await r.action("tickets.merged", { issueKey: "T-3", confirm: true });
  assert.equal(answer.error?.code, "outcome_unknown");
});
