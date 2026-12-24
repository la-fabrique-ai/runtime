// T-148 : le relevé cumulé de ce que la QA a vérifié. Règle 1 (une ligne dont la zone a changé ne reste jamais, quoi que rende la
// QA ; le relevé d'un autre ticket n'est jamais lu), règle 3 (le cumul sur deux et trois passages : ajoutée, gardée, retirée,
// retrouvée), règle 7 (l'appartenance d'un fichier à une zone).
import { test } from "node:test";
import assert from "node:assert/strict";
import { hostLines, nextRecord, recordNote, recordOf, touches, RECORD_LINES_MAX, type QaRecord } from "../src/ticket/qa-record.ts";
import { ciNoteText } from "../src/ticket/ci-notes.ts";
import type { Comment } from "../src/ticket/model.ts";
import type { QaVerifiedLine } from "../src/container-api/qa-verified.ts";

const sha = (c: string) => c.repeat(40);
const line = (text: string, covers: QaVerifiedLine["covers"], commit = sha("a"), result: QaVerifiedLine["result"] = "pass"): QaVerifiedLine => ({ text, result, commit, covers });
const note = (text: string, author = "orchestrator"): Comment =>
  ({ id: "000001", ticket: "T-1", author, kind: "note", subtask: null, at: "2026-12-21T10:00:00Z", text, gesture: null, by: null });
const step = (previous: QaRecord | null, event: number, lines: QaVerifiedLine[], files: string[] | null, host: QaVerifiedLine[] = []) =>
  nextRecord({ previous, event, lines, host, delta: files === null ? null : { files } });

test("a zone is touched by its file, or by what is under its folder; the whole repository is touched by any change", () => {
  assert.equal(touches(["src/a.ts"], ["src/a.ts"]), true);
  assert.equal(touches(["src/"], ["src/deep/a.ts"]), true);
  assert.equal(touches(["src"], ["src/a.ts"]), true);
  assert.equal(touches(["src/a.ts"], ["src/ab.ts", "docs/a.ts"]), false);
  assert.equal(touches(["src"], ["srcx/a.ts"]), false);
  assert.equal(touches("repo", []), true);
  // A path the host would refuse (a hand-edited note) cannot be placed: it counts as touched.
  for (const p of [".", "./", "src//", "src/./a", "../a"]) assert.equal(touches([p], ["docs/x.md"]), true);
});

test("three passes: a line is added, kept while its zone is untouched, retired when it changes, found again when re-verified", () => {
  const read = line("read src/a.ts", ["src/a.ts"]);
  const docs = line("read docs/x.md", ["docs/"]);
  const tests = line("pnpm test", "repo");
  const one = step(null, 1, [read, docs, tests], null);
  assert.deepEqual(one.lines.map((l) => [l.text, l.event]), [["read src/a.ts", 1], ["read docs/x.md", 1], ["pnpm test", 1]]);
  // Pass 2, after a fix in src/a.ts: the read of it falls, the test command falls (it covers everything), the docs read stays.
  const two = step(one, 2, [line("fix checked", ["src/a.ts"], sha("b"))], ["src/a.ts"]);
  assert.deepEqual(two.lines.map((l) => [l.text, l.event]), [["fix checked", 2], ["read docs/x.md", 1]]);
  assert.deepEqual(two.retired.map((r) => [r.text, r.why]), [["read src/a.ts", "changed"], ["pnpm test", "changed"]]);
  // Pass 3, a fix elsewhere: the docs read still stays; the QA runs the tests again and reads src/a.ts again: they are found again.
  const three = step(two, 3, [line("pnpm test", "repo", sha("c")), line("read src/a.ts", ["src/a.ts"], sha("c"))], ["src/b.ts"]);
  assert.deepEqual(three.lines.map((l) => [l.text, l.event]), [["pnpm test", 3], ["read src/a.ts", 3], ["fix checked", 2], ["read docs/x.md", 1]]);
  assert.deepEqual(three.retired, []);
});

