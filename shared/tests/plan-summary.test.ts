// Le résumé d'une version du plan d'un ticket lancé (T-164) : une logique dont la boucle, forge ticket et la console
// dépendent. Chaque mélange de sorts, avec et sans mission en cours, avec et sans commits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fateOf, summarizePlan, type PlanItem, type PlanSubtask } from "../src/ticket/plan-summary.ts";

const sub = (id: string, more: Partial<PlanSubtask> = {}): PlanSubtask =>
  ({ id, repository: "web", position: Number(id.split(".")[1]), status: "ready", kind: "dev", fixes: null, branch: null, runs: [], ...more });
const it = (subtask: string | undefined, fate?: PlanItem["fate"]): PlanItem => ({ ...(subtask && { subtask }), ...(fate && { fate }) });

test("a plan that keeps and adds asks for nothing more, and sends a ticket in QA back to development", () => {
  const s = summarizePlan([it("T-1.1", "keep"), it(undefined)], [sub("T-1.1", { status: "in-dev" })], "qa", true);
  assert.deepEqual(s.counts, { keep: 1, redo: 0, remove: 0, new: 1 });
  assert.deepEqual(s.stopped, []);
  assert.equal(s.needsConfirmation, false);
  assert.equal(s.backToDevelopment, true);
});

test("a plan that only keeps changes nothing: no confirmation, no return to development", () => {
  const s = summarizePlan([it("T-1.1", "keep")], [sub("T-1.1")], "qa", true);
  assert.equal(s.needsConfirmation, false);
  assert.equal(s.backToDevelopment, false);
});

test("a ticket already in development does not go back to it", () => {
  assert.equal(summarizePlan([it("T-1.1", "remove")], [sub("T-1.1")], "dev", true).backToDevelopment, false);
});

test("a redone or removed sub-task asks for a confirmation, with or without a mission", () => {
  for (const fate of ["redo", "remove"] as const) {
    const s = summarizePlan([it("T-1.1", fate)], [sub("T-1.1", { status: "done" })], "dev", true);
    assert.equal(s.needsConfirmation, true, fate);
    assert.deepEqual(s.stopped, [], fate);
  }
});

test("a mission under way is stopped: by the status or by a run without an end, fixes included", () => {
  const subs = [sub("T-1.1", { status: "in-dev" }), sub("T-1.2", { status: "done", runs: [{ endedAt: null }] }),
    sub("T-1.3", { status: "in-dev", kind: "fix", fixes: "T-1.2" }), sub("T-1.4", { status: "in-dev", kind: "fix", fixes: "T-1.5" }), sub("T-1.5")];
  const s = summarizePlan([it("T-1.1", "redo"), it("T-1.2", "remove"), it("T-1.5", "keep")], subs, "dev", true);
  assert.deepEqual(s.stopped, ["T-1.1", "T-1.2", "T-1.3"]);
});

test("commits: yes for a finished sub-task or one with a branch, unknown for the others, never none", () => {
  const subs = [sub("T-1.1", { status: "done" }), sub("T-1.2", { branch: "agent/T-1.2" }), sub("T-1.3", { status: "in-dev" })];
  const s = summarizePlan([it("T-1.1", "redo"), it("T-1.2", "remove"), it("T-1.3", "redo")], subs, "dev", true);
  assert.deepEqual(s.commits, [{ subtask: "T-1.1", commits: "yes" }, { subtask: "T-1.3", commits: "unknown" }, { subtask: "T-1.2", commits: "yes" }]);
});

test("a removed sub-task with commits under a kept one of the same repository, higher, not cancelled", () => {
  const removed = sub("T-1.1", { status: "done" });
  const items = [it("T-1.1", "remove"), it("T-1.2", "keep"), it("T-1.3", "keep"), it("T-1.4", "keep"), it("T-1.5", "keep")];
  const subs = [removed, sub("T-1.2"), sub("T-1.3", { repository: "api" }), sub("T-1.4", { status: "cancelled" }), sub("T-1.5", { position: 0 })];
  assert.deepEqual(summarizePlan(items, subs, "dev", true).removedUnderKept, [{ removed: "T-1.1", kept: "T-1.2" }]);
  // Without commits known, nothing is said.
  assert.deepEqual(summarizePlan(items, [sub("T-1.1"), ...subs.slice(1)], "dev", true).removedUnderKept, []);
});

test("an item without sub-task nor fate is new only while a change is open", () => {
  assert.equal(fateOf(it(undefined), true), "new");
  assert.equal(fateOf(it(undefined), false), null);
  assert.equal(fateOf(it("T-1.1", "keep"), false), "keep");
  assert.equal(fateOf({ fate: "keep" }, true), null);
  assert.equal(fateOf({ subtask: "T-1.1" }, true), null);
});
