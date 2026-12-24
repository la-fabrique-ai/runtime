// T-148 : ce que les lectures rendent du relevé cumulé : chaque ligne avec son commit et sa marque (« inchangé depuis » ne vient
// que de l'hôte), ce qui n'a plus de ligne dit « à revérifier », un hôte ou un ticket sans relevé donne rien, et le compte rendu
// de relecture d'un ticket sans relevé reste celui d'avant.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nextRecord, recordNote, recordOf, type QaRecord } from "../src/ticket/qa-record.ts";
import { recordLinesText, recordReading, recordSections } from "../src/ticket/qa-record-reading.ts";
import { assembleReview } from "../src/ticket/review.ts";
import { dossierReading } from "../src/ticket/dossier.ts";
import type { Comment } from "../src/ticket/model.ts";
import type { QaVerifiedLine } from "../src/container-api/qa-verified.ts";

const sha = (c: string) => c.repeat(40);
const line = (text: string, covers: QaVerifiedLine["covers"], commit = sha("a")): QaVerifiedLine => ({ text, result: "pass", commit, covers });
const note = (text: string): Comment => ({ id: "000001", ticket: "T-1", author: "orchestrator", kind: "note", subtask: null, at: "2026-12-21T10:00:00Z", text, gesture: null, by: null });
const pass = (previous: QaRecord | null, event: number, lines: QaVerifiedLine[], files: string[] | null) =>
  nextRecord({ previous, event, lines, host: [], delta: files === null ? null : { files } });

test("a line kept from an earlier pass is marked unchanged since; a line of this pass is not", () => {
  const one = pass(null, 1, [line("read docs", ["docs/"]), line("read src", ["src/"])], null);
  const two = pass(one, 2, [line("fix checked", ["src/"], sha("b"))], ["src/a.ts"]);
  const r = recordReading(two)!;
  assert.deepEqual(r.lines.map((l) => [l.text, l.unchangedSince, l.commit.slice(0, 1)]), [["fix checked", false, "b"], ["read docs", true, "a"]]);
  assert.deepEqual(r.toReverify.map((x) => [x.text, x.why]), [["read src", "changed"]]);
});

test("a line the host wrote is never marked unchanged since", () => {
  const rec: QaRecord = { event: 3, lines: [{ ...line("CI on agent/T-1.1", "repo"), by: "host", event: 2 }], retired: [] };
  assert.equal(recordReading(rec)!.lines[0]!.unchangedSince, false);
});

test("without a record the reading is null, and the record of another ticket is not read", () => {
  assert.equal(recordReading(null), null);
  const one = pass(null, 1, [line("read docs", ["docs/"])], null);
  assert.equal(recordReading(recordOf([note(recordNote("T-2", one))], "T-1")), null);
});

test("what has no line any more is told apart as to re-verify, not redone", () => {
  const one = pass(null, 1, [line("pnpm test", "repo")], null);
  const two = pass(one, 2, [], ["src/a.ts"]);
  const sections = recordSections(recordReading(two));
  assert.equal(sections.length, 1);
  assert.match(sections[0]!, /^### To re-verify, not redone/);
  assert.match(sections[0]!, /pnpm test/);
  assert.deepEqual(recordLinesText(recordReading(two)!).verified, []);
});

test("an unknown word from a newer host is shown as it is", () => {
  const t = recordLinesText({ lines: [{ text: "x", result: "later", commit: sha("a"), covers: "repo", by: "robot", unchangedSince: false }], toReverify: [{ text: "y", commit: sha("b"), why: "elsewhere" }] });
  assert.match(t.verified[0]!, /later/);
  assert.match(t.toReverify[0]!, /elsewhere/);
});

test("the review report shows the whole record and the lines to re-verify; without a record it is the one of before", () => {
  const one = pass(null, 1, [line("read docs", ["docs/"]), line("read src", ["src/"])], null);
  const two = pass(one, 2, [], ["src/a.ts"]);
  const base = { ticket: "T-1", subtasks: [], comments: [], qa: null, notes: [] };
  const without = assembleReview(base);
  assert.equal(assembleReview({ ...base, record: null }), without);
  const text = assembleReview({ ...base, record: recordReading(two) });
  assert.match(text, /verified on an earlier commit, unchanged since/);
  assert.match(text, /### To re-verify, not redone[\s\S]*read src/);
  assert.match(text.split("## What was verified")[0]!, /to re-verify, not redone/);
});

test("the dossier reading carries the commit of each piece only when there is one", () => {
  const d = { summary: "s" };
  assert.equal("written" in dossierReading(d)!, false);
  assert.deepEqual(dossierReading(d, { summary: sha("a") })!.written, { summary: sha("a") });
});
