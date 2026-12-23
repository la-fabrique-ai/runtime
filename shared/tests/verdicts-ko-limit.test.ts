// T-143 : trois refus de suite avant de retenir le ticket, et la raison de chaque défaut dans le verdict gardé.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, koStreak, qaPasses, verdictText, verdictsOf, type Verdict } from "../src/ticket/verdicts.ts";
import { allDefects, type QaReport } from "../src/container-api/missions.ts";
import type { Comment } from "../src/ticket/model.ts";

const ko: QaReport = { verdict: "ko", defects: [{ subtask: "T-1.1", text: "x" }], ran: [] };
const ok: QaReport = { verdict: "ok", defects: [], ran: ["npm test"] };

// The verdicts the ticket holds, as the orchestrator writes them: each one decided by `decide` over the ones before.
function run(reports: QaReport[]): { outcomes: string[]; verdicts: Verdict[] } {
  const comments: Comment[] = [];
  const outcomes: string[] = [];
  reports.forEach((qa, i) => {
    const outcome = decide(qa, verdictsOf(comments));
    outcomes.push(outcome);
    comments.push({ id: String(i + 1).padStart(6, "0"), ticket: "T-1", author: "orchestrator", kind: "note", subtask: null, at: "2026-12-23T10:00:00Z",
      text: verdictText(i + 1, qa, outcome, 1), gesture: null, by: null });
  });
  return { outcomes, verdicts: verdictsOf(comments) };
}

test("the first two kos create fixes, the third holds the ticket", () => {
  assert.deepEqual(run([ko, ko, ko]).outcomes, ["fixes", "fixes", "held for the human"]);
});

test("an ok sets the count back to zero", () => {
  assert.deepEqual(run([ko, ko, ok, ko, ko, ko]).outcomes, ["fixes", "fixes", "to human review", "fixes", "fixes", "held for the human"]);
  assert.equal(koStreak(run([ko, ko, ok]).verdicts), 0);
});

test("a held ticket starts again from zero when the human sends it back to QA", () => {
  assert.deepEqual(run([ko, ko, ko, ko, ko]).outcomes, ["fixes", "fixes", "held for the human", "fixes", "fixes"]);
});

test("a defect's reason is kept in the verdict and read back; one without a reason reads as before", () => {
  const qa: QaReport = { verdict: "ko", ran: [], defects: [
    { subtask: "T-1.1", text: "empty list", reason: "unmet" }, { subtask: null, text: "[not a reason] kept" }, { subtask: "T-1.2", text: "two\nlines", reason: "aggravated" },
  ] };
  const text = verdictText(1, qa, "fixes", 1);
  const [p] = qaPasses([{ id: "000001", ticket: "T-1", author: "orchestrator", kind: "note", subtask: null, at: "2026-12-23T10:00:00Z", text, gesture: null, by: null }]);
  assert.deepEqual(p!.defects, qa.defects);
});

test("the reason of a review finding goes with the defect made from it", () => {
  const qa: QaReport = { verdict: "ko", defects: [], ran: [], review: { commit: "a".repeat(40), notRead: [], deduced: [],
    findings: [{ subtask: "T-1.1", file: "a.ts", line: 3, text: "fails", reason: "introduced" }] } };
  assert.deepEqual(allDefects(qa), [{ subtask: "T-1.1", text: "a.ts:3: fails", reason: "introduced" }]);
});
