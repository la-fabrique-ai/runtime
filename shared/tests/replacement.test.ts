// Un ticket replacé sur sa base, branche par branche : ce que chaque sous-tâche attend (règle 3 : les transitions).
import assert from "node:assert/strict";
import { test } from "node:test";
import { replacementLine, replacementOf, type ReplaceSubtask } from "../src/ticket/replacement.ts";

const sub = (id: string, position: number, status: string, extra: Partial<ReplaceSubtask> = {}): ReplaceSubtask =>
  ({ id, repository: "r", position, rank: position, status, kind: "implementation", reason: null, runs: [{ executor: "e1", endedAt: "2026-12-16T10:00:00Z" }], ...extra });

test("a ready sub-task among finished ones, sent back to be replaced, is not work to do: it waits for an executor", () => {
  const { waits, replacement } = replacementOf("dev", [sub("T-1.1", 1, "done"), sub("T-1.2", 2, "ready", { reason: "rebase" }), sub("T-1.3", 3, "done")]);
  assert.equal(waits.get("T-1.2"), "replace-waiting");
  assert.equal(waits.get("T-1.3"), "to-replace");
  assert.equal(waits.has("T-1.1"), false);
  assert.deepEqual(replacement, { state: "waiting-executor", current: "T-1.2", done: [], next: ["T-1.3"], waitsForExecutor: true });
});

test("the replacement goes branch by branch: running, then the next one, then the QA checks again", () => {
  const running = replacementOf("dev", [sub("T-1.1", 1, "done", { reason: "rebase" }), sub("T-1.2", 2, "in-dev", { reason: "rebase" }), sub("T-1.3", 3, "done")]);
  assert.equal(running.waits.get("T-1.2"), "replacing");
  assert.deepEqual(running.replacement, { state: "running", current: "T-1.2", done: ["T-1.1"], next: ["T-1.3"], waitsForExecutor: false });
  const last = replacementOf("dev", [sub("T-1.1", 1, "done", { reason: "rebase" }), sub("T-1.2", 2, "done", { reason: "rebase" })]);
  assert.equal(last.replacement.state, "recheck");
  assert.equal(last.waits.get("T-1.2"), "recheck");
  assert.equal(replacementOf("human-review", [sub("T-1.1", 1, "done", { reason: "rebase" })]).replacement.state, "none");
});

test("a sub-task never taken by an executor is not started; one handed back after a run is not", () => {
  const { waits, replacement } = replacementOf("dev", [sub("T-2.1", 1, "done"), sub("T-2.2", 2, "ready", { runs: [] }), sub("T-2.3", 3, "ready")]);
  assert.equal(waits.get("T-2.2"), "never-started");
  assert.equal(waits.has("T-2.3"), false);
  assert.equal(replacement.state, "none");
  assert.equal(replacementLine(replacement), null);
});

test("a fix still to do after a replacement is not a replacement to recheck", () => {
  const { waits, replacement } = replacementOf("dev", [sub("T-1.1", 1, "done", { reason: "rebase" }), sub("T-1.2", 1, "ready", { kind: "fix", runs: [] })]);
  assert.equal(replacement.state, "none");
  assert.equal(waits.has("T-1.1"), false);
});
