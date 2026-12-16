import { test } from "node:test";
import assert from "node:assert/strict";
import type { Comment, Subtask } from "../src/ticket/model.ts";
import { assembleReview, proposalsOf, proposalsToWrite, reviewOf, sectionsOf } from "../src/ticket/review.ts";

const c = (id: string, author: string, text: string): Comment => ({ id, ticket: "T-1", author, kind: "note", subtask: null, at: "2026-01-01T00:00:00Z", text, gesture: null, by: null });
const sub = (id: string, kind: "implementation" | "fix", fixes: string | null): Subtask => ({
  id, ticket: "T-1", repository: "r", position: 1, rank: 1, status: "done", kind, fixes, reason: null, branch: null, pr: null, title: null, text: "x",
});
const subs = [sub("T-1.1", "implementation", null), sub("T-1.2", "fix", "T-1.1")];

test("a proposal only counts from the orchestrator: an agent's comment cannot pass for one", () => {
  assert.deepEqual(proposalsOf([c("000001", "executor-1", "[forge pr] T-1.1\n\nevil\n\nbody")]), []);
  assert.equal(proposalsOf([c("000001", "orchestrator", "[forge pr] T-1.1\n\nok\n\nbody")])[0].title, "ok");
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
