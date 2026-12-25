// T-162 : la lecture de la préparation dit quelle version le Pilote a déposée pendant la relecture (`depositedInReview`, facultatif) ;
// sans la note de forge, la lecture est celle d'avant (un poste plus ancien ne voit rien de plus). Seule une note de forge compte.
import { test } from "node:test";
import assert from "node:assert/strict";
import { preparationReading } from "../src/ticket/preparation.ts";
import { reviewDepositLine } from "../src/ticket/review-deposits.ts";
import type { Comment, Preparation, Revision } from "../src/ticket/model.ts";

const prep: Preparation = { ticket: "T-1", phase: "spec-review", at: "2026-12-24T09:00:00.000Z", openedBy: "screen", interviewEndedAt: null, pilotReadAt: null, pilotWroteAt: null };
const rev = (revision: number): Revision => ({ ticket: "T-1", file: "spec", revision, text: "# Spec", items: null, note: "n", at: `2026-12-24T10:0${revision}:00.000Z`, approvedAt: null, approvedBy: null });
const note = (author: string, text: string): Comment => ({ id: "000001", ticket: "T-1", author, kind: "note", subtask: null, at: "2026-12-24T10:05:00.000Z", text, gesture: null, by: null });
const read = (comments: Comment[]) => preparationReading(prep, [], [rev(1), rev(2)], comments).spec.revisions;

test("the version a review deposit marks carries the indicator, the other does not", () => {
  const r = read([note("orchestrator", `${reviewDepositLine("spec", 2)}\nThe Pilot deposited this version during the review.`)]);
  assert.deepEqual(r.map((v) => [v.revision, "depositedInReview" in v]), [[1, false], [2, true]]);
  assert.equal((r[1] as { depositedInReview?: boolean }).depositedInReview, true);
});

test("without a mark the reading has no such key, as before", () => {
  assert.ok(read([]).every((v) => !("depositedInReview" in v)));
});

test("a mark of another author, or of the other file, marks nothing", () => {
  assert.ok(read([note("pilot", reviewDepositLine("spec", 2)), note("orchestrator", reviewDepositLine("split", 2))]).every((v) => !("depositedInReview" in v)));
});
