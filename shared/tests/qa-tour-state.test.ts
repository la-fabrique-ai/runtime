// T-166 : l'état d'une visite non contrôlée ou absente, gardé dans le ticket par une note à part, lu par les lectures et le compte rendu
// de relecture. Règle 2 (la forme fermée, la note), règle 3 (le dernier ok décide), règle 7 (la sensibilité « inconnue »).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readTourState, TOUR_NONE_CAUSES, TOUR_UNCHECKED_CAUSES } from "../src/container-api/qa-tour-state.ts";
import { readTicketSensitivity, tourReading, UNKNOWN_SENSITIVITY, type QaTour } from "../src/container-api/qa-tour.ts";
import { tourNote, tourOf, tourStateNote, tourStateOf } from "../src/ticket/tour.ts";
import type { Comment } from "../src/ticket/model.ts";

const TOUR: QaTour = { commit: "a".repeat(40), steps: [{ title: "s", text: "t", files: [{ path: "a.ts" }], sensitivity: "low", reason: "r", subtasks: ["T-1.1"] }] };
let n = 0;
const c = (text: string): Comment => ({ id: `c${++n}`, author: "orchestrator", kind: "note", subtask: null, at: "2026-12-23T00:00:00.000Z", text }) as Comment;
const ok = (e: number) => c(`[forge qa] ok event ${e}: to human review`);
const UNCHECKED = { state: "unchecked", cause: "timeout" } as const;
const NONE = { state: "none", cause: "not-rendered" } as const;

test("a state is read only in its closed form: a word of the list, nothing else", () => {
  for (const cause of TOUR_UNCHECKED_CAUSES) assert.deepEqual(readTourState({ state: "unchecked", cause }), { state: "unchecked", cause });
  for (const cause of TOUR_NONE_CAUSES) assert.deepEqual(readTourState({ state: "none", cause }), { state: "none", cause });
  for (const bad of [null, [], "x", { state: "unchecked" }, { state: "unchecked", cause: "not-rendered" }, { state: "none", cause: "timeout" },
    { state: "unchecked", cause: "timeout", why: "free text" }, { state: "checked", cause: "timeout" }]) assert.equal(readTourState(bad), null);
});

test("the last ok decides the state: a later ok without one, or a ko, drops it; a note of another event is not read", () => {
  const s7 = c(tourStateNote(7, UNCHECKED));
  assert.deepEqual(tourStateOf([ok(7), s7]), UNCHECKED);
  assert.equal(tourStateOf([ok(7), s7, ok(9)]), null);
  assert.equal(tourStateOf([ok(7), s7, c("[forge qa] ko event 9: fixes")]), null);
  assert.deepEqual(tourStateOf([ok(7), s7, ok(9), c(tourStateNote(9, NONE))]), NONE);
  assert.equal(tourStateOf([ok(9), s7]), null);
  assert.equal(tourStateOf([c("[forge tour state] 7\n\n{not json")]), null);
  // The note of the walkthrough and the note of the state are two notes: each is read by its own mark.
  assert.equal(tourOf([ok(7), s7]), null);
  assert.deepEqual(tourOf([ok(7), c(tourNote(7, TOUR)), s7]), TOUR);
  assert.deepEqual(tourStateOf([ok(7), c(tourNote(7, TOUR)), s7]), UNCHECKED);
});

test("without a checked walkthrough the sensitivity of the ticket reads unknown; with one it is unchanged", () => {
  assert.equal(readTicketSensitivity(null, null), null);
  assert.equal(readTicketSensitivity(null, NONE), UNKNOWN_SENSITIVITY);
  assert.equal(readTicketSensitivity(null, UNCHECKED), UNKNOWN_SENSITIVITY);
  assert.equal(readTicketSensitivity(TOUR, null), "low");
  assert.equal(tourReading(TOUR)!.sensitivity, "low");
  // A kept walkthrough whose sub-tasks could not be computed: the ticket and the sub-tasks no step names are unknown.
  const r = tourReading(TOUR, { state: "unchecked", cause: "subtasks-not-computed" }, ["T-1.1", "T-1.2"])!;
  assert.equal(r.sensitivity, UNKNOWN_SENSITIVITY);
  assert.deepEqual(r.subtasks, { "T-1.1": "low", "T-1.2": UNKNOWN_SENSITIVITY });
  assert.deepEqual(tourReading(TOUR, null, ["T-1.1", "T-1.2"])!.subtasks, { "T-1.1": "low" });
});
