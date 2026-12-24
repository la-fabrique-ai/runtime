// T-154.3 : la QA bornée reste bornée avec une sous-tâche de résolution (règle 3 : ce qui décide entre la QA bornée et l'entière).
import { test } from "node:test";
import assert from "node:assert/strict";
import { scopeOf } from "../src/orchestrator/replacement-qa.ts";
import { replacementQaInstruction } from "../src/orchestrator/instruction.ts";
import { settledText } from "../src/orchestrator/resolution.ts";
import { verdictText } from "../../../shared/src/ticket/verdicts.ts";
import type { Comment } from "../../../shared/src/ticket/model.ts";
import type { StackComparison } from "../../../shared/src/ticket/stack-comparison.ts";

const A = "a".repeat(40), B = "b".repeat(40), C = "c".repeat(40);
let n = 0;
const note = (text: string, subtask: string | null = null): Comment =>
  ({ id: String(++n).padStart(6, "0"), ticket: "T-1", author: "orchestrator", kind: "note", subtask, at: "2026-12-21T10:00:00Z", text, gesture: null, by: null });
const verdict = (): Comment => note(verdictText(1, { verdict: "ok", defects: [], ran: [], review: { commit: A, findings: [], notRead: [], deduced: [] } }, "to human review", 1));
const agent = (): Comment => note(`[forge rebase] agent/T-1.1 goes to an agent: conflict (x), on origin/main, then QA again.\nBefore: ${B} ${A}`, "T-1.1");
const known = (): StackComparison => ({ kind: "known", before: 2, after: 2, identical: 1, changed: [], reread: [{ old: A, new: C, subject: "feat: x", files: ["src/a.ts"] }], shared: ["src/a.ts"] });
const stack = [{ subtask: "T-1.1", branch: "agent/T-1.1" }, { subtask: "T-1.2", branch: "agent/T-1.2" }];
const resolutions = [{ subtask: "T-1.2", replaced: "T-1.1", branch: "agent/T-1.2" }];

test("a resolution sub-task settled since the last QA does not widen the bounded QA to the full one", async () => {
  const seen: string[] = [];
  const comments = [verdict(), agent(), note(settledText("T-1.2", "T-1.1", 2), "T-1.2")];
  const scope = await scopeOf({ comments, runs: [], stack, resolutions, compare: async (b) => { seen.push(b); return known(); } });
  assert.equal(scope.kind, "replacement", JSON.stringify(scope));
  // Only the stack as it was before is compared; the commits on top are handed on as the resolution.
  assert.deepEqual(seen, ["agent/T-1.1"]);
  assert.deepEqual(scope.kind === "replacement" ? scope.resolutions : null, [{ subtask: "T-1.2", replaced: "T-1.1", branch: "agent/T-1.2", onTop: 2 }]);
});

test("without the allowance for the resolution, the new top without a before is the full QA (what the change removes)", async () => {
  const comments = [verdict(), agent(), note(settledText("T-1.2", "T-1.1", 2), "T-1.2")];
  const scope = await scopeOf({ comments, runs: [], stack, compare: async () => known() });
  assert.equal(scope.kind, "full");
});

test("a resolution without a commit on top is handed to the QA although it is not in the stack", async () => {
  const comments = [verdict(), agent(), note(settledText("T-1.2", "T-1.1", 0), "T-1.2")];
  const scope = await scopeOf({ comments, runs: [], stack: [stack[0]!], resolutions: [{ subtask: "T-1.2", replaced: "T-1.1", branch: null }], compare: async () => known() });
  assert.equal(scope.kind, "replacement");
  assert.deepEqual(scope.kind === "replacement" ? scope.resolutions?.map((r) => [r.subtask, r.branch]) : null, [["T-1.2", null]]);
});

test("development written since the last QA still gives the full QA, resolution or not", async () => {
  const comments = [verdict(), agent(), note(settledText("T-1.2", "T-1.1", 1), "T-1.2")];
  const runs = [{ id: "1", executor: "a", kind: "dev", subtask: "T-1.1", startedAt: "2026-12-22T10:00:00Z", endedAt: null, outcome: null }] as never;
  assert.equal((await scopeOf({ comments, runs, stack, resolutions, compare: async () => known() })).kind, "full");
});

test("the QA mission names the resolution sub-task and says its report is data, the host's CI the proof", () => {
  const q = { ticket: { id: "T-1", title: "t" }, subtasks: [{ id: "T-1.1", text: "x" }], top: { repository: "r" } } as never;
  const m = replacementQaInstruction(q, { handed: [], files: { spec: null, answers: null, split: null }, ships: ["T-1.2"], resolutions: [{ subtask: "T-1.2", replaced: "T-1.1", branch: "agent/T-1.2", onTop: 2 }] });
  assert.match(m, /T-1\.2: the replacement of T-1\.1, 2 commits on top/);
  assert.match(m, /not a proof/);
});
