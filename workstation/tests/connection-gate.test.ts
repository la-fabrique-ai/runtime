import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectionFailureKind } from "../src/services/host/ssh-failure.ts";
import { cmdHcVia } from "../src/commands/team/hc-via.ts";
import { passGate } from "../src/services/host/gate.ts";
import { openMaster } from "../src/services/host/connection.ts";
import { banHint, remoteExec } from "../src/services/host/remote.ts";
import { resetSessions, sessionExec } from "../src/services/host/rpc-session.ts";
import { ladderPath } from "../src/services/host/connection-ladder.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";

const host = (name: string): LaptopHost => ({
  name, kind: "remote", address: "203.0.113.10", port: 22, user: "forge", admin: "ubuntu", adminKey: "/k", exposure: "public", done: ["vm"],
});

// A machine's ssh: `-O check` answers while a master is there; an `-fN` open takes a moment and is
// counted; any other ssh with no master opens a connection of its own (ControlMaster auto), counted too.
// `agentKeys`: what `ssh-add -L` prints. `failOpens`: the opens that fail (the host does not answer).
// `signature`: the host answers, and the agent does not sign: an open fails as ssh says it. A probe (no authentication) counts in
// `probes`, never makes a connection of its own, and fails like an open when `failOpens` (the host does not answer).
function machine(o: { agentKeys?: string; failOpens?: boolean; signature?: "refused" | "unanswered" } = {}) {
  const ctx = fakeContext();
  const state = { master: false, connections: 0, opens: 0, checks: 0, probes: 0 };
  const own = async () => { if (!state.master) { state.connections++; await new Promise((r) => setTimeout(r, 30)); state.master = true; } };
  ctx.exec = async (argv) => {
    ctx.calls.push(argv);
    if (argv[0] === "ssh-add") return { code: o.agentKeys ? 0 : 1, stdout: o.agentKeys ?? "", stderr: "" };
    if (argv.includes("-O")) { state.checks++; return { code: state.master ? 0 : 255, stdout: "", stderr: "" }; }
    if (argv.includes("PreferredAuthentications=none")) {
      state.probes++;
      return o.failOpens
        ? { code: 255, stdout: "", stderr: "ssh: connect to host h port 22: Operation timed out\n" }
        : { code: 255, stdout: "", stderr: "forge@h: Permission denied (publickey).\n" };
    }
    if (argv.includes("-fN")) {
      state.opens++; state.connections++;
      await new Promise((r) => setTimeout(r, 30));
      if (o.signature === "refused") return { code: 255, stdout: "", stderr: "sign_and_send_pubkey: signing failed for ED25519 \"k\" from agent: agent refused operation\nforge@h: Permission denied (publickey).\n" };
      if (o.signature === "unanswered") return { code: 255, stdout: "", stderr: "forge@h: Permission denied (publickey).\n" };
      if (o.failOpens) return { code: 255, stdout: "", stderr: "ssh: connect to host h port 22: Operation timed out\n" };
      state.master = true;
      return { code: 0, stdout: "", stderr: "" };
    }
    await own();
    return { code: 0, stdout: "ok", stderr: "" };
  };
  (ctx as unknown as { stream: unknown }).stream = () => { void own(); return { send() {}, close() {} }; };
  return { ctx, state };
}

function withSshDir<T>(fn: () => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "forge-gate-"));
  const old = process.env.FORGE_SSH_DIR;
  process.env.FORGE_SSH_DIR = dir;
  resetSessions();
  return fn().finally(() => {
    resetSessions();
    if (old === undefined) delete process.env.FORGE_SSH_DIR; else process.env.FORGE_SSH_DIR = old;
    rmSync(dir, { recursive: true, force: true });
  });
}

// Rule 3 and rule 6 (fails without the door: each of them opens a connection of its own, 7 here, not 1).
test("sessions of every kind that meet a missing shared connection open one connection, the others reuse it", () => withSshDir(async () => {
  const { ctx, state } = machine();
  const h = host("h-burst");
  await Promise.all([
    ...[1, 2, 3, 4].map(() => remoteExec(ctx, h, ["true"])),
    ...[1, 2].map(() => sessionExec(ctx, h, { verb: "x" }, 1000)),
  ]);
  assert.equal(state.connections, 1, `${state.connections} connections for 6 sessions`);
  assert.equal(state.opens, 1);
}));

test("a shared connection that is alive costs one -O check and no open", () => withSshDir(async () => {
  const { ctx, state } = machine();
  state.master = true;
  assert.equal(await passGate(ctx, host("h-live")), null);
  assert.deepEqual([state.checks, state.opens, state.connections], [1, 0, 0]);
}));

// Rule 3: the ladder is a file, so the next process meets the rung the first one set.
test("after a failed open the next try waits for the rung, even from another process", () => withSshDir(async () => {
  const { ctx, state } = machine({ failOpens: true });
  const h = host("h-ladder");
  let now = 1_000_000;
  const clock = () => now;
  const first = await passGate(ctx, h, { now: clock, interactive: false });
  assert.equal(first?.code, 255);
  assert.equal(state.opens, 1);
  assert.equal(statSync(ladderPath(h)).mode & 0o777, 0o600);
  // Another process: a fresh context (no memory in common), the same directory.
  const other = machine({ failOpens: true });
  now += 1_000;
  assert.equal((await passGate(other.ctx, h, { now: clock, interactive: false }))?.code, 255);
  assert.equal(other.state.opens, 0, "inside the first rung (2 s): no connection");
  now += 1_500;
  assert.equal((await passGate(other.ctx, h, { now: clock, interactive: false }))?.code, 255);
  assert.deepEqual([other.state.probes, other.state.opens], [1, 0], "past the first rung: one probe that does not authenticate, no signature asked");
  now += 4_000;
  assert.equal((await passGate(other.ctx, h, { now: clock, interactive: false }))?.code, 255);
  assert.equal(other.state.probes, 1, "the second failure waits 5 s, not 2");
  now += 1_500;
  await passGate(other.ctx, h, { now: clock, interactive: false });
  assert.deepEqual([other.state.probes, other.state.opens], [2, 0]);
}));

