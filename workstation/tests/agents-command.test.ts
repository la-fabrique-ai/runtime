// `forge agents` on the human's machine, through the protocol (agents.read, agents.write).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdAgents } from "../src/commands/project/agents.ts";
import { runWithDiagnostic } from "../src/ui/diagnostic.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers, rpcRefuses } from "../../tests/lib/fake-rpc.ts";

let tmp: string;
// hosts.json lives under XDG_CONFIG_HOME when it is set (the CI runner sets it): every test file gets its own.
const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"];
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-agents-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});
const host: LaptopHost = { name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] };
const claude = (model: string | null = null) => ({ agent: "claude", model, effort: null });
const SETTINGS = {
  settings: { roles: { pilot: claude(), dev: claude(), qa: claude() }, tickets: {} },
  credentials: { claude: true, codex: true, opencode: true }, running: {},
};

test("forge agents reads agents.read, models when asked; set sends agents.write; --json prints the answer line", async () => {
  const read = fakeContext({ rules: [rpcAnswers("agents.read", SETTINGS)] });
  assert.equal(await cmdAgents(read, [], { host: "forge-local" }), 0);
  assert.deepEqual(requests(read)[0], { v: 1, verb: "agents.read", params: {} });
  assert.match(read.out_lines.join("\n"), /^pilot\s+claude/m);
  const models = fakeContext({ rules: [rpcAnswers("agents.read", { ...SETTINGS, models: { claude: ["opus"], codex: [], opencode: [] } })] });
  assert.equal(await cmdAgents(models, ["models"], { host: "forge-local" }), 0);
  assert.deepEqual(requests(models)[0]!.params, { models: true });
  const set = fakeContext({ rules: [rpcAnswers("agents.write", { ...SETTINGS, settings: { ...SETTINGS.settings, roles: { ...SETTINGS.settings.roles, pilot: claude("opus") } } })] });
  assert.equal(await cmdAgents(set, ["set", "pilot", "claude"], { host: "forge-local", model: "opus" }), 0);
  assert.deepEqual(requests(set)[0], { v: 1, verb: "agents.write", params: { target: "pilot", profile: claude("opus") } });
  assert.match(set.out_lines.join("\n"), /forge start --fresh --host forge-local/);
  const unset = fakeContext({ rules: [rpcAnswers("agents.write", SETTINGS)] });
  assert.equal(await cmdAgents(unset, ["unset", "T-3"], { host: "forge-local", json: true }), 0);
  assert.deepEqual(requests(unset)[0]!.params, { target: "T-3", profile: null });
  assert.deepEqual(JSON.parse(unset.out_lines[0]!), { v: 1, ok: true, data: SETTINGS });
  // A refusal: the host's message, exit 1.
  const bad = fakeContext({ rules: [rpcRefuses("agents.write", "agent-settings", "the agents' settings file is unreadable: fix ~/.config/agent-forge/agents.json")] });
  assert.equal(await runWithDiagnostic(bad, false, (c) => cmdAgents(c, ["unset", "pilot"], { host: "forge-local" })), 1);
  assert.match(bad.err_lines.join("\n"), /settings file is unreadable/);
});
