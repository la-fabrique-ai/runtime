// The client's side of a session (services/host/rpc-session.ts): which calls may use it, and what happens when it
// is not there. A boundary (rule 1): a gesture and a verb that needs the SSH agent never go over a session; a host
// that does not know it, or a session that dies, never costs a read.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext, type FakeContext } from "../../tests/lib/fake-context.ts";
import type { Stream, StreamHandlers } from "../../shared/src/system/context.ts";
import { callHost } from "../src/services/host/rpc-client.ts";
import { resetSessions, SESSION_CLIENT, sessionOpen } from "../src/services/host/rpc-session.ts";
import type { LaptopHost } from "../src/services/host/state.ts";

const host: LaptopHost = { name: "forge-test", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] };
const RPC = "'forge-host' 'rpc'";
const HELLO = '{"v":1,"ok":true,"data":{"protocol":1,"commit":null,"verbs":[]}}';

type Opened = { argv: string[]; sent: string[]; on: StreamHandlers; closed: boolean };
// A context whose `stream` is scripted: `serve` answers each line sent (or not).
function withStreams(serve: (line: string, o: Opened) => void, rules: Parameters<typeof fakeContext>[0] = {}): FakeContext & { opened: Opened[] } {
  const ctx = fakeContext(rules) as FakeContext & { opened: Opened[] };
  ctx.opened = [];
  ctx.stream = (argv, on): Stream => {
    const o: Opened = { argv, sent: [], on, closed: false };
    ctx.opened.push(o);
    return { send: (line) => { o.sent.push(line); queueMicrotask(() => serve(line, o)); }, close: () => { o.closed = true; } };
  };
  return ctx;
}
const answerHello = (line: string, o: Opened) => o.on.onLine(JSON.stringify({ ...JSON.parse(HELLO), id: JSON.parse(line).id }));

afterEach(() => resetSessions());

test("reads started together share one session, each with its own id", async () => {
  const ctx = withStreams(answerHello);
  const [a, b] = await Promise.all([callHost(ctx, host, "hello", {}), callHost(ctx, host, "hello", {})]);
  assert.equal(a.ok && b.ok, true);
  assert.equal(ctx.opened.length, 1);
  assert.ok(ctx.opened[0]!.argv.includes("ForwardAgent=no"));
  assert.ok(ctx.opened[0]!.argv.join(" ").endsWith("'forge-host' 'rpc' '--session'"));
  assert.equal(new Set(ctx.opened[0]!.sent.map((l) => JSON.parse(l).id)).size, 2);
  assert.equal(ctx.calls.length, 0);
});
test("a gesture never goes over a session", async () => {
  const ctx = withStreams(answerHello, { rules: [{ match: RPC, stdout: '{"v":1,"ok":true,"data":{}}\n' }] });
  await callHost(ctx, host, "ticket.cancel", { id: "T-1" });
  assert.equal(ctx.opened.length, 0);
  assert.ok(ctx.calls.some((c) => c.join(" ").includes(RPC)));
});
test("a verb that needs the SSH agent never goes over a session", async () => {
  const ctx = withStreams(answerHello, { rules: [{ match: RPC, stdout: '{"v":1,"ok":false,"error":{"code":"refused","message":"m"}}\n' }] });
  await callHost(ctx, host, "pilot.open", { id: "T-1" });
  assert.equal(ctx.opened.length, 0);
});
test("a host that does not know the session: the read is answered on a request of its own, and no new session is tried soon", async () => {
  const ctx = withStreams((_l, o) => o.on.onExit(1), { rules: [{ match: RPC, stdout: `${HELLO}\n` }] });
  const first = await callHost(ctx, host, "hello", {});
  assert.equal(first.ok, true);
  assert.equal(ctx.calls.length, 1);
  await callHost(ctx, host, "hello", {});
  assert.equal(ctx.opened.length, 1);
  assert.equal(ctx.calls.length, 2);
});
test("a session that dies with a read waiting: the read goes again, alone", async () => {
  let n = 0;
  const ctx = withStreams((l, o) => { if (n++ === 0) answerHello(l, o); else o.on.onExit(255); }, { rules: [{ match: RPC, stdout: `${HELLO}\n` }] });
  assert.equal((await callHost(ctx, host, "hello", {})).ok, true);
  assert.equal((await callHost(ctx, host, "hello", {})).ok, true);
  assert.equal(ctx.calls.length, 1);
});
test("a session is renewed before the host closes it", async () => {
  const ctx = withStreams(answerHello);
  for (let i = 0; i < SESSION_CLIENT.requests + 1; i++) await callHost(ctx, host, "hello", {});
  assert.equal(ctx.opened.length, 2);
  assert.equal(ctx.opened[0]!.sent.length, SESSION_CLIENT.requests);
});
test("a session opened before forge update --host answers as the old forge: it is closed, the read goes again on the new program, and no error shows", async () => {
  const OLD = '{"v":1,"ok":false,"error":{"code":"unknown-verb","message":"m"}}';
  const ctx = withStreams((line, o) => o.on.onLine(JSON.stringify({ ...JSON.parse(OLD), id: JSON.parse(line).id })), { rules: [{ match: RPC, stdout: `${HELLO}\n` }] });
  const a = await callHost(ctx, host, "hello", {});
  assert.equal(a.ok, true);
  assert.equal(ctx.opened[0]!.closed, true);
  assert.equal(ctx.calls.length, 1);
  // Still old on a request of its own: that one is the host's word.
  const ctx2 = withStreams((line, o) => o.on.onLine(JSON.stringify({ ...JSON.parse(OLD), id: JSON.parse(line).id })), { rules: [{ match: RPC, stdout: `${OLD}\n` }] });
  const b = await callHost(ctx2, host, "hello", {});
  assert.equal(!b.ok && b.error.code, "host-outdated");
});

test("sessionOpen: true once a read opened the session, false after it is closed (the engine spaces reads only when none is open)", async () => {
  const ctx = withStreams(answerHello);
  assert.equal(sessionOpen(host.name), false);
  await callHost(ctx, host, "hello", {});
  assert.equal(sessionOpen(host.name), true);
  resetSessions();
  assert.equal(sessionOpen(host.name), false);
});
