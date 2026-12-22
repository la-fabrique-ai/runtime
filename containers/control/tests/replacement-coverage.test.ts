// Ce que chaque QA a couvert (T-118), relu des notes de l'orchestrateur : une ligne que l'humain lit dans le compte rendu de
// revue et que le verdict nomme (`Commit:`), jamais un champ du connecteur. Règle 2 : le format que ce code relit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { coverageOf, fullQaAfter, REPLACEMENT_STARTED } from "../src/orchestrator/replacement-qa.ts";
import { assembleReview } from "../../../shared/src/ticket/review.ts";
import { verdictText } from "../../../shared/src/ticket/verdicts.ts";
import type { Comment } from "../../../shared/src/ticket/model.ts";

const SHA = "a".repeat(40);
let n = 0;
const note = (text: string, author = "orchestrator"): Comment =>
  ({ id: String(++n).padStart(6, "0"), ticket: "T-1", author, kind: "note", subtask: null, at: "2026-12-21T10:00:00Z", text, gesture: null, by: null });
const verdict = (event: number, commit?: string): Comment =>
  note(verdictText(event, { verdict: "ok", defects: [], ran: ["Commit: " + "b".repeat(40) + "."], ...(commit ? { review: { commit, findings: [], notRead: [], deduced: [] } } : {}) }, "to human review", 1));
const started = (): Comment => note(`${REPLACEMENT_STARTED}\nT-1: the QA of the replacement.\nBranch agent/T-1.1: 3 of 4 commits replayed identically, 1 changed, 2 files in common with what arrived.\n- changed ${"c".repeat(12)} "feat: x"\nChanged: T-1.1\n`);

test("a full QA and a QA of a replacement are told apart, each with the commit its verdict names", () => {
  const lines = coverageOf([verdict(1, SHA), started(), verdict(2, "d".repeat(40))]);
  assert.equal(lines.length, 2);
  assert.match(lines[0]!, /^- Full QA, verdict ok \(event 1\), on aaaaaaaaaaaa\./);
  assert.match(lines[1]!, /^- QA of a replacement, verdict ok \(event 2\), on dddddddddddd/);
  assert.match(lines[1]!, /3 of 4 commits replayed identically, 1 changed/);
});

test("a replacement QA that asked for the full QA is a full QA; a commit smuggled in a ran line is not the covered one", () => {
  const lines = coverageOf([started(), note(`${fullQaAfter(2)}\nit doubted\n`), verdict(3)]);
  assert.match(lines[0]!, /^- Full QA, verdict ok \(event 3\), on a commit the verdict does not name\./);
});

test("the review report says what each QA covered, in what was verified", () => {
  const coverage = coverageOf([verdict(1, SHA)]);
  const text = assembleReview({ ticket: "T-1", subtasks: [], comments: [], qa: null, notes: [], coverage });
  assert.ok(text.split("## What was verified")[1]!.includes("Full QA, verdict ok"));
});
