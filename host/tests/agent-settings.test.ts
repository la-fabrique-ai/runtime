import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyChange, defaultSettings, parseSettings, profileArgs, readAgentSettings, resolveProfile, roleOfMission, writeAgentSettings,
} from "../src/services/project/agents.ts";
import { parseTarget } from "../../shared/src/config/agent.ts";

const codex = { agent: "codex" as const, model: "gpt-6.2-sol", effort: "high" as const };

test("no file: Claude Code everywhere, and forge-agent gets no option", () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-agents-"));
  try {
    const s = readAgentSettings(join(dir, "agents.json"));
    assert.deepEqual(s, defaultSettings());
    assert.deepEqual(profileArgs(resolveProfile(s, "pilot")), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a ticket's role wins over the role; a rebase is development; the Pilot ignores tickets", () => {
  let s = applyChange(defaultSettings(), parseTarget("qa"), codex);
  s = applyChange(s, parseTarget("T-3/dev"), { agent: "codex", model: null, effort: null });
  assert.equal(resolveProfile(s, roleOfMission("rebase"), "T-3").agent, "codex");
  assert.equal(resolveProfile(s, roleOfMission("dev"), "T-4").agent, "claude");
  assert.deepEqual(resolveProfile(s, "qa", "T-3"), codex);
  assert.equal(resolveProfile(s, "pilot", "T-3").agent, "claude");
  assert.deepEqual(profileArgs(codex), ["--forge-agent", "codex", "--forge-model", "gpt-6.2-sol", "--forge-effort", "high"]);
  // T-3 sets both roles; unset removes the ticket.
  s = applyChange(s, parseTarget("T-3"), null);
  assert.deepEqual(s.tickets, {});
});

test("written 600 and read back; a bad tool, model, effort, role or target is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-agents-"));
  try {
    const path = join(dir, "agents.json");
    const s = applyChange(defaultSettings(), parseTarget("T-12/qa"), codex);
    writeAgentSettings(s, path);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.deepEqual(readAgentSettings(path), s);
    assert.deepEqual(parseSettings(JSON.parse(readFileSync(path, "utf8")), path), s);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  for (const roles of [{ pilot: { agent: "gpt" } }, { dev: { agent: "codex", model: "--yolo" } }, { qa: { agent: "codex", effort: "huge" } }, { boss: { agent: "codex" } }]) {
    assert.throws(() => parseSettings({ version: 1, roles }, "x"));
  }
  for (const t of ["T-3/pilot", "nope", "T-3/qa/x"]) assert.throws(() => parseTarget(t));
});

test("OpenCode: a model is provider/model, and only a mission runs without a screen", () => {
  const opencode = { agent: "opencode" as const, model: "anthropic/claude-sonnet-5-5", effort: "max" as const };
  assert.deepEqual(parseSettings({ version: 1, roles: { qa: opencode } }, "x").roles.qa, opencode);
  assert.throws(() => parseSettings({ version: 1, roles: { qa: { ...opencode, model: "claude-sonnet-5-5" } } }, "x"), /provider\/model/);
  assert.deepEqual(profileArgs(opencode, { mission: true }).slice(-1), ["--forge-mission"]);
  assert.ok(!profileArgs(opencode).includes("--forge-mission"));
  assert.ok(!profileArgs(codex, { mission: true }).includes("--forge-mission"));
});
