import { test } from "node:test";
import assert from "node:assert/strict";
import { createdText, discardedText, refusedReviews, refusedText, fixesWait, pendingFixCount, pendingReviews, receivedText, reviewsOf } from "../src/ticket/deposit.ts";
import type { Comment } from "../src/ticket/model.ts";

const note = (id: string, text: string, author = "orchestrator"): Comment =>
  ({ id, ticket: "T-1", author, kind: "note", subtask: null, at: "2026-12-16T00:00:00Z", text }) as Comment;
const fix = { fixes: "T-1.1", title: "T a", text: "a" };

test("a received review waits until a created comment names it; an unreadable or foreign one never counts", () => {
  const comments = [
    note("000001", receivedText([fix])),
    note("000002", "[forge fixes] received\nnot json"),
    note("000003", receivedText([fix]), "pilot"),
    note("000004", createdText("999999", ["T-1.5"])),
  ];
  assert.deepEqual(pendingReviews(comments).map((r) => r.id), ["000001"]);
  assert.equal(pendingFixCount(comments), 1);
  const done = [...comments, note("000005", createdText("000001", ["T-1.2", "T-1.3"]))];
  assert.deepEqual(reviewsOf(done).map((r) => [r.id, r.created]), [["000001", ["T-1.2", "T-1.3"]]]);
  assert.equal(pendingFixCount(done), 0);
});

test("a connector's comment ids need not be digits", () => {
  const comments = [note("c-a1", receivedText([fix])), note("c-a2", createdText("c-a1", ["T-1.2"]))];
  assert.equal(pendingFixCount(comments), 0);
});

// Contract with T-24: it reads the last orchestrator note that starts with `[forge review] `
// as the review report (see T-24's `reviewOf`); the two marks must never read each other.
test("a deposit note is never a T-24 review report, and a review report is never a deposit", () => {
  const t24Reads = (c: Comment): boolean => c.author === "orchestrator" && c.kind === "note" && c.text.startsWith("[forge review] ");
  const ours = [receivedText([fix]), createdText("000001", ["T-1.2"])];
  for (const text of ours) assert.equal(t24Reads(note("000001", text)), false);
  const report = note("000009", "[forge review] T-1\n\n## What was done\nx");
  assert.deepEqual(reviewsOf([report]), []);
  assert.equal(pendingFixCount([report]), 0);
});

// Contract: what a deposited review waits for, as every reading says it.
test("a deposited review waits for what the ticket is busy with, and is closed by a cancelled or done ticket", () => {
  const idle = { rebasing: false, waiting: 0 };
  assert.equal(fixesWait("dev", { rebasing: true, waiting: 0 }), "replacement");
  assert.equal(fixesWait("dev", idle), "development");
  assert.equal(fixesWait("qa", idle), "qa");
  assert.equal(fixesWait("dev", { rebasing: true, waiting: 1 }), "answer");
  assert.equal(fixesWait("human-review", idle), "creation");
  for (const s of ["cancelled", "done"]) assert.equal(fixesWait(s, { rebasing: true, waiting: 1 }), "closed");
  assert.equal(pendingFixCount([note("000001", receivedText([fix]))], "closed"), 0);
});

// T-45, règle 3 : une revue refusée reste une revue à voir jusqu'à ce qu'une revue plus récente (non refusée)
// soit déposée, ou qu'elle soit écartée ; une revue créée n'est jamais « refusée ».
test("a refused review stays standing until a later review is deposited or it is discarded", () => {
  const base = [note("1", receivedText([fix])), note("2", refusedText("1", "the title of fix 1 is bad"))];
  assert.deepEqual(refusedReviews(base).map((r) => [r.id, r.refused]), [["1", "the title of fix 1 is bad"]]);
  assert.equal(pendingReviews(base).length, 0);
  assert.equal(refusedReviews([...base, note("3", "something else")]).length, 1);
  assert.deepEqual(refusedReviews([...base, note("3", receivedText([fix]))]), [], "redeposited");
  assert.deepEqual(refusedReviews([...base, note("3", discardedText("1"))]), [], "discarded");
  assert.deepEqual(refusedReviews([...base, note("3", receivedText([fix])), note("4", refusedText("3", "bad too"))]).map((r) => r.id), ["3"]);
});
