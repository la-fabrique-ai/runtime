// T-174 : un ticket sans note de CI le dit à la relecture, comme `forge ship` ; il ne se tait pas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ciBranchStates, ciNoteText, ciReviewOf } from "../src/ticket/ci-notes.ts";
import type { Comment } from "../src/ticket/model.ts";

const tip = "a".repeat(40);
const note = (text: string, n: number) => ({ id: String(n), author: "orchestrator", kind: "note", text, createdAt: `2026-01-01T00:00:0${n}Z` }) as unknown as Comment;

test("aucune note de CI : une ligne not-run en tête, la même que celle de forge ship", () => {
  const r = ciReviewOf([]);
  assert.equal(r.attention.length, 1);
  assert.match(r.attention[0]!, /did not run the repository's CI command/);
  const ship = ciBranchStates([], ["agent/T-1.1"]);
  assert.equal(ship[0]!.reason, "not-run");
});

test("une branche de la pile sans note est dite not-run, celle qui en a une ne l'est pas", () => {
  const green = ciNoteText({ kind: "green", branch: "agent/T-1.1", tip, base: null, reason: null, exitCode: null });
  const r = ciReviewOf([note(green, 1)], ["agent/T-1.1", "agent/T-1.2", "agent/T-1.3"]);
  assert.equal(r.attention.length, 1);
  assert.match(r.attention[0]!, /^agent\/T-1\.2, agent\/T-1\.3 — /);
  assert.deepEqual(ciReviewOf([note(green, 1)], ["agent/T-1.1"]).attention, []);
});
