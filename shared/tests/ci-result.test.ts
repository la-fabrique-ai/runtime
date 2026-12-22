// La forme du résultat de CI entre l'hôte et l'orchestrateur (règle 2) et le nettoyage de la sortie donnée à un
// correctif (règle 1) : un texte que le code du ticket écrit, jamais une consigne.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CI_OUTPUT_MAX, cleanCiOutput, parseCiResult, parseCiState, type CiResult } from "../src/container-api/ci.ts";

const TIP = "a".repeat(40);
const red: CiResult = {
  repository: "web", branch: "agent/T-1.1", tip: TIP, outcome: "red", reason: null, exitCode: 1, output: "boom", seconds: 3, finishedAt: "2026-12-22T10:00:00.000Z",
};

test("a result keeps the exact shape the host writes; a drift is refused", () => {
  assert.deepEqual(parseCiResult(red), red);
  assert.equal(parseCiResult({ ...red, extra: 1 }), null);
  assert.equal(parseCiResult({ ...red, outcome: "passed" }), null);
  assert.equal(parseCiResult({ ...red, tip: "abc" }), null);
});

test("only the host's own combinations are results: a green has no failure, a red has a code, unverified has a reason", () => {
  assert.equal(parseCiResult({ ...red, outcome: "green" }), null);
  assert.notEqual(parseCiResult({ ...red, outcome: "green", exitCode: 0, output: "" }), null);
  assert.equal(parseCiResult({ ...red, exitCode: 0 }), null);
  assert.equal(parseCiResult({ ...red, exitCode: null }), null);
  assert.equal(parseCiResult({ ...red, outcome: "unverified", reason: null }), null);
  assert.equal(parseCiResult({ ...red, reason: "timeout" }), null);
  assert.notEqual(parseCiResult({ ...red, outcome: "unverified", reason: "timeout", exitCode: null }), null);
});

test("a state is none, running, or done with a result", () => {
  assert.deepEqual(parseCiState({ state: "none" }), { state: "none" });
  assert.deepEqual(parseCiState({ state: "running" }), { state: "running" });
  assert.deepEqual(parseCiState({ state: "done", result: red }), { state: "done", result: red });
  assert.equal(parseCiState({ state: "done" }), null);
  assert.equal(parseCiState({ state: "running", result: red }), null);
});

test("the output has no escape sequence, control character, direction mark or secret", () => {
  const raw = "\u001b[31mFAIL\u001b[0m a\u001b]0;title\u0007b\r50%\rdone\u0000‮txt tok-9 end";
  const out = cleanCiOutput(raw, ["tok-9"]);
  assert.equal(out, "FAIL ab\n50%\ndonetxt [removed] end");
});

test("the output is bounded to its last bytes, on a line boundary, and says it is cut", () => {
  const lines = Array.from({ length: 2000 }, (_, i) => `line ${i}`).join("\n");
  const out = cleanCiOutput(lines, []);
  assert.ok(Buffer.byteLength(out, "utf8") <= CI_OUTPUT_MAX + 8);
  assert.ok(out.startsWith("[…]\nline "));
  assert.ok(out.endsWith("line 1999"));
  assert.equal(cleanCiOutput("short", []), "short");
});

test("the output drops the repository's invisible characters (tags, variation selectors) and keeps newline and tab", () => {
  const tags = String.fromCodePoint(0xE0049, 0xE0067, 0xE006E);
  const out = cleanCiOutput(`FAIL x${tags}\u{E0100}͏\n\tend`, []);
  assert.equal(out, "FAIL x\n\tend");
});
