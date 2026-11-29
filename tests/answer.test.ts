// `forge answer <ticket> <n>` sur la machine de l'humain (plan d des briefs, tâche 3).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdAnswer } from "../cli/lib/commands/answer.ts";
import { saveHost, type LaptopHost } from "../cli/lib/laptop/state.ts";
import { fakeContext } from "./lib/fake-context.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-answer-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});
const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};

test("forge answer sends the answer on stdin, never in an argv, and says the orchestrator takes it at its next turn", async () => {
  const ctx = fakeContext({ rules: [{ match: "'forge' 'team' 'answer' 'T-3' '2'", stdout: "" }], tty: false });
  assert.equal(await cmdAnswer(ctx, "T-3", "2", { host: "forge-local", stdin: async () => "100 per page\n" }), 0);
  const i = ctx.calls.findIndex((c) => c.join(" ").includes("'answer'"));
  assert.equal(ctx.execOptions[i]!.input, "100 per page\n");
  assert.ok(!ctx.calls[i]!.join(" ").includes("100 per page"));
  assert.ok(ctx.out_lines.includes("T-3: request 2 answered. The orchestrator takes it at its next turn."), ctx.out_lines.join("\n"));
});

test("an empty answer is refused before any call", async () => {
  const ctx = fakeContext({ tty: false });
  await assert.rejects(cmdAnswer(ctx, "T-3", "2", { host: "forge-local", stdin: async () => " \n\n" }), /the answer is empty/);
  assert.deepEqual(ctx.calls, []);
});
