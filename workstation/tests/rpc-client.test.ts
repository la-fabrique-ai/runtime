import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { callHost } from "../src/services/host/rpc-client.ts";
import { cmdCall } from "../src/commands/call.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";

// remoteCommand quote chaque mot de la commande distante.
const RPC = "'forge-host' 'rpc'";
const host: LaptopHost = { name: "forge-test", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] };
const answering = (line: string) => fakeContext({ rules: [{ match: RPC, stdout: `${line}\n` }] });

test("a call sends one request on stdin and returns the data", async () => {
  const ctx = answering('{"v":1,"ok":true,"data":{"protocol":1,"commit":null,"verbs":[]}}');
  assert.deepEqual(await callHost(ctx, host, "hello", {}), { ok: true, data: { protocol: 1, commit: null, verbs: [] } });
  assert.deepEqual(JSON.parse(ctx.execOptions[0]!.input!), { v: 1, verb: "hello", params: {} });
  assert.ok(ctx.calls[0]!.includes("ForwardAgent=no"));
});
test("a refusal comes back as it is", async () => {
  const ctx = answering('{"v":1,"ok":false,"error":{"code":"stale","message":"m","current":4}}');
  assert.deepEqual(await callHost(ctx, host, "ticket.approve", { id: "T-1", file: "spec", revision: 3 }),
    { ok: false, error: { code: "stale", message: "m", current: 4 } });
});
test("no answer: unreachable for a read, outcome-unknown for a write", async () => {
  const down = () => fakeContext({ rules: [{ match: RPC, code: 255 }] });
  const read = await callHost(down(), host, "tickets.list", {});
  assert.equal(read.ok === false && read.error.code, "unreachable");
  const write = await callHost(down(), host, "ticket.cancel", { id: "T-1" });
  assert.equal(write.ok === false && write.error.code, "outcome-unknown");
});
// Measured on a VM, its master's sessions exhausted (sshd's MaxSessions): ssh prints the refusal and opens a new
// connection of its own, where `forge rpc` runs once. Another error of the multiplexer may come after forge rpc
// started: a write is then never replayed.
test("a session the shared connection refused is answered over ssh's own new connection; another mux error is not replayed", async () => {
  const refused = fakeContext({ rules: [{ match: RPC, stdout: '{"v":1,"ok":true,"data":{"protocol":1,"commit":null,"verbs":[]}}\n',
    stderr: "mux_client_request_session: session request failed: Session open refused by peer\nControlSocket /s already exists, disabling multiplexing\n" }] });
  assert.deepEqual(await callHost(refused, host, "hello", {}), { ok: true, data: { protocol: 1, commit: null, verbs: [] } });
  assert.equal(refused.calls.length, 1);
  const broken = fakeContext({ rules: [{ match: RPC, code: 255, stderr: "mux_client_read_packet: read header failed: Broken pipe\n" }] });
  const write = await callHost(broken, host, "ticket.retry", { id: "T-1" });
  assert.equal(write.ok === false && write.error.code, "outcome-unknown");
  assert.equal(broken.calls.length, 1);
});
test("pilot.messages: the actions a host sends are checked again here, and left whole when they do not fit; the messages stay", async () => {
  const conversation = "11111111-2222-4333-8444-555555555555";
  const messages = [{ who: "human", at: "2026-12-07T10:00:00.000Z", text: "a" }, { who: "pilot", at: "2026-12-07T10:01:00.000Z", text: "b" }];
  const base = { session: "idle", conversation, accepts: true, truncated: false, messages };
  const call = async (data: unknown) => {
    const answer = await callHost(answering(JSON.stringify({ v: 1, ok: true, data })), host, "pilot.messages", {});
    assert.ok(answer.ok);
    return answer.data as Record<string, unknown>;
  };
  const good = [[{ kind: "read", path: "src/a.js" }, { kind: "command" }], []];
  assert.deepEqual(await call({ ...base, actions: good }), { ...base, actions: good });
  assert.deepEqual(await call(base), base); // an older host
  for (const actions of [[[{ kind: "command", command: "SECRET" }], []], [[{ kind: "read", path: "/etc/SECRET" }], []], [[{ kind: "read", path: "../SECRET" }], []],
    [[{ kind: "shell" }], []], [[{ kind: "command" }]], "SECRET", [[{ kind: "read", path: "a", at: "SECRET" }], []]]) {
    const data = await call({ ...base, actions });
    assert.deepEqual(data, base);
    assert.doesNotMatch(JSON.stringify(data), /SECRET/);
  }
  // Without a verified conversation there are no actions.
  const { conversation: _c, ...unverified } = base;
  assert.deepEqual(await call({ ...unverified, actions: good }), unverified);
  for (const other of [{ conversation: "not-an-id" }, { session: "lost", accepts: false }, { session: "unknown", accepts: false }]) {
    assert.deepEqual(await call({ ...base, ...other, actions: good }), { ...base, ...other });
  }
});
test("a host without forge rpc is host-outdated", async () => {
  const old = fakeContext({ rules: [{ match: RPC, code: 1, stderr: "Error: unknown command 'rpc'\nUsage: forge …" }] });
  const a = await callHost(old, host, "hello", {});
  assert.equal(a.ok === false && a.error.code, "host-outdated");
});
test("pilot.open forwards the agent when the host cannot say its repositories; a cloud host is refused", async () => {
  const ctx = answering('{"v":1,"ok":true,"data":{}}');
  await callHost(ctx, host, "pilot.open", { id: "T-1" });
  const call = ctx.calls.find((c) => c.join(" ").includes(RPC))!;
  assert.ok(call.includes("-A") && call.includes("ControlPath=none"), call.join(" "));
  const cloud = answering('{"v":1,"ok":true,"data":{}}');
  const refused = await callHost(cloud, { ...host, kind: "cloud" }, "pilot.open", { id: "T-1" });
  assert.equal(refused.ok === false && refused.error.code, "refused");
  assert.equal(cloud.calls.length, 0, "nothing is sent to a cloud host");
});

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-call-"));
  process.env.XDG_CONFIG_HOME = home;
  saveHost(host);
});
afterEach(() => {
  delete process.env.XDG_CONFIG_HOME;
  rmSync(home, { recursive: true, force: true });
});
test("forge call prints the answer line and maps the exit code", async () => {
  const ok = answering('{"v":1,"ok":true,"data":{"protocol":1,"commit":null,"verbs":[]}}');
  assert.equal(await cmdCall(ok, "hello", {}), 0);
  assert.deepEqual(JSON.parse(ok.out_lines[0]!), { v: 1, ok: true, data: { protocol: 1, commit: null, verbs: [] } });
  const file = join(home, "params.json");
  writeFileSync(file, '{"id":"T-1","file":"spec","revision":3}');
  const stale = answering('{"v":1,"ok":false,"error":{"code":"stale","message":"m","current":4}}');
  assert.equal(await cmdCall(stale, "ticket.approve", { paramsFile: file, by: "Ada" }), 1);
  assert.deepEqual(JSON.parse(stale.execOptions[0]!.input!), { v: 1, verb: "ticket.approve", params: { id: "T-1", file: "spec", revision: 3 }, by: "Ada" });
  const down = fakeContext({ rules: [{ match: RPC, code: 255 }] });
  assert.equal(await cmdCall(down, "tickets.list", { paramsFile: "-", stdin: async () => "{}" }), 2);
  assert.equal(JSON.parse(down.out_lines[0]!).error.code, "unreachable");
  await assert.rejects(cmdCall(ok, "ticket.burn", {}), /ticket\.read/);
});
test("forge call exits 2 for every unknown outcome of the design", async () => {
  for (const code of ["timeout", "connector", "control-unreachable", "internal", "pilot-send-unconfirmed", "pilot-start-unconfirmed", "pilot-open-unconfirmed"]) {
    const ctx = answering(`{"v":1,"ok":false,"error":{"code":"${code}","message":"m"}}`);
    assert.equal(await cmdCall(ctx, "tickets.list", {}), 2, code);
  }
  assert.equal(await cmdCall(answering('{"v":1,"ok":false,"error":{"code":"stale","message":"m"}}'), "tickets.list", {}), 1);
});

