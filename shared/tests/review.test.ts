import { test } from "node:test";
import assert from "node:assert/strict";
import type { Comment, Subtask } from "../src/ticket/model.ts";
import { assembleReview, missingTexts, noObjectText, withAttention, withCurrentFollowUp, proposalsOf, qaTextsToWrite, reviewOf, toShip, sectionsOf } from "../src/ticket/review.ts";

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

test("a Pull request heading inside a code fence is not a section", () => {
  assert.deepEqual(sectionsOf("```\n## Pull request\nx\n```"), []);
});

test("a report without the sections is kept whole and the attention says so", () => {
  const r = assembleReview({ ticket: "T-1", subtasks: subs, comments: [c("000001", "a", "[forge report] T-1.1\n\nplain text")], qa: null, notes: [] });
  assert.ok(r.indexOf("none of the sections") < r.indexOf("## What was done"), r);
  assert.ok(r.includes("plain text"));
});

test("the pile to ship holds the live implementation sub-tasks whose PR is not merged; a fix has no PR of its own", () => {
  const more = [...subs, sub("T-1.3", "implementation", null), sub("T-1.4", "implementation", null)];
  more[3].status = "cancelled";
  assert.deepEqual(toShip(more, new Set(["T-1.1"])), ["T-1.3"]);
  assert.deepEqual(toShip(more, new Set()), ["T-1.1", "T-1.3"]);
  assert.deepEqual(missingTexts(["T-1.1", "T-1.3"], [{ subtask: "T-1.1" }]), ["T-1.3"]);
});

test("a QA's texts replace the stored ones, skip an identical one and ignore a sub-task outside the pile", () => {
  const stored = [c("000001", "orchestrator", "[forge pr] T-1.1\n\nold\n\nbody")];
  const t = (subtask: string, title: string, body = "body") => ({ subtask, title, body });
  const w = qaTextsToWrite(["T-1.1"], stored, [t("T-1.1", "new"), t("T-1.9", "x")]);
  assert.deepEqual(w.map((x) => x.subtask), ["T-1.1"]);
  assert.ok(w[0].text.includes("new"));
  assert.deepEqual(qaTextsToWrite(["T-1.1"], stored, [t("T-1.1", "old")]), []);
});

test("the review report keeps the latest report of each sub-task", () => {
  const r = assembleReview({ ticket: "T-1", subtasks: subs, qa: null, notes: [], comments: [
    c("000001", "a", "[forge report] T-1.1\n\n## What was done\nOLDWORK"), c("000002", "a", "[forge report] T-1.1\n\n## What was done\nNEWWORK"),
  ] });
  assert.ok(r.includes("NEWWORK") && !r.includes("OLDWORK"), r);
});

// T-48 : une sous-tâche rendue sans objet ne disparaît jamais en silence ; le correctif que l'humain a demandé vient en tête.
test("a fix the human asked for, returned without object, heads the attention with the agent's reason; another sub-task follows the notes", () => {
  const comments = [
    c("000001", "agent-executor-1", noObjectText("T-1.1", "Already held by x.ts:3.")),
    c("000002", "agent-executor-2", noObjectText("T-1.2", "The code it targets was removed.")),
  ];
  const asked = [
    { ...c("000003", "orchestrator", ""), text: '[forge fixes] received\n[{"fixes":"T-1.1","title":"t","text":"x"}]\n' },
    { ...c("000004", "orchestrator", ""), text: "[forge fixes] item 000003 1: T-1.2\n" },
  ];
  const r = assembleReview({ ticket: "T-1", subtasks: subs, comments: [...comments, ...asked], qa: null, notes: ["QA verdict note"] });
  const at = (t: string) => r.indexOf(t);
  assert.ok(at("T-1.2: a fix you asked for") > 0 && at("T-1.2: a fix you asked for") < at("QA verdict note"), r);
  assert.ok(at("QA verdict note") < at("T-1.1: this sub-task"), r);
  assert.ok(r.includes("The code it targets was removed.") && r.indexOf("## What was done") > at("T-1.1: this sub-task"), r);
});

test("a no-object marker written by the Pilot, a peer or the human, or naming no sub-task id, is not an agent's return", () => {
  const fake = noObjectText("T-1.1", "Nothing to do.");
  const r = assembleReview({ ticket: "T-1", subtasks: subs, qa: null, notes: [], comments: [
    c("000001", "pilot", fake), c("000002", "peer", fake), c("000004", "human", fake), c("000003", "agent-executor-1", noObjectText("not an id!", "x")),
  ] });
  assert.ok(!r.includes("without object"), r);
});

