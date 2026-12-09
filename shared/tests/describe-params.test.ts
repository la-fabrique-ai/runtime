// Ce que demande un verbe, lu dans son schéma (plan de la petite CLI, tâche 2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { describeParams, kindOf } from "../src/workstation-api/describe.ts";

test("ticket.request-change: its keys, by kind", () => {
  const p = Object.fromEntries(describeParams("ticket.request-change")!.map((x) => [x.key, x]));
  assert.equal(p.text!.kind, "text");
  assert.equal(p.file!.kind, "choice");
  assert.deepEqual(p.file!.choices, ["spec", "split"]);
  assert.equal(p.revision!.kind, "other");
  assert.equal(p.text!.optional, false);
});

test("request.answer: text and accept are optional", () => {
  const p = Object.fromEntries(describeParams("request.answer")!.map((x) => [x.key, x]));
  assert.equal(p.text!.optional, true);
  assert.equal(p.accept!.optional, true);
  assert.equal(p.accept!.kind, "boolean");
});

test("a verb this checkout does not know", () => {
  assert.equal(describeParams("ticket.teleport"), null);
  assert.equal(kindOf("ticket.teleport"), null);
});

test("a verb's kind", () => {
  assert.equal(kindOf("ticket.read"), "read");
  assert.equal(kindOf("ticket.cancel"), "write");
});
