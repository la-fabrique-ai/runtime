import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdHcVia } from "../src/commands/team/hc-via.ts";
import { passGate } from "../src/services/host/gate.ts";
import { ensureConnection, openMaster } from "../src/services/host/connection.ts";
import { awaitingHuman, waitPath } from "../src/services/host/human-wait.ts";
import { permissionDeniedSentence, SignatureMissed } from "../src/services/host/agent-refused.ts";
import { callHost } from "../src/services/host/rpc-client.ts";
import { answered, HostUnreachable, remoteExec, remoteExecForwarding } from "../src/services/host/remote.ts";
import { resetSessions, sessionExec } from "../src/services/host/rpc-session.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";

const host = (name: string): LaptopHost => ({
  name, kind: "remote", address: "203.0.113.10", port: 22, user: "forge", admin: "ubuntu", adminKey: "/k", exposure: "public", done: ["vm"],
});

const REFUSED = "sign_and_send_pubkey: signing failed for ED25519 \"k\" from agent: agent refused operation\nforge@h: Permission denied (publickey).\n";
const DENIED = "forge@h: Permission denied (publickey).\n";
const TIMEOUT = "ssh: connect to host h port 22: Operation timed out\n";

// A machine's ssh. `-fN` is an authenticated open (a signature asked), counted, and it ends as `open` says; a probe
// (PreferredAuthentications=none) never signs and answers like a host that is there, or times out when `up` is false;
// any other ssh runs `calls` and is counted in `ran`.
function machine(o: { open?: "ok" | "refused" | "denied" | "timeout"; up?: boolean } = {}) {
  const ctx = fakeContext();
  const state = { master: false, opens: 0, probes: 0, ran: 0 };
  let up = o.up ?? true;
  let open = o.open ?? "ok";
  ctx.exec = async (argv) => {
    ctx.calls.push(argv);
    if (argv[0] === "ssh-add") return { code: 1, stdout: "", stderr: "" };
    if (argv.includes("-O")) return { code: state.master ? 0 : 255, stdout: "", stderr: "" };
    if (argv.includes("PreferredAuthentications=none")) {
      state.probes++;
      return up ? { code: 255, stdout: "", stderr: DENIED } : { code: 255, stdout: "", stderr: TIMEOUT };
    }
    if (argv.includes("-fN")) {
      state.opens++;
      if (open === "ok") { state.master = true; return { code: 0, stdout: "", stderr: "" }; }
      return { code: 255, stdout: "", stderr: open === "refused" ? REFUSED : open === "denied" ? DENIED : TIMEOUT };
    }
    state.ran++;
    return { code: 0, stdout: "ok", stderr: "" };
  };
  (ctx as unknown as { stream: unknown }).stream = () => { state.ran++; return { send() {}, close() {} }; };
  (ctx as unknown as { attach: unknown }).attach = async () => { state.ran++; return 0; };
  return { ctx, state, set: (n: { open?: typeof open; up?: boolean }) => { open = n.open ?? open; up = n.up ?? up; } };
}

function withSshDir<T>(fn: () => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "forge-human-wait-"));
  const old = process.env.FORGE_SSH_DIR;
  process.env.FORGE_SSH_DIR = dir;
  resetSessions();
  return fn().finally(() => {
    resetSessions();
    if (old === undefined) delete process.env.FORGE_SSH_DIR; else process.env.FORGE_SSH_DIR = old;
    rmSync(dir, { recursive: true, force: true });
  });
}

// A background process opens, the signature does not come: the host waits for the human.
async function waiting(h: LaptopHost, open: "refused" | "denied" = "refused") {
  const first = machine({ open });
  assert.equal((await passGate(first.ctx, h, { interactive: false }))?.code, 255);
  assert.equal(first.state.opens, 1);
  assert.ok(awaitingHuman(h));
}

// Rule 6, the bug that happened: a request left without a signature was followed by another, without end.
for (const open of ["refused", "denied"] as const) {
  test(`after a background open left without a signature (${open}) the next background call runs no ssh, even long after the last rung`, () => withSshDir(async () => {
    const h = host(`h-bug-${open}`);
    await waiting(h, open);
    assert.equal(statSync(waitPath(h)).mode & 0o777, 0o600);
    const later = machine({ open: "refused" });
    for (const hours of [0, 1, 5]) {
      const now = Date.now() + hours * 3_600_000;
      const r = await passGate(later.ctx, h, { interactive: false, now: () => now });
      assert.equal(r?.code, 255);
      assert.match(r?.stderr ?? "", /forge connection open/);
    }
    assert.deepEqual([later.state.opens, later.state.probes, later.state.ran], [0, 0, 0]);
  }));
}

