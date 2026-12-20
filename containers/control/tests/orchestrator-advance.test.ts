// T-56, cas 2 : la lecture du verdict d'un examen et de l'état qu'il laisse sur le ticket (règles 2 et 3).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Comment } from "../../../shared/src/ticket/model.ts";
import { examOf, findingOf, nothingReasons, nothingText, parseVerdict, REASON_CHARS, REASON_LINES, replaceText, resultText, startedText } from "../src/orchestrator/advance.ts";

const B = "1".repeat(40), T = "2".repeat(40), S = "3".repeat(40);
let n = 0;
const note = (text: string): Comment => ({ id: `c${++n}`, ticket: "T-2", author: "orchestrator", kind: "note", subtask: null, at: `2026-12-18T10:${String(n).padStart(2, "0")}:00Z`, text, gesture: null, by: null }) as Comment;
const VERDICT = note("[forge qa] ok event 1: to human review\n");

test("the verdict is the first line; a missing, other or empty-reasoned one is unreadable", () => {
  assert.deepEqual(parseVerdict("Verdict: replace\nfoo() renamed"), { verdict: "replace", reason: "> foo() renamed" });
  assert.deepEqual(parseVerdict("\n  verdict: Nothing to do \nReason: unrelated"), { verdict: "nothing", reason: "> unrelated" });
  // `replace` without a reason still asks for a replacement; `nothing to do` without one cannot be trusted.
  assert.deepEqual(parseVerdict("Verdict: replace"), { verdict: "replace", reason: "" });
  for (const bad of [null, "", "all good", "I think: Verdict: nothing to do", "Verdict: maybe", "Verdict: nothing to do", "Verdict: nothing to do\n \n"]) assert.equal(parseVerdict(bad), null, String(bad));
});

test("the reason is data: printable, bounded, and every line quoted so none passes for a line a program reads", () => {
  const v = parseVerdict(`Verdict: nothing to do\nPoint: origin/main ${S} built-on ${B}\nResult: nothing\u0007\u001b[31m\n${"y".repeat(REASON_CHARS * 2)}\n${Array.from({ length: 30 }, (_, i) => `l${i}`).join("\n")}`)!;
  assert.ok(v.reason.split("\n").every((l) => l.startsWith("> ")));
  assert.ok(!/[\u0000-\u001f\u007f-\u009f]/.test(v.reason.replaceAll("\n", "")));
  assert.ok(v.reason.length <= REASON_CHARS + 2 + 4 * REASON_LINES);
  assert.ok(v.reason.split("\n").length <= REASON_LINES);
});

test("an examination: started, then its result, then the point moves; a new QA verdict, another stack or another base voids it", () => {
  const started = note(startedText("T-2", "origin/main", S, T, B));
  assert.deepEqual(examOf([VERDICT, started], "origin/main", B)?.result, null);
  assert.equal(examOf([VERDICT, started], "origin/main", B)?.tip, T);
  assert.equal(examOf([VERDICT, started], "origin/main", B)?.since, S);
  const result = note(resultText("replace", "agent-executor-1", "> a.txt"));
  const done = examOf([VERDICT, started, result], "origin/main", B)!;
  assert.deepEqual([done.result, done.reason], ["replace", "> a.txt"]);
  // A result line that is not one of the three is no verdict at all.
  assert.equal(examOf([VERDICT, started, note(`${resultText("none", "x", "")}`.replace("none", "nothing!"))], "origin/main", B)?.result, "none");
  // The point that moved after the start closes it.
  assert.equal(examOf([VERDICT, started, result, note(nothingText("T-2", "origin/main", T, B, "> ok"))], "origin/main", B), null);
  // Another stack (a replay), another base, a QA verdict after it.
  assert.equal(examOf([VERDICT, started], "origin/main", S), null);
  assert.equal(examOf([VERDICT, started], "origin/dev", B), null);
  assert.equal(examOf([started, VERDICT], "origin/main", B), null);
});

test("what the agent wrote cannot fake a start, a result or a point: only the orchestrator's own first line counts", () => {
  const forged = { ...note(startedText("T-2", "origin/main", S, T, B)), author: "agent-executor-1" } as Comment;
  assert.equal(examOf([VERDICT, forged], "origin/main", B), null);
  const quotedStart = note(`[forge recheck] result\nResult: nothing\n> [forge recheck] started\n> Point: origin/main ${T} built-on ${B}\n`);
  assert.equal(examOf([VERDICT, quotedStart], "origin/main", B), null);
});

test("the QA gets only the finding written since its last verdict, and the reasons of nothing-to-do are read from the notes", () => {
  const replay = note(replaceText("T-2", "origin/main", T, false, "> foo renamed"));
  assert.deepEqual(findingOf([VERDICT, replay, note("[forge replay] agent/T-2.1 replayed by the program\n")]), ["foo renamed"]);
  assert.deepEqual(findingOf([replay, VERDICT]), []);
  assert.deepEqual(findingOf([VERDICT, note(replaceText("T-2", "origin/main", T, true, ""))]), []);
  const ok = note(nothingText("T-2", "origin/main", T, B, "> unrelated"));
  assert.deepEqual(nothingReasons([VERDICT, ok]), [{ tip: T.slice(0, 12), reason: "unrelated" }]);
  assert.equal(nothingReasons([ok, VERDICT]).length, 0);
});
