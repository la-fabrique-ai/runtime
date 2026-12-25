// T-174 : pourquoi une branche n'a pas été vérifiée seule, dit une fois : un dépôt sans réglage en tête du compte rendu, une ligne par raison.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Comment } from "../src/ticket/model.ts";
import { ciBranchStates, ciNoteText, ciReviewOf, type CiEntry } from "../src/ticket/ci-notes.ts";

const c = (e: CiEntry, n: number): Comment => ({ id: `c${n}`, ticket: "T-1", author: "orchestrator", kind: "note", subtask: null, at: "2026-12-22T10:00:00.000Z", text: ciNoteText(e), gesture: null, by: null });
const tip = "a".repeat(40);
const entry = (kind: CiEntry["kind"], branch: string | null, over: Partial<CiEntry> = {}): CiEntry => ({ kind, branch, tip: branch === null ? null : tip, base: null, reason: null, exitCode: null, ...over });

test("a repository without a CI command: the review report carries it first, one line, besides the verified part", () => {
  const r = ciReviewOf([c(entry("none", null), 1)]);
  assert.equal(r.attention.length, 1);
  assert.equal(r.verified.length, 1);
});

test("branches not verified for the same reason share one line, another reason has its own", () => {
  const r = ciReviewOf([
    c(entry("unverified", "agent/T-1.1", { reason: "timeout" }), 1),
    c(entry("unverified", "agent/T-1.2", { reason: "timeout" }), 2),
    c(entry("unverified", "agent/T-1.3", { reason: "breakdown" }), 3),
  ]);
  assert.equal(r.attention.length, 2);
  assert.ok(r.attention[0]!.includes("agent/T-1.1") && r.attention[0]!.includes("agent/T-1.2"));
  assert.ok(r.attention[1]!.includes("agent/T-1.3"));
});

test("the state of a branch comes from the host's notes: no note is not run, no setting, a red base", () => {
  const b = ["agent/T-1.1"];
  assert.deepEqual(ciBranchStates([], b).map((s) => s.reason), ["not-run"]);
  assert.deepEqual(ciBranchStates([c(entry("none", null), 1)], b).map((s) => s.reason), ["no-setting"]);
  assert.deepEqual(ciBranchStates([c(entry("base-red", "origin/main"), 1)], b).map((s) => s.reason), ["base-red"]);
  assert.deepEqual(ciBranchStates([c(entry("green", "agent/T-1.1"), 1)], b), [{ branch: "agent/T-1.1", state: "green", tip, reason: null }]);
});