test("a host that does not know a verb is host-outdated, in words the human can act on", async () => {
  const ctx = answering('{"v":1,"ok":false,"error":{"code":"unknown-verb","message":"this forge does not know the verb briefs.list"}}');
  const a = await callHost(ctx, host, "briefs.list", {});
  assert.ok(!a.ok && a.error.code === "host-outdated" && a.error.message.includes("forge update"), JSON.stringify(a));
});

// A shape the client does not know says "update forge" only when the two versions differ (the branch is logic, not wording).
test("an answer of another shape asks for an update only when the host's commit differs from this checkout's", async () => {
  const bad = '{"v":1,"ok":true,"data":{"ok":true}}';
  const hello = (commit: string) => `{"v":1,"ok":true,"data":{"protocol":1,"commit":"${commit}","verbs":[]}}`;
  const asked = async (hostCommit: string) => {
    const ctx = fakeContext({ rules: [
      { match: "rev-parse", stdout: `${"a".repeat(40)}\n` },
      { match: RPC, input: '"verb":"hello"', stdout: `${hello(hostCommit)}\n` },
      { match: RPC, stdout: `${bad}\n` },
    ] });
    const r = await callHost(ctx, host, "ticket.cancel", { id: "T-1" });
    assert.equal(r.ok, false);
    return r.ok ? "" : r.error.message;
  };
  assert.match(await asked("b".repeat(40)), /update forge on both sides/);
  assert.doesNotMatch(await asked("a".repeat(40)), /update forge on both sides/);
});
