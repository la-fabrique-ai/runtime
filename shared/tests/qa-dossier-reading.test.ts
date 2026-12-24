// T-147 : les lectures rendent le dossier de la QA dans l'ordre fixe, et un ticket sans dossier se lit comme avant.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dossierNote, dossierOf, dossierReading } from "../src/ticket/dossier.ts";
import { assembleReview } from "../src/ticket/review.ts";
import type { Comment } from "../src/ticket/model.ts";
import type { QaDossier } from "../src/container-api/qa-dossier.ts";

const D: QaDossier = {
  summary: "Adds a column.",
  deliveryNotes: [{ kind: "migration", text: "Run the migration 12." }],
  humanTests: [{ run: "forge tickets", expect: "a Width column" }],
  frameGap: "Nothing.",
};
let n = 0;
const c = (author: string, text: string): Comment => ({ id: `c${++n}`, author, kind: "note", subtask: null, at: "2026-12-23T00:00:00.000Z", text }) as Comment;
const review = (dossier?: QaDossier | null) =>
  assembleReview({ ticket: "T-1", subtasks: [], comments: [], qa: null, notes: ["QA verdict: ok."], ...(dossier === undefined ? {} : { dossier }) });

test("the review report shows the pieces in the fixed order, after the attention and before what was done", () => {
  const r = review(D);
  const at = ["## Needs your attention", "## Delivery notes", "## Tests for you to run", "## Gap with the frame", "## Summary of the ticket", "## What was done"].map((h) => r.indexOf(h));
  assert.ok(at.every((i) => i >= 0) && [...at].sort((a, b) => a - b).join() === at.join(), `order: ${at}`);
  assert.match(r, /- migration: Run the migration 12\./);
  assert.match(r, /1\. Run: forge tickets\n {3}Expect: a Width column/);
  assert.match(r, /## Gap with the frame\n\nNothing\./);
});

test("a piece marked nothing is shown as Nothing., never left out", () => {
  const r = review({ ...D, deliveryNotes: [], humanTests: [] });
  assert.match(r, /## Delivery notes\n\nNothing\./);
  assert.match(r, /## Tests for you to run\n\nNothing\./);
});

test("a ticket without a dossier gets the report of before", () => {
  assert.equal(review(null), review());
  assert.doesNotMatch(review(), /## Delivery notes/);
});

test("the last dossier of an ok is read back; a ko after it drops it; a damaged note is none", () => {
  const note = c("orchestrator", dossierNote(3, D));
  assert.deepEqual(dossierOf([note]), D);
  assert.deepEqual(dossierOf([c("orchestrator", dossierNote(1, { ...D, summary: "older" })), note]), D);
  assert.equal(dossierOf([note, c("orchestrator", "[forge qa] ko event 4: fixes\nSub-tasks done when decided: 2.\n")]), null);
  assert.equal(dossierOf([c("orchestrator", "[forge dossier] 3\n\n{not json")]), null);
  assert.equal(dossierOf([]), null);
  // Only the orchestrator speaks for the dossier: a note of an agent with the same first line is not one.
  assert.equal(dossierOf([c("a", dossierNote(3, D))]), null);
});

test("the reading gives each piece in the order of the readings, null for a piece a report did not give", () => {
  assert.deepEqual(Object.keys(dossierReading(D)!), ["deliveryNotes", "humanTests", "frameGap", "summary"]);
  assert.deepEqual(dossierReading({ summary: "s" }), { deliveryNotes: null, humanTests: null, frameGap: null, summary: "s" });
  assert.equal(dossierReading(null), null);
});
