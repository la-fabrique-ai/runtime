// T-148 : la forme des lignes « ce que la QA a vérifié », contrôlée par l'hôte au `done`. Règle 1 (un secret, un chemin hors
// du dépôt, une borne), règle 2 (le rapport avec et sans les lignes).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseQaReport } from "../host/src/container-api/missions.ts";
import { VERIFIED_LINES_MAX } from "../shared/src/container-api/qa-verified.ts";

const parse = (v: object, secrets: string[] = []) => parseQaReport({ ticket: "T-1", ...v }, "T-1", secrets);
const ko = (extra: Record<string, unknown> = {}) => ({ verdict: "ko", defects: [{ subtask: null, text: "it fails" }], ...extra });
const one = (over: Record<string, unknown> = {}) => ({ text: "pnpm test: 120 passed", result: "pass", commit: "a".repeat(40), covers: "repo", ...over });

test("a report with its lines carries them as given; a report without them is the report of before", () => {
  const lines = [one(), one({ text: "read host/src/a.ts", covers: ["host/src/a.ts", "docs/"] })];
  assert.deepEqual(parse(ko({ verified: lines })).verified, lines);
  assert.equal("verified" in parse(ko()), false);
  assert.equal("verified" in parse(ko({ verified: [] })), false);
});

test("a line outside its shape is refused, each rule by its field", () => {
  for (const [over, field] of [
    [{ result: "great" }, "result"], [{ commit: "abc" }, "commit"], [{ covers: [] }, "covers"], [{ covers: "docs" }, "covers"],
    [{ covers: ["../secret"] }, "covers"], [{ covers: ["/etc/passwd"] }, "covers"], [{ covers: ["a*"] }, "covers"], [{ covers: ["."] }, "covers"], [{ covers: ["a//b"] }, "covers"], [{ covers: ["a/./b"] }, "covers"], [{ text: "two\nlines" }, "text"],
    [{ extra: 1 }, "unknown field"],
  ] as const) assert.throws(() => parse(ko({ verified: [one(over)] })), new RegExp(field));
  assert.throws(() => parse(ko({ verified: "x" })), /qa\.verified must be a list/);
  assert.throws(() => parse(ko({ verified: Array.from({ length: VERIFIED_LINES_MAX + 1 }, () => one()) })), /at most/);
});

test("a line that holds a secret is refused and the refusal never repeats it", () => {
  const value = "hunter2-the-value-forge-handed-out";
  assert.throws(() => parse(ko({ verified: [one({ text: `ran with ${value}` })] }), [value]), (e: Error) => /secret/.test(e.message) && !e.message.includes(value));
  assert.throws(() => parse(ko({ verified: [one({ text: "FORGE_TOKEN=ghp_" + "a".repeat(36) })] })), /verified\[0\]\.text/);
});
