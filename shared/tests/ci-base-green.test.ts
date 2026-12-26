// T-174 : une base redevenue verte ne cache pas les branches non vérifiées seules : le compte rendu les dit, comme `forge ship`.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Comment } from "../src/ticket/model.ts";
import { ciBranchStates, ciNoteText, ciReviewOf, type CiEntry } from "../src/ticket/ci-notes.ts";

const c = (e: CiEntry, n: number): Comment => ({ id: `c${n}`, ticket: "T-1", author: "orchestrator", kind: "note", subtask: null, at: "2026-12-22T10:00:00.000Z", text: ciNoteText(e), gesture: null, by: null });
const tip = "a".repeat(40);
const entry = (kind: CiEntry["kind"], branch: string | null, over: Partial<CiEntry> = {}): CiEntry => ({ kind, branch, tip: branch === null ? null : tip, base: null, reason: null, exitCode: null, ...over });

test("after a base-green note, branches not verified for timeout are named under attention", () => {
  const comments = [
    c(entry("base-red", "origin/main"), 1),
    c(entry("base-green", "origin/main"), 2),
    c(entry("unverified", "agent/T-1.1", { reason: "timeout" }), 3),
    c(entry("unverified", "agent/T-1.2", { reason: "timeout" }), 4),
  ];
  const r = ciReviewOf(comments);
  assert.equal(r.attention.length, 1);
  assert.ok(r.attention[0]!.includes("agent/T-1.1") && r.attention[0]!.includes("agent/T-1.2"));
  assert.deepEqual(ciBranchStates(comments, ["agent/T-1.1", "agent/T-1.2"]).map((s) => s.reason), ["timeout", "timeout"]);
});

test("a base still red keeps its own line only", () => {
  const r = ciReviewOf([c(entry("base-red", "origin/main"), 1)]);
  assert.equal(r.attention.length, 1);
});