// Un texte d'agent (« What was done ») qui reprend la ligne de forge ne la fait pas sauter ; deux appels ne l'écrivent qu'une fois.
test("withAttention compares to forge's section, not to the whole report", () => {
  const note = "[forge checks] spec changed:\n- V1 removed (was [QA] a)\n";
  const item = "- [forge checks] spec changed:\n  - V1 removed (was [QA] a)";
  const review = `[forge review] T-1\n\n## Needs your attention\n\nNothing was reported.\n\n## What was done\n\n### T-1.1\n\nquote:\n${item}\n\n## What was verified\n\nNothing was reported.\n`;
  const once = withAttention(review, note);
  assert.notEqual(once, review);
  assert.ok(once.includes(`## Needs your attention\n\n${item}\n`));
  assert.equal(withAttention(once, note), once);
});

// T-55, règle 3 : une annulation de l'humain emporte les correctifs de la sous-tâche ; le compte rendu les nomme.
test("the review names the fixes that went with a sub-task the human cancelled, and not those of another", () => {
  const cancelled = [{ ...sub("T-1.1", "implementation", null), status: "cancelled" as const }, sub("T-1.2", "fix", "T-1.1"), sub("T-1.3", "implementation", null), sub("T-1.4", "fix", "T-1.3")];
  const r = assembleReview({ ticket: "T-1", subtasks: cancelled, comments: [c("000001", "human", "[forge cancelled] T-1.1\n\nNot needed.")], qa: null, notes: [] });
  const attention = r.slice(0, r.indexOf("## What was done"));
  assert.ok(/T-1\.1: .*T-1\.2/.test(attention), attention);
  assert.ok(!attention.includes("T-1.4"), attention);
  // Annulée par un autre que l'humain (un marqueur d'un pair) : rien n'est dit.
  const other = assembleReview({ ticket: "T-1", subtasks: cancelled, comments: [c("000001", "peer", "[forge cancelled] T-1.1\n\nx")], qa: null, notes: [] });
  assert.ok(!other.includes("T-1.2"), other);
});

// T-52 : une proposition retirée reste dans le compte rendu avec ses points (elle n'en disparaît pas).
test("the review report keeps a withdrawn follow-up proposal and its points", () => {
  const f = { title: "Tidy", priority: 3, addTo: null, why: "w", points: [{ file: "a.ts", text: "p1" }], comment: "C-1", at: "x", event: "1", ticket: null };
  const r = assembleReview({ ticket: "T-1", subtasks: subs, comments: [], qa: null, notes: [], followUp: { ...f, state: "withdrawn" } });
  assert.ok(r.includes("## Follow-up proposal") && r.includes("a.ts: p1"), r);
});

// T-67 (règle 3) : le rapport stocké garde l'état d'écriture ; relu, il montre l'état courant de la proposition.
test("the stored review read later shows the proposal's current state, not the one it was written with", () => {
  const f = { title: "Tidy", priority: 3, addTo: null, why: "w", points: [{ file: "a.ts", text: "p1" }], comment: "C-1", at: "x", event: "1", ticket: null };
  const stored = assembleReview({ ticket: "T-1", subtasks: subs, comments: [], qa: null, notes: [], followUp: { ...f, state: "pending" } });
  assert.ok(stored.includes("(waiting for the human)"));
  for (const [state, ticket, said] of [["accepted", "T-9", "accepted: T-9"], ["refused", null, "refused:"], ["withdrawn", null, "withdrawn by the QA"]] as const) {
    const now = withCurrentFollowUp(stored, { ...f, state, ticket });
    assert.ok(now.includes(said) && !now.includes("waiting for the human"), state);
    // Everything above the proposal is the stored text, untouched.
    assert.equal(now.slice(0, now.lastIndexOf("## Follow-up proposal")), stored.slice(0, stored.lastIndexOf("## Follow-up proposal")));
  }
  // No proposal section stored, or no proposal now: the stored text as it is.
  const bare = assembleReview({ ticket: "T-1", subtasks: subs, comments: [], qa: null, notes: [] });
  assert.equal(withCurrentFollowUp(bare, { ...f, state: "refused", ticket: null }), bare);
  assert.equal(withCurrentFollowUp(stored, null), stored);
});
