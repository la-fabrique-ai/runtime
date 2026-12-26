// « Nouveau ticket » (T-178.3), the engine's side: `tickets.new` sends the host's `ticket.new` once, with the title, the need and the gesture and nothing else (no brief,
// no repository, no base), is bounded as the verb is, and gives the host's refusal back in the host's sentence.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";

test("tickets.new sends ticket.new once with the title, the need and the gesture, and answers the ticket's key", async (t) => {
  const r = runtime(t);
  r.put("ticket.new", { v: 1, ok: true, data: { ticket: "T-77", already: false, phase: null, pilot: null, warnings: [] } });
  const reply = await r.action("tickets.new", { title: " Export CSV ", text: "Besoin", gesture: "g-1" });
  assert.deepEqual(reply.data, { issueKey: "T-77", already: false });
  assert.deepEqual(r.calls().filter((c) => c.verb === "ticket.new").map((c) => c.params), [{ title: "Export CSV", text: "Besoin", gesture: "g-1" }]);
});

test("tickets.new: a refusal of the host reaches the reply as the host said it", async (t) => {
  const r = runtime(t);
  r.put("ticket.new", { v: 1, ok: false, error: { code: "usage", message: "which repository: todo or web?" } });
  const reply = await r.action("tickets.new", { title: "Titre", text: "Besoin", gesture: "g-1" });
  assert.equal(reply.error.message, "which repository: todo or web?");
  assert.equal(r.calls().filter((c) => c.verb === "ticket.new").length, 1);
});

test("tickets.new: a too long title, an empty need or a gesture id that is not one, sends nothing", async (t) => {
  const r = runtime(t);
  for (const p of [{ title: "x".repeat(201), text: "x", gesture: "g" }, { title: "x", text: " ", gesture: "g" }, { title: "x", text: "x", gesture: "a b" }]) {
    assert.ok((await r.action("tickets.new", p)).error);
  }
  assert.equal(r.calls().filter((c) => c.verb === "ticket.new").length, 0);
});