test("a success starts the ladder over", () => withSshDir(async () => {
  const bad = machine({ failOpens: true });
  const h = host("h-over");
  let now = 5_000_000;
  await passGate(bad.ctx, h, { now: () => now, interactive: false });
  now += 3_000;
  const good = machine();
  assert.equal(await passGate(good.ctx, h, { now: () => now, interactive: false }), null);
  assert.throws(() => statSync(ladderPath(h)));
}));

// T-10: a key that asks for a gesture is never asked for by a session with no keyboard.
test("a background session opens nothing when the agent holds a security key; a command at the keyboard opens it", () => withSshDir(async () => {
  const { ctx, state } = machine({ agentKeys: "sk-ssh-ed25519@openssh.com AAAA key\n" });
  const h = host("h-key");
  const bg = await passGate(ctx, h, { interactive: false });
  assert.equal(bg?.code, 255);
  assert.deepEqual([state.opens, state.connections], [0, 0]);
  assert.equal(await passGate(ctx, h, { interactive: true }), null);
  assert.equal(state.opens, 1);
}));

test("a background session opens the connection itself when the agent holds no key that asks for a gesture", () => withSshDir(async () => {
  const { ctx, state } = machine({ agentKeys: "ssh-ed25519 AAAA key\n" });
  assert.equal(await passGate(ctx, host("h-soft"), { interactive: false }), null);
  assert.equal(state.opens, 1);
}));

// The reviewer's case: a person's `forge connection open` right after a failed try is not held back by the ladder.
test("a command at the keyboard opens right after a failed try; a background session is held back", () => withSshDir(async () => {
  const h = host("h-human");
  const now = () => 9_000_000;
  await passGate(machine({ failOpens: true }).ctx, h, { now, interactive: false });
  const bg = machine();
  assert.equal((await passGate(bg.ctx, h, { now, interactive: false }))?.code, 255);
  assert.equal(bg.state.opens, 0);
  assert.equal(await passGate(bg.ctx, h, { now, interactive: true }), null);
  assert.equal(bg.state.opens, 1);
}));

// Sub-task 2. Rule 3 and rule 6: Herdr App's machines that restart together (hc-via) open one connection.
test("machines of hc-via that restart together open one connection, then reuse it", () => withSshDir(async () => {
  const cfg = mkdtempSync(join(tmpdir(), "forge-cfg-"));
  const old = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = cfg;
  try {
    saveHost({ ...host("forge-via"), done: [] });
    const { ctx, state } = machine();
    (ctx as unknown as { attach: unknown }).attach = async (argv: string[]) => { ctx.calls.push(argv); await new Promise((r) => setTimeout(r, 30)); if (!state.master) state.connections++; state.master = true; return 0; };
    const codes = await Promise.all([1, 2, 3, 4].map(() => cmdHcVia(ctx, "forge-via", "agent-web-lead", "bash")));
    assert.deepEqual(codes, [0, 0, 0, 0]);
    assert.equal(state.connections, 1, `${state.connections} connections for 4 machines`);
    assert.equal(state.opens, 1);
  } finally {
    if (old === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = old;
    rmSync(cfg, { recursive: true, force: true });
  }
}));

// The value that chooses the line: timeout or refusal, and the exposure.
test("a connection that timed out is told from a refusal, and the firewall only on a public host", () => {
  const timeout = "ssh: connect to host h port 22: Operation timed out";
  const refused = "ssh: connect to host h port 22: Connection refused";
  assert.equal(connectionFailureKind({ exposure: "public" }, timeout), "timeout-public");
  assert.equal(connectionFailureKind({ exposure: "lan" }, timeout), "timeout");
  assert.equal(connectionFailureKind({ exposure: "public" }, refused), "refused-public");
  assert.equal(connectionFailureKind({ exposure: "lan" }, refused), "other");
  // The line is built from that value: no hint for another failure.
  assert.equal(banHint({ name: "h", exposure: "public" }, "Permission denied"), "");
});

// Rule 6 (forge connection open on a public host whose port 22 is dropped said nothing of the firewall).
test("an open that times out says the firewall may block this address, on a public host only", () => withSshDir(async () => {
  const pub = { ...host("h-open-pub"), exposure: "public" } as LaptopHost;
  await assert.rejects(openMaster(machine({ failOpens: true }).ctx, pub, { interactive: true }), /firewall may be blocking/);
  const lan = { ...host("h-open-lan"), exposure: "lan" } as LaptopHost;
  await assert.rejects(openMaster(machine({ failOpens: true }).ctx, lan, { interactive: true }),
    (e: Error) => /timed out/.test(e.message) && !/firewall/.test(e.message));
}));
