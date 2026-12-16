import { test } from "node:test";
import assert from "node:assert/strict";
<<<<<<<< HEAD:shared/tests/review.test.ts
import type { Comment, Subtask } from "../src/ticket/model.ts";
import { assembleReview, proposalsOf, proposalsToWrite, reviewOf, sectionsOf } from "../src/ticket/review.ts";
========
import { createdText, pendingFixCount, pendingReviews, receivedText, reviewsOf } from "../src/ticket/deposit.ts";
import type { Comment } from "../src/ticket/model.ts";
>>>>>>>> 5d228dd4 (fix: la marque des correctifs déposés devient `forge fixes`, dans shared/src/ticket/deposit.ts, pour ne pas heurter le compte rendu de relecture de T-24):shared/tests/deposit.test.ts

const c = (id: string, author: string, text: string): Comment => ({ id, ticket: "T-1", author, kind: "note", subtask: null, at: "2026-01-01T00:00:00Z", text, gesture: null, by: null });
const sub = (id: string, kind: "implementation" | "fix", fixes: string | null): Subtask => ({
  id, ticket: "T-1", repository: "r", position: 1, rank: 1, status: "done", kind, fixes, reason: null, branch: null, pr: null, title: null, text: "x",
});
const subs = [sub("T-1.1", "implementation", null), sub("T-1.2", "fix", "T-1.1")];

<<<<<<<< HEAD:shared/tests/review.test.ts
test("a proposal only counts from the orchestrator: an agent's comment cannot pass for one", () => {
  assert.deepEqual(proposalsOf([c("000001", "executor-1", "[forge pr] T-1.1\n\nevil\n\nbody")]), []);
  assert.equal(proposalsOf([c("000001", "orchestrator", "[forge pr] T-1.1\n\nok\n\nbody")])[0].title, "ok");
========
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
>>>>>>>> 5d228dd4 (fix: la marque des correctifs déposés devient `forge fixes`, dans shared/src/ticket/deposit.ts, pour ne pas heurter le compte rendu de relecture de T-24):shared/tests/deposit.test.ts
});

test("an older host or a ticket without proposals: no proposal and no review report", () => {
  assert.deepEqual(proposalsOf([c("000001", "x", "hello")]), []);
  assert.equal(reviewOf([c("000001", "x", "hello")]), null);
});

test("a fix's proposal is the one of the PR it works on; a Pull request heading inside a code fence is not a section", () => {
  const w = proposalsToWrite(subs, [], "## Pull request\nfix: y\n\nb", "T-1.2");
  assert.deepEqual(w.map((x) => x.subtask), ["T-1.1"]);
  assert.deepEqual(sectionsOf("```\n## Pull request\nx\n```"), []);
});

test("a report without the sections is kept whole and the attention says so", () => {
  const r = assembleReview({ ticket: "T-1", subtasks: subs, comments: [c("000001", "a", "[forge report] T-1.1\n\nplain text")], qa: null, notes: [] });
  assert.ok(r.indexOf("none of the sections") < r.indexOf("## What was done"), r);
  assert.ok(r.includes("plain text"));
});

test("an executor's report cannot write the proposal of another sub-task's PR; a QA's can", () => {
  const other = "## Pull request T-1.1\nfeat: z\n\nb";
  assert.deepEqual(proposalsToWrite(subs, [], other, "T-1.2").map((x) => x.subtask), []);
  assert.deepEqual(proposalsToWrite(subs, [], other, null).map((x) => x.subtask), ["T-1.1"]);
});

test("the review report keeps the latest report of each sub-task", () => {
  const r = assembleReview({ ticket: "T-1", subtasks: subs, qa: null, notes: [], comments: [
    c("000001", "a", "[forge report] T-1.1\n\n## What was done\nOLDWORK"), c("000002", "a", "[forge report] T-1.1\n\n## What was done\nNEWWORK"),
  ] });
  assert.ok(r.includes("NEWWORK") && !r.includes("OLDWORK"), r);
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
