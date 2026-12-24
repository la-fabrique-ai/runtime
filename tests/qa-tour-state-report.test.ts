// T-166 : l'état « non vérifié » ou « sans visite » est posé par l'hôte seul ; le rapport de la QA ne peut ni l'envoyer ni l'écrire, et
// le compte rendu de relecture le dit sous « Needs your attention » (règle 1 : une frontière ; règle 7 : la ligne vient de l'état).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseQaReport } from "../host/src/container-api/missions.ts";
import { tourStateNotes } from "../containers/control/src/orchestrator/returns.ts";
import { assembleReview } from "../shared/src/ticket/review.ts";
import { tourNote, tourStateNote } from "../shared/src/ticket/tour.ts";
import type { Comment } from "../shared/src/ticket/model.ts";

const TOP = "a".repeat(40);
const REVIEW = { commit: TOP, findings: [], notRead: [], deduced: [] };
const PRS = [{ subtask: "T-1.1", title: "feat: x", body: "b" }];
const PIECES = { summary: "It does the thing.", deliveryNotes: [], humanTests: [], frameGap: "Nothing." };
const report = { ticket: "T-1", verdict: "ok", defects: [], ran: ["x"], prs: PRS, review: REVIEW, ...PIECES };

test("a QA report cannot carry the state of the walkthrough, whatever its value", () => {
  for (const tourState of [{ state: "unchecked", cause: "timeout" }, { state: "none", cause: "not-rendered" }, null, "none"]) {
    assert.throws(() => parseQaReport({ ...report, tourState }, "T-1", []), /tourState/);
  }
  assert.doesNotThrow(() => parseQaReport(report, "T-1", []));
});

let n = 0;
const c = (text: string): Comment => ({ id: `c${++n}`, author: "orchestrator", kind: "note", subtask: null, at: "2026-12-23T00:00:00.000Z", text }) as Comment;
const ok = c("[forge qa] ok event 7: to human review");
const TOUR = { commit: TOP, steps: [] };
const attention = (comments: Comment[]) => {
  const r = assembleReview({ ticket: "T-1", subtasks: [], comments, qa: null, notes: tourStateNotes(comments) });
  return r.split("## What was done")[0]!.split("\n").filter((l) => l.startsWith("- "));
};

test("the review report has one attention line for an unchecked walkthrough and one for none, and nothing for a checked one", () => {
  assert.equal(attention([ok, c(tourNote(7, TOUR))]).length, 0);
  assert.equal(attention([ok]).length, 0);
  assert.equal(attention([ok, c(tourStateNote(7, { state: "unchecked", cause: "too-many-files" }))]).length, 1);
  assert.equal(attention([ok, c(tourStateNote(7, { state: "none", cause: "not-rendered" }))]).length, 1);
  // The same state with another cause is another sentence, built from the state alone.
  assert.notEqual(attention([ok, c(tourStateNote(7, { state: "unchecked", cause: "timeout" }))])[0], attention([ok, c(tourStateNote(7, { state: "unchecked", cause: "too-large" }))])[0]);
});