// Rule 1: a background process never authenticates for a host that waits, one entry path each.
test("remote.ts: a read of a host that waits for the human runs no ssh", () => withSshDir(async () => {
  const h = host("h-in-remote");
  await waiting(h);
  const m = machine();
  const r = await remoteExec(m.ctx, h, ["true"]);
  assert.equal(r.code, 255);
  assert.deepEqual([m.state.opens, m.state.probes, m.state.ran], [0, 0, 0]);
  const f = await remoteExecForwarding(m.ctx, h, ["true"]);
  assert.equal(f.code, 255);
  assert.deepEqual([m.state.opens, m.state.probes, m.state.ran], [0, 0, 0]);
}));

test("rpc-session.ts: the console's session of a host that waits for the human opens nothing", () => withSshDir(async () => {
  const h = host("h-in-session");
  await waiting(h);
  const m = machine();
  assert.equal(await sessionExec(m.ctx, h, { verb: "x" }, 500), null);
  assert.deepEqual([m.state.opens, m.state.probes, m.state.ran], [0, 0, 0]);
}));

test("hc-via: an agent's terminal on a host that waits for the human fails at once and names forge connection open", () => withSshDir(async () => {
  const cfg = mkdtempSync(join(tmpdir(), "forge-cfg-"));
  const old = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = cfg;
  try {
    const h = { ...host("forge-in-via"), done: [] };
    saveHost(h);
    await waiting(h);
    const m = machine();
    const errs: string[] = [];
    (m.ctx as unknown as { err: (l: string) => void }).err = (l) => errs.push(l);
    assert.equal(await cmdHcVia(m.ctx, h.name, "agent-web-lead", "bash"), 255);
    assert.deepEqual([m.state.opens, m.state.probes, m.state.ran], [0, 0, 0]);
    assert.ok(errs.some((l) => l.includes("forge connection open")));
  } finally {
    if (old === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = old;
    rmSync(cfg, { recursive: true, force: true });
  }
}));

// Rule 6: told apart from a host that does not answer, on the code the engine and `forge call` read.
test("a host that waits for the human answers awaiting-human, never unreachable", () => withSshDir(async () => {
  const h = host("h-code");
  await waiting(h);
  const a = await callHost(machine().ctx, h, "hello" as never, {} as never);
  assert.equal(a.ok, false);
  assert.equal(!a.ok && a.error.code, "awaiting-human");
}));

test("a signature not given is not a host that does not answer; a host that times out is", () => withSshDir(async () => {
  await assert.rejects(openMaster(machine({ open: "refused" }).ctx, host("h-6a"), { interactive: false }), SignatureMissed);
  await assert.rejects(openMaster(machine({ open: "denied" }).ctx, host("h-6b"), { interactive: false }), (e: Error) => e instanceof SignatureMissed && /Permission denied/.test(e.message));
  // ssh's 255 with those words is the host's answer to a failed authentication.
  assert.throws(() => answered({ name: "h" }, { code: 255, stderr: DENIED }), (e: Error) => !(e instanceof HostUnreachable) && /Permission denied/.test(e.message));
  assert.throws(() => answered({ name: "h" }, { code: 255, stderr: TIMEOUT }), HostUnreachable);
  // And only a timeout is the ladder's business: a missed signature leaves no rung.
  await assert.rejects(openMaster(machine({ open: "timeout" }).ctx, host("h-6c"), { interactive: false }), (e: Error) => !(e instanceof SignatureMissed));
  assert.ok(!awaitingHuman(host("h-6c")));
}));

// Rule 3: the states of one host's connection.
test("closed, request, waiting; waiting, gesture, request, open", () => withSshDir(async () => {
  const h = host("h-states-a");
  await waiting(h);
  const m = machine({ open: "ok" });
  await openMaster(m.ctx, h, { interactive: false, lift: true });
  assert.equal(m.state.opens, 1, "the gesture makes its one request");
  assert.ok(!awaitingHuman(h), "and the wait is over once it opened");
  assert.equal(await passGate(m.ctx, h, { interactive: false }), null);
}));

test("waiting, gesture, request that fails the same way, waiting again; one request only", () => withSshDir(async () => {
  const h = host("h-states-b");
  await waiting(h);
  const m = machine({ open: "refused" });
  await assert.rejects(openMaster(m.ctx, h, { interactive: true, lift: true }), SignatureMissed);
  assert.equal(m.state.opens, 1);
  assert.ok(awaitingHuman(h));
  assert.equal((await passGate(m.ctx, h, { interactive: false }))?.code, 255);
  assert.equal(m.state.opens, 1, "the background call after it asks nothing");
}));

// What `forge connection open` calls (commands/machine/connection.ts), from a launcher with no terminal on its input.
test("forge connection open lifts the wait with one request, with no terminal", () => withSshDir(async () => {
  const h = host("h-states-c");
  await waiting(h);
  const m = machine();
  await ensureConnection(m.ctx, h, { lift: true });
  assert.equal(m.state.opens, 1);
  assert.ok(!awaitingHuman(h));
}));

test("unreachable, probe, request: the host that does not answer is probed without a signature, then opened once", () => withSshDir(async () => {
  const h = host("h-states-d");
  let now = 1_000_000;
  const clock = () => now;
  const m = machine({ open: "timeout", up: false });
  assert.equal((await passGate(m.ctx, h, { interactive: false, now: clock }))?.code, 255);
  assert.deepEqual([m.state.opens, m.state.probes], [1, 0], "the first try is the open itself");
  now += 3_000;
  assert.equal((await passGate(m.ctx, h, { interactive: false, now: clock }))?.code, 255);
  assert.deepEqual([m.state.opens, m.state.probes], [1, 1], "the host still does not answer: a probe, no signature asked");
  assert.ok(!awaitingHuman(h), "an unreachable host is not a wait for the human");
  now += 10_000;
  m.set({ up: true, open: "ok" });
  assert.equal(await passGate(m.ctx, h, { interactive: false, now: clock }), null);
  assert.deepEqual([m.state.opens, m.state.probes], [2, 2], "it answers: one authenticated open");
}));

// The choice of the builder: a file that is there but unreadable stays a wait.
test("a wait file that is unreadable still holds background processes back, and a gesture lifts it", () => withSshDir(async () => {
  const h = host("h-odd");
  mkdirSync(join(process.env.FORGE_SSH_DIR!, "forge-cm"), { recursive: true, mode: 0o700 });
  writeFileSync(waitPath(h), "\u0000not json{", { mode: 0o600 });
  const m = machine();
  assert.equal((await passGate(m.ctx, h, { interactive: false }))?.code, 255);
  assert.deepEqual([m.state.opens, m.state.probes, m.state.ran], [0, 0, 0]);
  await openMaster(m.ctx, h, { interactive: true });
  assert.equal(m.state.opens, 1);
  assert.ok(!awaitingHuman(h));
}));

test("a background open that only gave up waiting for the lock does not leave the host waiting for the human", () => withSshDir(async () => {
  const h = host("h-lock");
  const lock = join(process.env.FORGE_SSH_DIR!, "forge-cm", `${h.name}.lock`);
  mkdirSync(lock, { recursive: true, mode: 0o700 });
  writeFileSync(join(lock, "pid"), String(process.pid));
  await assert.rejects(openMaster(machine().ctx, h, { interactive: false, waitMs: 50 }), /longer than this call may wait/);
  assert.ok(!awaitingHuman(h));
}));

// Rule 1: text a host wrote (its banner, its list of methods) reaches the terminal bounded and without control characters.
const HOSTILE = `forge@h: Permission denied (publickey,\x1b[2J\x1b]0;x\x07${"m".repeat(5000)}).\n`;
const clean = (m: string) => !/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(m) && m.length < 2500;

test("host text in an authentication failure or a wait is bounded and printable", () => withSshDir(async () => {
  assert.throws(() => answered({ name: "h-hostile" }, { code: 255, stderr: HOSTILE }), (e: Error) => !(e instanceof HostUnreachable) && clean(e.message));
  assert.ok(clean(permissionDeniedSentence("h-hostile", HOSTILE)));
  const h = host("h-hostile-wait");
  await waiting(h);
  assert.throws(() => answered(h, { code: 255, stderr: HOSTILE }), (e: Error) => clean(e.message));
  const ctx = machine().ctx;
  const base = ctx.exec;
  ctx.exec = async (argv, o) => argv.includes("-fN") || argv.includes("PreferredAuthentications=none") ? { code: 255, stdout: "", stderr: HOSTILE } : base(argv, o);
  const a = await callHost(ctx, h, "hello" as never, {} as never);
  assert.ok(!a.ok && a.error.code === "awaiting-human" && clean(a.error.message));
}));
