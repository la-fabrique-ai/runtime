// The credential step of forge install for OpenCode and Codex (spec
// 2026-12-14-opencode-first-init-design, §6.3, relecture): the host's
// auth.json already there → already; else an explicit choice — a dedicated API
// key for the host first, then the copy of this machine's auth.json with its
// warning, else the tool's login run attached in the human's terminal, then the
// file copied through ssh's stdin; "none" and "stop here" end the step. The
// file is never printed nor in an argv.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureCodexAuth, ensureOpencodeAuth, localCodexAuthPath, localOpencodeAuthPath } from "../src/services/install/host-steps.ts";
import type { LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule, type FakeContext } from "../../tests/lib/fake-context.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "CODEX_HOME"];
const saved: Record<string, string | undefined> = {};
let dir: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  dir = mkdtempSync(join(tmpdir(), "forge-auth-"));
  process.env.FORGE_HOME = join(dir, "home");
  process.env.XDG_DATA_HOME = join(dir, "data");
  process.env.CODEX_HOME = join(dir, "codex-home");
  mkdirSync(process.env.FORGE_HOME);
  mkdirSync(process.env.XDG_DATA_HOME);
  mkdirSync(process.env.CODEX_HOME);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(dir, { recursive: true, force: true });
});

const HOST: LaptopHost = {
  name: "forge-local", kind: "lima", address: "127.0.0.1", port: 60022, user: "forge", admin: "me",
  adminKey: "/k", exposure: "local", done: [],
};

const OPENCODE_PROBE = "'test' '-s' '.config/agent-forge/opencode-auth.json'";
const CODEX_PROBE = "'test' '-s' '.config/agent-forge/codex-auth.json'";
const OPENCODE_STORE = "cat > .config/agent-forge/opencode-auth.json";
const CODEX_STORE = "cat > .config/agent-forge/codex-auth.json";
const AUTH = JSON.stringify({ mistral: { type: "api", key: "sk-one" } });

// The store call's stdin, captured by the rule's respond.
function captured(match: string, input: string, sink: { got: string | null }): ExecRule {
  return { match, input, respond: (o) => { sink.got = o?.input ?? null; } };
}

test("OpenCode: the host already has its auth.json → already, nothing asked", async () => {
  const ctx = fakeContext({ rules: [{ match: OPENCODE_PROBE, code: 0 }], answers: [] });
  assert.equal(await ensureOpencodeAuth(ctx, HOST), "already");
  assert.equal(ctx.err_lines.filter((l) => l.includes("> [")).length, 0);
});

test("OpenCode: this machine's auth.json exists → the copy is an explicit choice that says what it implies, then goes through ssh's stdin, never printed", async () => {
  mkdirSync(join(process.env.XDG_DATA_HOME!, "opencode"), { recursive: true });
  writeFileSync(localOpencodeAuthPath(), `${AUTH}\n`);
  const sink = { got: null as string | null };
  // Choice 2: copy this machine's login (choice 1 is the dedicated API key).
  const ctx = fakeContext({ rules: [{ match: OPENCODE_PROBE, code: 1 }, captured(OPENCODE_STORE, AUTH, sink)], answers: [2] });
  assert.equal(await ensureOpencodeAuth(ctx, HOST), "stored");
  assert.equal(sink.got, `${AUTH}\n`);
  assert.ok(![...ctx.out_lines, ...ctx.err_lines].join("\n").includes("sk-one"));
  // The choice's label carries the warning; the summary line says it too.
  assert.match(ctx.err_lines.join("\n"), /it will serve every agent of this host/);
  assert.match(ctx.out_lines.join("\n"), /serves every agent of this host/);
  // The write goes through sh -c with umask 077 and chmod 600.
  const store = ctx.calls.find((c) => c.join(" ").includes(OPENCODE_STORE))!;
  assert.ok(store.join(" ").includes("umask 077") && store.join(" ").includes("chmod 600"));
});

test("OpenCode: the first proposed choice is a dedicated API key for the host, before any copy", async () => {
  mkdirSync(join(process.env.XDG_DATA_HOME!, "opencode"), { recursive: true });
  writeFileSync(localOpencodeAuthPath(), `${AUTH}\n`);
  const ctx = fakeContext({ rules: [{ match: OPENCODE_PROBE, code: 1 }], answers: [3] });
  await ensureOpencodeAuth(ctx, HOST);
  const asked = ctx.err_lines.join("\n");
  const key = asked.indexOf("dedicated API key");
  const copy = asked.indexOf("copy this machine's login");
  assert.ok(key !== -1 && copy !== -1 && key < copy, asked);
});

