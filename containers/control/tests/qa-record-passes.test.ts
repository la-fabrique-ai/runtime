// T-148 : le relevé cumulé de la QA et les pièces du dossier, à travers le tour de l'orchestrateur, sur deux passages (un refus, puis
// la QA du delta après le correctif). Règle 1 (la portée du relevé ne vient que de la note de l'hôte ; le relevé d'un autre ticket n'est
// pas lu), règle 3 (la machine à états : ajoutée, gardée, retirée), règle 2 (le rapport avec et sans les lignes).
import { test } from "node:test";
import assert from "node:assert/strict";
import { backInQa, inQa, turn } from "./orchestrator-tick-helpers.ts";
import { recordOf } from "../../../shared/src/ticket/qa-record.ts";
import { previousDossier } from "../../../shared/src/ticket/dossier.ts";
import { scopeNoteOf, scopeNoteText } from "../src/orchestrator/qa-record.ts";
import type { FixScope } from "../src/orchestrator/fix-qa-scope.ts";
import type { QaVerifiedLine } from "../../../shared/src/container-api/qa-verified.ts";

const sha = (c: string) => c.repeat(40);
const line = (text: string, covers: QaVerifiedLine["covers"], commit: string): QaVerifiedLine => ({ text, result: "pass", commit, covers });
const D = { summary: "Adds a column.", deliveryNotes: [], humanTests: [{ run: "forge tickets", expect: "a Width column" }], frameGap: "Nothing." };
const known = { kind: "known" as const, before: 1, after: 2, identical: 1, changed: [{ change: "added" as const, old: null, new: sha("9"), subject: "fix", files: ["src/a.ts"] }], reread: [], shared: [] };
const fixScope = (baseMoved: boolean): Extract<FixScope, { kind: "fix" }> =>
  ({ kind: "fix", since: sha("1"), baseMoved, branches: [{ subtask: "T-2.1", branch: "agent/T-2.1", comparison: known, byProgram: false }] });

test("a refusal writes the record; the QA of the delta keeps the lines the host says are unchanged, and retires the others", async () => {
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", {
    verdict: "ko", defects: [{ subtask: "T-2.1", text: "slow" }],
    verified: [line("read docs/x.md", ["docs/"], sha("1")), line("read src/a.ts", ["src/a.ts"], sha("1")), line("pnpm test", "repo", sha("1"))],
  });
  await turn({ tickets, host, cursor });
  let { comments } = await tickets.listComments({ ticket: "T-2" });
  assert.deepEqual(recordOf(comments, "T-2")?.lines.map((l) => [l.text, l.event]), [["read docs/x.md", 1], ["read src/a.ts", 1], ["pnpm test", 1]]);

  // The fix is done; the host bounds the next QA to src/a.ts, then the QA hands in its lines.
  await backInQa(tickets, host);
  await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: null, text: scopeNoteText(fixScope(false), ["T-2.1"]) });
  host.qaDone("a", { verdict: "ok", defects: [], ...D, verified: [line("pnpm test", "repo", sha("2"))] });
  await turn({ tickets, host, cursor });
  ({ comments } = await tickets.listComments({ ticket: "T-2" }));
  const record = recordOf(comments, "T-2")!;
  assert.deepEqual(record.lines.map((l) => [l.text, l.event]), [["pnpm test", 2], ["read docs/x.md", 1]]);
  assert.deepEqual(record.retired.map((r) => [r.text, r.why]), [["read src/a.ts", "changed"]]);
  // The relief of the host is not an agent's: the record is a note of the orchestrator, for this ticket, once per event.
  assert.equal(comments.filter((c) => c.text.startsWith("[forge record] 2\n")).length, 1);
});

test("without a note of scope, or when the base moved, no line of before stays; without lines, the report is accepted as before", async () => {
  for (const note of [null, scopeNoteText(fixScope(true), ["T-2.1"])]) {
    const { tickets, host, cursor } = await inQa();
    host.qaDone("a", { verdict: "ko", defects: [{ subtask: "T-2.1", text: "slow" }], verified: [line("read docs/x.md", ["docs/"], sha("1"))] });
    await turn({ tickets, host, cursor });
    await backInQa(tickets, host);
    if (note !== null) await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: null, text: note });
    host.qaDone("a", { verdict: "ok", defects: [], ...D });
    await turn({ tickets, host, cursor });
    const { comments } = await tickets.listComments({ ticket: "T-2" });
    const record = recordOf(comments, "T-2")!;
    assert.deepEqual(record.lines, []);
    assert.deepEqual(record.retired.map((r) => [r.text, r.why]), [["read docs/x.md", "unclear"]]);
  }
});

test("the scope note says the files only when the host proved them: a moved base says unknown", () => {
  assert.deepEqual(scopeNoteOf([{ author: "orchestrator", kind: "note", at: "", text: scopeNoteText(fixScope(false), ["T-2.1"]) } as never]), { kind: "fix", changed: ["T-2.1"], files: ["src/a.ts"] });
  assert.deepEqual(scopeNoteOf([{ author: "orchestrator", kind: "note", at: "", text: scopeNoteText(fixScope(true), ["T-2.1"]) } as never])?.files, null);
  // A note of an agent is not read.
  assert.equal(scopeNoteOf([{ author: "an-executor", kind: "note", at: "", text: scopeNoteText(fixScope(false), []) } as never]), null);
});

test("after a delta, a dossier piece told again unchanged keeps the commit where it was written; a changed one takes the new commit", async () => {
  const { tickets, host, cursor } = await inQa();
  const review = (c: string) => ({ commit: c, findings: [], notRead: [], deduced: [] });
  host.qaDone("a", { verdict: "ok", defects: [], ...D, review: review(sha("1")) });
  await turn({ tickets, host, cursor });
  await backInQa(tickets, host);
  await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: null, text: scopeNoteText(fixScope(false), []) });
  host.qaDone("a", { verdict: "ok", defects: [], ...D, humanTests: [{ run: "forge tickets --json", expect: "a width field" }], review: review(sha("2")) });
  await turn({ tickets, host, cursor });
  const { comments } = await tickets.listComments({ ticket: "T-2" });
  const written = previousDossier(comments)!.written;
  assert.deepEqual(written, { summary: sha("1"), deliveryNotes: sha("1"), humanTests: sha("2"), frameGap: sha("1") });
});
