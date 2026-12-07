import { test } from "node:test";
import assert from "node:assert/strict";
import { RpcError, okLine, failLine, parseAnswer } from "../cli/lib/protocol/envelope.ts";
import { VERBS } from "../cli/lib/protocol/verbs.ts";

// Le protocole d'un écran (docs/superpowers/specs/2026-12-06-host-rpc-design.md).

test("every verb of the spec is in the table, and no other", () => {
  assert.deepEqual(Object.keys(VERBS).sort(), [
    "brief.read", "hello", "pilot.messages", "pilot.open", "pilot.send", "pilot.start", "request.answer", "status",
    "ticket.approve", "ticket.cancel", "ticket.new", "ticket.note", "ticket.prepare", "ticket.read", "ticket.request-change",
    "ticket.retry", "ticket.revision", "ticket.spec-request", "ticket.tell", "tickets.list",
  ]);
});
test("no verb of the reserved channel that belongs to ship, comments, sync or the brief deposit", () => {
  for (const v of Object.keys(VERBS)) assert.doesNotMatch(v, /shipped|merged|peer|pr-states|brief-changed/);
});
test("params are strict: an unknown field is refused", () => {
  assert.equal(VERBS["ticket.approve"].params.safeParse({ id: "T-1", file: "spec", revision: 1, extra: 1 }).success, false);
  assert.equal(VERBS["ticket.approve"].params.safeParse({ id: "T-1", file: "spec", revision: 1 }).success, true);
});
test("an answer line round-trips, with its id", () => {
  assert.deepEqual(parseAnswer(okLine({ a: 1 }, "x")), { v: 1, id: "x", ok: true, data: { a: 1 } });
  assert.deepEqual(parseAnswer(failLine(new RpcError("stale", "read it again", 4))), { v: 1, ok: false, error: { code: "stale", message: "read it again", current: 4 } });
  assert.equal(parseAnswer("not json"), null);
  assert.equal(parseAnswer('{"version":1,"tickets":[]}'), null);
});
test("only pilot.open asks for the SSH agent", () => {
  assert.deepEqual(Object.entries(VERBS).filter(([, s]) => "forwardAgent" in s).map(([v]) => v), ["pilot.open"]);
});
