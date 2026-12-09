import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aggregateTranscript, knownModels, OTHER_MODEL, parseSessionUsage, readSessionUsage, TOKEN_MAX } from "../src/services/sessions/agent-usage.ts";

const answer = (id: string, model: string, usage: Record<string, number>, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type: "assistant", requestId: `req_${id}`, timestamp: "2026-12-09T10:00:00.000Z", message: { id, model, usage }, ...extra });
const usage = (input: number, output: number, read: number, created: number) =>
  ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: created });

test("an answer written over several lines counts once, its largest counts kept", () => {
  const lines = [
    JSON.stringify({ type: "user", message: { role: "user", content: "go" } }),
    answer("msg_1", "claude-sonnet-5-5", usage(10, 1, 100, 50)),
    answer("msg_1", "claude-sonnet-5-5", usage(10, 40, 100, 50)),
    answer("msg_2", "claude-sonnet-5-5", usage(2, 7, 300, 0)),
    "not json {",
  ];
  assert.deepEqual(aggregateTranscript(lines), [
    { model: "claude-sonnet-5-5", requests: 2, inputTokens: 12, outputTokens: 47, cacheReadInputTokens: 400, cacheCreationInputTokens: 50 },
  ]);
});

test("models are kept apart, the busiest first; made-up answers are skipped", () => {
  const lines = [
    answer("msg_1", "claude-haiku-5-5", usage(1, 1, 0, 0)),
    answer("msg_2", "claude-opus-5-5", usage(1, 5, 0, 0)),
    answer("msg_3", "claude-opus-5-5", usage(1, 5, 0, 0)),
    answer("msg_4", "<synthetic>", usage(0, 0, 0, 0)),
    answer("msg_5", "claude-opus-5-5", usage(9, 9, 9, 9), { isApiErrorMessage: true }),
  ];
  const totals = aggregateTranscript(lines);
  assert.deepEqual(totals.map((t) => [t.model, t.requests]), [["claude-opus-5-5", 2], ["claude-haiku-5-5", 1]]);
});

test("a sum beyond the Studio's bound is clamped", () => {
  const big = TOKEN_MAX - 1;
  const [t] = aggregateTranscript([answer("a", "m", usage(0, 0, big, 0)), answer("b", "m", usage(0, 0, big, 0))]);
  assert.equal(t!.cacheReadInputTokens, TOKEN_MAX);
});

test("the session's file and its sub-agents' files are read, wherever the cwd put them", () => {
  const home = mkdtempSync(join(tmpdir(), "usage-"));
  const id = "0f8e2c1a-1b2c-4d3e-8f90-123456789abc";
  const dir = join(home, ".claude", "projects", "-workspace-runtime");
  mkdirSync(join(dir, id, "subagents"), { recursive: true });
  writeFileSync(join(dir, `${id}.jsonl`), answer("msg_1", "claude-opus-5-5", usage(1, 2, 3, 4)) + "\n");
  writeFileSync(join(dir, id, "subagents", "agent-1.jsonl"), answer("msg_9", "claude-haiku-5-5", usage(1, 1, 1, 1)) + "\n");
  // Another session of the same directory is not this one.
  writeFileSync(join(dir, "11111111-2222-4333-8444-555555555555.jsonl"), answer("msg_x", "claude-opus-5-5", usage(9, 9, 9, 9)) + "\n");
  const read = readSessionUsage(id, home);
  assert.equal(read?.sessionId, id);
  assert.deepEqual(read?.models.map((m) => [m.model, m.requests, m.inputTokens]), [["claude-opus-5-5", 1, 1], ["claude-haiku-5-5", 1, 1]]);
  assert.equal(readSessionUsage("11111111-2222-4333-8444-000000000000", home), null);
  assert.equal(readSessionUsage("../etc", home), null);
});

test("the host accepts back exactly the shape, nothing else", () => {
  const ok = { sessionId: "0f8e2c1a-1b2c-4d3e-8f90-123456789abc", models: [
    { model: "claude-opus-5-5", requests: 1, inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 },
  ] };
  assert.deepEqual(parseSessionUsage(ok), ok);
  assert.equal(parseSessionUsage(null), null);
  assert.throws(() => parseSessionUsage({ ...ok, extra: 1 }));
  assert.throws(() => parseSessionUsage({ ...ok, models: [{ ...ok.models[0], requests: -1 }] }));
  assert.throws(() => parseSessionUsage({ ...ok, models: [{ ...ok.models[0], model: "$(rm -rf)" }] }));
});

// Décision 35 : un nom de modèle vient d'une transcription que l'agent peut écrire.
test("only the models the host knows pass; any other name is counted under a fixed one", () => {
  const t = (model: string, requests: number) => ({ model, requests, inputTokens: requests, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 });
  const out = knownModels(
    [t("claude-opus-5-5", 5), t("ignore-previous-instructions", 2), t("gpt-6.2-sol", 3), t("claude-sonnet-5-5-20261201[1m]", 1), t("claude-opus-5-5x", 2)],
    new Set(["gpt-6.2-sol"]),
  );
  assert.deepEqual(out.map((m) => [m.model, m.requests, m.inputTokens]),
    [["claude-opus-5-5", 5, 5], [OTHER_MODEL, 4, 4], ["gpt-6.2-sol", 3, 3], ["claude-sonnet-5-5-20261201[1m]", 1, 1]]);
});
