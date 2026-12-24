// T-148 : le compte rendu de relecture que l'orchestrateur écrit à l'entrée en revue montre le relevé entier : les lignes gardées
// avec leur marque « inchangé depuis », ce qui est à revérifier à part, et le commit des pièces du dossier. Règle 2.
import { test } from "node:test";
import assert from "node:assert/strict";
import { backInQa, inQa, turn } from "./orchestrator-tick-helpers.ts";
import { reviewOf } from "../../../shared/src/ticket/review.ts";
import { scopeNoteText } from "../src/orchestrator/qa-record.ts";
import type { QaVerifiedLine } from "../../../shared/src/container-api/qa-verified.ts";

const sha = (c: string) => c.repeat(40);
const line = (text: string, covers: QaVerifiedLine["covers"], commit: string): QaVerifiedLine => ({ text, result: "pass", commit, covers });
const D = { summary: "Adds a column.", deliveryNotes: [], humanTests: [], frameGap: "Nothing." };
const known = { kind: "known" as const, before: 1, after: 2, identical: 1, changed: [{ change: "added" as const, old: null, new: sha("9"), subject: "fix", files: ["src/a.ts"] }], reread: [], shared: [] };

test("after a refusal and a fix, the review report reads the whole record: kept lines marked, the others to re-verify", async () => {
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", { verdict: "ko", defects: [{ subtask: "T-2.1", text: "slow" }], verified: [line("read docs/x.md", ["docs/"], sha("1")), line("read src/a.ts", ["src/a.ts"], sha("1"))] });
  await turn({ tickets, host, cursor });
  await backInQa(tickets, host);
  await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: null,
    text: scopeNoteText({ kind: "fix", since: sha("1"), baseMoved: false, branches: [{ subtask: "T-2.1", branch: "agent/T-2.1", comparison: known, byProgram: false }] }, ["T-2.1"]) });
  host.qaDone("a", { verdict: "ok", defects: [], ...D, verified: [line("pnpm test", "repo", sha("2"))] });
  await turn({ tickets, host, cursor });
  const { comments } = await tickets.listComments({ ticket: "T-2" });
  const text = reviewOf(comments)!.text;
  assert.match(text, /read docs\/x\.md/);
  assert.match(text, /unchanged since[^\n]*read docs\/x\.md|read docs\/x\.md[^\n]*unchanged since/);
  assert.doesNotMatch(text.split("\n").find((l) => l.endsWith("pnpm test")) ?? "", /unchanged since/);
  assert.match(text, /### To re-verify, not redone[\s\S]*read src\/a\.ts/);
});

test("a ticket whose QA gave no lines has the review report of before", async () => {
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", { verdict: "ok", defects: [], ...D });
  await turn({ tickets, host, cursor });
  const { comments } = await tickets.listComments({ ticket: "T-2" });
  assert.doesNotMatch(reviewOf(comments)!.text, /line by line|To re-verify/);
});