test("without a delta (a whole QA, a doubt) no line of before stays, and what the QA does not say again is to be re-verified", () => {
  const one = step(null, 1, [line("read src/a.ts", ["src/a.ts"])], null);
  const two = step(one, 2, [line("other", ["x/"])], null);
  assert.deepEqual(two.lines.map((l) => l.text), ["other"]);
  assert.deepEqual(two.retired, [{ text: "read src/a.ts", commit: sha("a"), why: "unclear" }]);
});

test("the QA cannot keep a line of before: only the delta of the host decides, whatever the new report says", () => {
  const one = step(null, 1, [line("read src/a.ts", ["src/a.ts"])], null);
  // A report that claims an old commit and a narrow zone for the same text replaces the line, it does not keep the old one.
  const two = step(one, 2, [line("read src/a.ts", ["docs/"], sha("a"))], ["src/a.ts"]);
  assert.equal(two.lines.length, 1);
  assert.equal(two.lines[0]!.event, 2);
  // A line of before with a zone the file list touches is gone, even if the report says nothing of it.
  const three = step(two, 3, [], ["docs/x.md"]);
  assert.deepEqual(three.lines, []);
});

test("the lines of the host are read again at each pass, never kept, and never come from the QA", () => {
  const green = line("The repository's CI command on agent/T-1.1", "repo", sha("d"));
  const one = step(null, 1, [], null, [green]);
  assert.equal(one.lines[0]!.by, "host");
  const two = step(one, 2, [], ["src/a.ts"], []);
  assert.deepEqual(two.lines, []);
  // A QA line with the same text as a host line does not become the host's.
  // ... and when both give the same text, the host's line stands, not the QA's.
  const both = step(null, 1, [line(green.text, "repo", sha("f"), "pass")], null, [{ ...green, result: "fail" }]);
  assert.deepEqual(both.lines.map((l) => [l.by, l.result]), [["host", "fail"]]);
});

test("the record is bounded: the oldest kept lines go to the list of what is to re-verify", () => {
  const many = Array.from({ length: RECORD_LINES_MAX }, (_, i) => line(`old ${i}`, ["docs/"]));
  const one = step(null, 1, many, null);
  const two = step(one, 2, [line("new a", ["x/"]), line("new b", ["x/"])], ["src/a.ts"]);
  assert.equal(two.lines.length, RECORD_LINES_MAX);
  assert.deepEqual(two.retired.map((r) => r.why), ["record-full", "record-full"]);
});

test("the record of another ticket, a record by an agent, and a damaged record are never read", () => {
  const r = step(null, 1, [line("read", ["src/"])], null);
  assert.deepEqual(recordOf([note(recordNote("T-1", r))], "T-1")?.lines.map((l) => l.text), ["read"]);
  assert.equal(recordOf([note(recordNote("T-1", r))], "T-2"), null);
  assert.equal(recordOf([note(recordNote("T-1", r), "an-executor")], "T-1"), null);
  assert.equal(recordOf([note(recordNote("T-1", r).replace('"result": "pass"', '"result": "great"'))], "T-1"), null);
  assert.equal(recordOf([note("[forge record] 1\nTicket: T-1\n\nnot json")], "T-1"), null);
  // The last valid note wins.
  const r2 = step(r, 2, [line("again", ["src/"])], ["src/a.ts"]);
  assert.deepEqual(recordOf([note(recordNote("T-1", r)), note(recordNote("T-1", r2))], "T-1")?.event, 2);
});

test("the CI lines come from the notes of the host, per branch and per commit", () => {
  const ci = (kind: "green" | "red" | "unverified", branch: string, tip: string) => note(ciNoteText({ kind, branch, tip, base: sha("e"), reason: kind === "unverified" ? "timeout" : null, exitCode: kind === "red" ? 1 : null }));
  const lines = hostLines([ci("red", "agent/T-1.1", sha("1")), ci("green", "agent/T-1.1", sha("2")), ci("unverified", "agent/T-1.2", sha("3")), ci("green", "agent/T-9.1", sha("4"))], ["agent/T-1.1", "agent/T-1.2"]);
  assert.deepEqual(lines.map((l) => [l.result, l.commit, l.covers]), [["pass", sha("2"), "repo"], ["not-run", sha("3"), "repo"]]);
});
