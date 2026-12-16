import { test } from "node:test";
import assert from "node:assert/strict";
import { createdText, pendingFixCount, pendingReviews, receivedText, reviewsOf } from "../src/ticket/deposit.ts";
import type { Comment } from "../src/ticket/model.ts";

const note = (id: string, text: string, author = "orchestrator"): Comment =>
  ({ id, ticket: "T-1", author, kind: "note", subtask: null, at: "2026-12-16T00:00:00Z", text }) as Comment;
const fix = { fixes: "T-1.1", title: "T a", text: "a" };

test("a received review waits until a created comment names it; an unreadable or foreign one never counts", () => {
  const comments = [
    note("000001", receivedText([fix])),
    note("000002", "[forge deposit] received\nnot json"),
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
