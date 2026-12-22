// `forge agents set --small-model` : le petit modèle des sous-agents du kit (T-121).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdAgents } from "../src/commands/project/agents.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { UsageError } from "../../shared/src/workstation-api/envelope.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers } from "../../tests/lib/fake-rpc.ts";

let tmp: string;
const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"];
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-agents-small-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});
const host: LaptopHost = { name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] };
const claude = { agent: "claude", model: null, effort: null };
const SETTINGS = { settings: { roles: { pilot: claude, dev: { ...claude, agent: "codex", smallModel: "gpt-6.2-mini" }, qa: claude }, tickets: {} },
  credentials: { claude: true, codex: true, opencode: true }, running: {} };
const hello = (capabilities: string[]) => rpcAnswers("hello", { protocol: 1, commit: null, verbs: [], capabilities });

// Règle 5 : set avec un petit modèle l'envoie dans le profil, à un hôte qui le déclare ; forge agents le montre par profil.
test("set --small-model sends it in the profile; forge agents shows each profile's small model", async () => {
  const set = fakeContext({ rules: [hello(["agents.small-model"]), rpcAnswers("agents.read", SETTINGS), rpcAnswers("agents.write", SETTINGS)] });
  assert.equal(await cmdAgents(set, ["set", "dev", "codex"], { host: "forge-local", smallModel: "gpt-6.2-mini" }), 0);
  assert.deepEqual(requests(set).find((r) => r.verb === "agents.write")!.params,
    { target: "dev", profile: { agent: "codex", model: null, effort: null, smallModel: "gpt-6.2-mini" } });
  // Sans l'option, le champ gardé est celui de l'hôte, et ne demande aucune capacité.
  const plain = fakeContext({ rules: [rpcAnswers("agents.read", SETTINGS), rpcAnswers("agents.write", SETTINGS)] });
  await cmdAgents(plain, ["set", "dev", "codex"], { host: "forge-local" });
  assert.deepEqual(requests(plain).find((r) => r.verb === "agents.write")!.params.profile, { agent: "codex", model: null, effort: null, smallModel: "gpt-6.2-mini" });
  // La lecture : le petit modèle réglé, haiku sous Claude Code, le modèle de la session ailleurs.
  const read = fakeContext({ rules: [rpcAnswers("agents.read", { ...SETTINGS, settings: { ...SETTINGS.settings, roles: { ...SETTINGS.settings.roles,
    qa: { agent: "opencode", model: null, effort: null } } } })] });
  await cmdAgents(read, [], { host: "forge-local" });
  const rows = Object.fromEntries(read.out_lines.filter((l) => /^(pilot|dev|qa) /.test(l)).map((l) => [l.split(" ")[0]!, l]));
  assert.match(rows.dev!, /gpt-6\.2-mini$/);
  assert.match(rows.pilot!, /haiku$/);
  assert.match(rows.qa!, /\(session model\)$/);
});

// Règle 5 : un nom hors forme est refusé avant d'envoyer quoi que ce soit ; un hôte d'avant n'est pas envoyé un champ qu'il refuserait.
test("set --small-model refuses a malformed name and an older host before sending anything", async () => {
  for (const [tool, bad] of [["claude", "a b"], ["opencode", "claude-haiku-5-5"]] as const) {
    const c = fakeContext({ rules: [hello(["agents.small-model"]), rpcAnswers("agents.write", SETTINGS)] });
    await assert.rejects(() => cmdAgents(c, ["set", "dev", tool], { host: "forge-local", smallModel: bad }), UsageError);
    assert.equal(requests(c).length, 0);
  }
  const old = fakeContext({ rules: [hello([]), rpcAnswers("agents.write", SETTINGS)] });
  await assert.rejects(() => cmdAgents(old, ["set", "dev", "codex"], { host: "forge-local", smallModel: "gpt-6.2-mini" }), /small-model setting/);
  assert.ok(!requests(old).some((r) => r.verb === "agents.write"));
  await assert.rejects(() => cmdAgents(old, ["unset", "dev"], { host: "forge-local", smallModel: "x" }), UsageError);
});