test("OpenCode: no local auth.json → the dedicated-API-key login runs attached, then the file is copied", async () => {
  const ctx = fakeContext({ rules: [{ match: OPENCODE_PROBE, code: 1 }, captured(OPENCODE_STORE, AUTH, { got: null })], answers: [1] });
  // The login writes the local auth.json while it runs.
  const attach = ctx.attach;
  ctx.attach = async (argv, o) => {
    mkdirSync(join(process.env.XDG_DATA_HOME!, "opencode"), { recursive: true });
    writeFileSync(localOpencodeAuthPath(), `${AUTH}\n`);
    return attach(argv, o);
  };
  assert.equal(await ensureOpencodeAuth(ctx, HOST), "stored");
  assert.deepEqual(ctx.attachCalls.map((c) => c.argv), [["opencode", "auth", "login"]]);
});

test("OpenCode: no local auth.json, login run, but it wrote nothing → error naming the file", async () => {
  const ctx = fakeContext({ rules: [{ match: OPENCODE_PROBE, code: 1 }], answers: [1] });
  await assert.rejects(ensureOpencodeAuth(ctx, HOST), /wrote no .*opencode\/auth\.json/);
});

test("OpenCode: no local auth.json, login fails → error", async () => {
  const ctx = fakeContext({ rules: [{ match: OPENCODE_PROBE, code: 1 }], answers: [1], attachCode: 1 });
  await assert.rejects(ensureOpencodeAuth(ctx, HOST), /failed \(exit code 1\)/);
});

test("OpenCode: none → none (the free opencode/... models), and nothing is copied", async () => {
  mkdirSync(join(process.env.XDG_DATA_HOME!, "opencode"), { recursive: true });
  writeFileSync(localOpencodeAuthPath(), `${AUTH}\n`);
  const ctx = fakeContext({ rules: [{ match: OPENCODE_PROBE, code: 1 }], answers: [3] });
  assert.equal(await ensureOpencodeAuth(ctx, HOST), "none");
  assert.match(ctx.err_lines.join("\n"), /free models/);
  assert.ok(!ctx.calls.some((c) => c.join(" ").includes(OPENCODE_STORE)));
});

test("OpenCode: stop here → error", async () => {
  const ctx = fakeContext({ rules: [{ match: OPENCODE_PROBE, code: 1 }], answers: [4] });
  await assert.rejects(ensureOpencodeAuth(ctx, HOST), /no OpenCode login given/);
});

test("Codex: the host already has its auth.json → already", async () => {
  const ctx = fakeContext({ rules: [{ match: CODEX_PROBE, code: 0 }], answers: [] });
  assert.equal(await ensureCodexAuth(ctx, HOST), "already");
});

test("Codex: this machine's auth.json exists → copied only on the explicit choice; none → Codex only", async () => {
  writeFileSync(localCodexAuthPath(), `${JSON.stringify({ OPENAI_API_KEY: "sk-two" })}\n`);
  const sink = { got: null as string | null };
  const ctx = fakeContext({
    rules: [{ match: CODEX_PROBE, code: 1 }, captured(CODEX_STORE, "sk-two", sink)],
    answers: [2],
  });
  assert.equal(await ensureCodexAuth(ctx, HOST), "stored");
  assert.ok(sink.got!.includes("sk-two"));
  rmSync(localCodexAuthPath());
  const none = fakeContext({ rules: [{ match: CODEX_PROBE, code: 1 }], answers: [3] });
  assert.equal(await ensureCodexAuth(none, HOST), "none");
  assert.match(none.err_lines.join("\n"), /Codex only/);
});

test("Codex: no local auth.json → the first choice runs codex login --with-api-key (dedicated key), then the file is copied", async () => {
  const ctx = fakeContext({ rules: [{ match: CODEX_PROBE, code: 1 }, captured(CODEX_STORE, "sk-two", { got: null })], answers: [1] });
  const attach = ctx.attach;
  ctx.attach = async (argv, o) => {
    writeFileSync(localCodexAuthPath(), `${JSON.stringify({ OPENAI_API_KEY: "sk-two" })}\n`);
    return attach(argv, o);
  };
  assert.equal(await ensureCodexAuth(ctx, HOST), "stored");
  assert.deepEqual(ctx.attachCalls.map((c) => c.argv), [["codex", "login", "--with-api-key"]]);
});

test("a local auth.json that is not a JSON object is refused before any write", async () => {
  mkdirSync(join(process.env.XDG_DATA_HOME!, "opencode"), { recursive: true });
  writeFileSync(localOpencodeAuthPath(), "not json\n");
  const ctx = fakeContext({ rules: [{ match: OPENCODE_PROBE, code: 1 }], answers: [2] });
  await assert.rejects(ensureOpencodeAuth(ctx, HOST), /not the JSON file/);
  assert.ok(!ctx.calls.some((c) => c.join(" ").includes(OPENCODE_STORE)));
});
