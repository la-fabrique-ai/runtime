// T-156 : la visite gardée dans le ticket et ses lectures : la note à marqueur, le dernier ok, un ko qui l'écarte, une note abîmée,
// la sensibilité du ticket et de chaque sous-tâche (la plus haute de leurs étapes), la marque « pas complète ».
import { test } from "node:test";
import assert from "node:assert/strict";
import { readTour, tourNote, tourOf } from "../src/ticket/tour.ts";
import { highest, tourReading, type QaTour, type TourStep } from "../src/container-api/qa-tour.ts";
import type { Comment } from "../src/ticket/model.ts";

const step = (title: string, sensitivity: TourStep["sensitivity"], subtasks?: string[]): TourStep =>
  ({ title, text: "t", files: [{ path: "a.ts", ranges: [{ from: 1, to: 2 }] }], sensitivity, reason: "r", ...(subtasks === undefined ? {} : { subtasks }) });
const TOUR: QaTour = { commit: "a".repeat(40), steps: [step("one", "low", ["T-1.1"]), step("two", "high", ["T-1.2"]), step("three", "normal", ["T-1.1", "T-1.2"])] };
let n = 0;
const c = (author: string, text: string): Comment => ({ id: `c${++n}`, author, kind: "note", subtask: null, at: "2026-12-23T00:00:00.000Z", text }) as Comment;

test("the sensitivity of a sub-task is the highest of its steps, the ticket's the highest of all", () => {
  const r = tourReading(TOUR)!;
  assert.deepEqual(r.subtasks, { "T-1.1": "normal", "T-1.2": "high" });
  assert.equal(r.sensitivity, "high");
  assert.equal(r.complete, true);
  assert.equal(highest([]), null);
  assert.equal(tourReading({ commit: "a".repeat(40), steps: [] })!.sensitivity, null);
});

test("the mark not complete is read back; no tour reads as null, the reading of before", () => {
  assert.equal(tourReading({ ...TOUR, complete: false })!.complete, false);
  assert.equal(tourReading(null), null);
});

test("the last tour of an ok is read back from its note; a ko after it drops it; a damaged note is none", () => {
  const note = c("orchestrator", tourNote(7, TOUR));
  assert.deepEqual(tourOf([note]), TOUR);
  assert.equal(tourOf([note, c("orchestrator", "[forge qa] ko event 9: fixes")]), null);
  assert.equal(tourOf([c("orchestrator", "[forge tour] 7\n\n{not json")]), null);
  assert.equal(tourOf([c("orchestrator", `[forge tour] 7\n\n${JSON.stringify({ ...TOUR, steps: [{ ...step("x", "low"), sensitivity: "critical" }] })}`)]), null);
  // A tour written by someone else is not the orchestrator's: it is not read.
  assert.equal(tourOf([c("an-executor", tourNote(7, TOUR))]), null);
  assert.equal(readTour({ commit: "a", steps: [], extra: 1 }), null);
});

test("a later ok without a tour drops the tour of an earlier ok; a tour of another event is not read", () => {
  const t7 = c("orchestrator", tourNote(7, TOUR));
  const ok7 = c("orchestrator", "[forge qa] ok event 7: to human review");
  const ok9 = c("orchestrator", "[forge qa] ok event 9: to human review");
  assert.deepEqual(tourOf([ok7, t7]), TOUR);
  assert.equal(tourOf([ok7, t7, ok9]), null);
  assert.deepEqual(tourOf([ok7, t7, ok9, c("orchestrator", tourNote(9, { ...TOUR, commit: "b".repeat(40) }))])?.commit, "b".repeat(40));
  assert.equal(tourOf([ok9, t7]), null);
});
