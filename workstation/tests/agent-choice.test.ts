// The agent choice of `forge init` (spec 2026-12-14-opencode-first-init-design):
// <config>/agent.json on the laptop, read as null when absent or invalid,
// written atomically with mode 600. It holds no secret.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAgentChoice, readAgentChoice, writeAgentChoice } from "../src/services/config/agent-choice.ts";
import { agentChoicePath } from "../src/services/install/paths.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"];
const saved: Record<string, string | undefined> = {};
let dir: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  dir = mkdtempSync(join(tmpdir(), "forge-agent-choice-"));
  process.env.FORGE_HOME = join(dir, "home");
  mkdirSync(process.env.FORGE_HOME);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(dir, { recursive: true, force: true });
});

test("absent reads as null, and loadAgentChoice defaults to claude", () => {
  assert.equal(readAgentChoice(), null);
  assert.equal(loadAgentChoice(), "claude");
});

test("a written choice reads back, and the file is mode 600 in a 0700 directory", () => {
  writeAgentChoice("opencode");
  assert.equal(readAgentChoice(), "opencode");
  assert.equal(loadAgentChoice(), "opencode");
  assert.equal(statSync(agentChoicePath()).mode & 0o777, 0o600);
  assert.equal(statSync(join(dir, "home", ".config", "agent-forge")).mode & 0o777, 0o700);
});

test("an invalid or malformed file reads as null", () => {
  mkdirSync(join(dir, "home", ".config", "agent-forge"), { recursive: true });
  writeFileSync(agentChoicePath(), `${JSON.stringify({ agent: "gemini" })}\n`);
  assert.equal(readAgentChoice(), null);
  writeFileSync(agentChoicePath(), "not json\n");
  assert.equal(readAgentChoice(), null);
  writeFileSync(agentChoicePath(), `${JSON.stringify({ agent: 3 })}\n`);
  assert.equal(readAgentChoice(), null);
});

test("XDG_CONFIG_HOME moves the file", () => {
  process.env.XDG_CONFIG_HOME = join(dir, "xdg");
  writeAgentChoice("codex");
  assert.equal(readAgentChoice(), "codex");
  assert.equal(agentChoicePath(), join(dir, "xdg", "agent-forge", "agent.json"));
});
