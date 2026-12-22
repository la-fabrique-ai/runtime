// `forge agents set` ne change que ce qu'on lui dit (T-129, règle 5) : une option absente garde la valeur de l'hôte ;
// un autre outil remet le modèle et le petit modèle par défaut ; un nom hors forme est refusé avant tout envoi.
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
  tmp = mkdtempSync(join(tmpdir(), "forge-agents-keeps-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});
const host: LaptopHost = { name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] };
const claude = { agent: "claude", model: null, effort: null };
const codexSet = { agent: "codex", model: "gpt-6.2-sol", effort: "high", smallModel: "gpt-6.2-mini" };
const settings = (dev: object, tickets: object = {}) => ({
  settings: { roles: { pilot: claude, dev, qa: claude }, tickets },
  credentials: { claude: true, codex: true, opencode: true }, running: {},
});
const writes = (ctx: ReturnType<typeof fakeContext>) => requests(ctx).filter((r) => r.verb === "agents.write").map((r) => r.params);
const run = (read: object, args: string[], opts: Parameters<typeof cmdAgents>[2]) => {
  const ctx = fakeContext({ rules: [rpcAnswers("agents.read", read), rpcAnswers("agents.write", read), rpcAnswers("hello", { protocol: 1, commit: null, verbs: [], capabilities: ["agents.small-model"] })] });
  return cmdAgents(ctx, args, { host: "forge-local", ...opts }).then(() => ctx);
};

test("the same tool keeps each option that is not given, from the host's profile", async () => {
  const read = settings(codexSet);
  assert.deepEqual(writes(await run(read, ["set", "dev", "codex"], { smallModel: "gpt-6.2-nano" })),
    [{ target: "dev", profile: { ...codexSet, smallModel: "gpt-6.2-nano" } }]);
  assert.deepEqual(writes(await run(read, ["set", "dev", "codex"], { effort: "low" })), [{ target: "dev", profile: { ...codexSet, effort: "low" } }]);
  assert.deepEqual(writes(await run(read, ["set", "dev", "codex"], { model: "gpt-6.3" })), [{ target: "dev", profile: { ...codexSet, model: "gpt-6.3" } }]);
});

test("another tool puts the model and the small model back to the default, says so, and keeps an effort it has", async () => {
  const ctx = await run(settings(codexSet), ["set", "dev", "claude"], {});
  assert.deepEqual(writes(ctx), [{ target: "dev", profile: { agent: "claude", model: null, effort: "high" } }]);
  assert.ok(ctx.out_lines.some((l) => l.includes("went back to the default")), ctx.out_lines.join("\n"));
  // Un effort que le nouvel outil n'a pas repart aussi.
  const xhigh = await run(settings({ ...codexSet, effort: "xhigh" }), ["set", "dev", "opencode"], {});
  assert.equal((writes(xhigh)[0]!.profile as { effort: unknown }).effort, "xhigh");
  const low = await run(settings({ ...claude, effort: "max" }), ["set", "dev", "codex"], {});
  assert.equal((writes(low)[0]!.profile as { effort: unknown }).effort, null);
  // Ce qu'on donne l'emporte.
  assert.deepEqual(writes(await run(settings(codexSet), ["set", "dev", "claude"], { model: "opus" }))[0]!.profile,
    { agent: "claude", model: "opus", effort: "high" });
});

test("a ticket's development and QA that differ each keep their own fields", async () => {
  const read = settings(codexSet, { "T-3": { qa: { ...codexSet, model: "gpt-6.1", smallModel: null } } });
  const got = writes(await run(read, ["set", "T-3", "codex"], { effort: "low" }));
  assert.deepEqual(got, [
    { target: "T-3/dev", profile: { ...codexSet, effort: "low" } },
    { target: "T-3/qa", profile: { agent: "codex", model: "gpt-6.1", effort: "low" } },
  ]);
});

test("a malformed name is refused before anything is sent", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("agents.read", settings(codexSet)), rpcAnswers("agents.write", settings(codexSet))] });
  await assert.rejects(() => cmdAgents(ctx, ["set", "dev", "opencode"], { host: "forge-local", model: "claude-opus" }), UsageError);
  assert.equal(requests(ctx).length, 0);
});
