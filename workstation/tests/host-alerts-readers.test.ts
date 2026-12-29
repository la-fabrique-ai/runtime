// T-225.2: `forge tickets` and the loop of `forge` show the host's alerts, read in `status` when the host announces
// `status.host-alerts`, else in the list; each line once, an unread line like the others, the control's problems kept.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdTickets } from "../src/commands/ticket/list.ts";
import { cmdGuide } from "../src/commands/guide/index.ts";
import { HOST_ALERTS_UNREAD, problemsReader } from "../src/services/host/host-alerts.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers } from "../../tests/lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
const host: LaptopHost = { name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] };
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-alerts-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});

const MEMORY = "memory: the host uses 92% of its memory";
const UNREAD = "host monitoring: not read for 7 minutes (is the host service running?); the alerts below are its last result";
const CONTROL = "control: T-2 cannot be read";
const hello = (capabilities: string[]): ExecRule => rpcAnswers("hello", { protocol: 1, commit: "a".repeat(40), verbs: [], capabilities });
const status = (lines: string[]): ExecRule => rpcAnswers("status", { members: [], problems: null, tickets: null, hostAlerts: { lines, computedAt: "2026-12-29T10:00:00Z" } });
const list = (problems: string[]): ExecRule => rpcAnswers("tickets.list", { tickets: [], problems });

test("forge tickets: the alerts are read in `status` when announced, once each, with the control's problems", async () => {
  const ctx = fakeContext({ rules: [list([CONTROL]), hello(["status.host-alerts"]), status([MEMORY, UNREAD])] });
  assert.equal(await cmdTickets(ctx, [], { host: "forge-local" }), 0);
  assert.deepEqual(ctx.out_lines.filter((l) => l.startsWith("problem:")), [`problem: ${CONTROL}`, `problem: ${MEMORY}`, `problem: ${UNREAD}`]);
  assert.equal(requests(ctx).filter((r) => r.verb === "status").length, 1);
});

test("forge tickets: without the capability the alerts are the list's, and `status` is not read", async () => {
  const ctx = fakeContext({ rules: [list([MEMORY]), hello([]), status(["not shown"])] });
  assert.equal(await cmdTickets(ctx, [], { host: "forge-local" }), 0);
  assert.deepEqual(ctx.out_lines.filter((l) => l.startsWith("problem:")), [`problem: ${MEMORY}`]);
  assert.equal(requests(ctx).filter((r) => r.verb === "status").length, 0);
});

test("forge tickets --json is the list's line, with no alert added", async () => {
  const ctx = fakeContext({ rules: [list([CONTROL]), hello(["status.host-alerts"]), status([MEMORY])] });
  assert.equal(await cmdTickets(ctx, [], { host: "forge-local", json: true }), 0);
  assert.equal(JSON.parse(ctx.out_lines[0]!).data.problems.length, 1);
  assert.equal(requests(ctx).filter((r) => r.verb === "status").length, 0);
});

test("the loop of forge shows the alerts at the home, read in `status` when announced and in the list otherwise", async () => {
  for (const [capabilities, expected] of [[["status.host-alerts"], [`! ${MEMORY}`, `! ${UNREAD}`]], [[], [`! ${MEMORY}`]]] as const) {
    const ctx = fakeContext({ rules: [list(capabilities.length ? [] : [MEMORY]), hello([...capabilities]), status([MEMORY, UNREAD])], answers: [7] });
    assert.equal(await cmdGuide(ctx, { host: "forge-local" }), 0);
    assert.deepEqual(ctx.out_lines.filter((l) => l.startsWith("! ")), expected);
  }
});

test("the reader reads `status` at most once in 30 seconds and shows each line once", async () => {
  const ctx = fakeContext({ rules: [hello(["status.host-alerts"]), status([MEMORY])] });
  let clock = 0;
  const read = problemsReader(ctx, host, () => clock);
  assert.deepEqual(await read([CONTROL]), [CONTROL, MEMORY]);
  clock = 29_999;
  await read([]);
  assert.equal(requests(ctx).filter((r) => r.verb === "status").length, 1);
  clock = 30_000;
  await read([]);
  assert.equal(requests(ctx).filter((r) => r.verb === "status").length, 2);
});

test("the reader says the alerts could not be read when `status` fails on a host that announces them", async () => {
  const ctx = fakeContext({ rules: [hello(["status.host-alerts"]), rpcAnswers("status", { members: [], problems: null, tickets: null, hostAlerts: "malformed" })] });
  assert.deepEqual(await problemsReader(ctx, host)([CONTROL]), [CONTROL, HOST_ALERTS_UNREAD]);
});
