// `forge tickets --watch` and `forge team status --watch` (T-33): refused without a terminal, drawn over the
// shared connection, and stopped (never reopened) when that connection is closed.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdTickets } from "../src/commands/ticket/list.ts";
import { cmdTeamLaptop } from "../src/commands/team/index.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { RPC, rpcAnswers } from "../../tests/lib/fake-rpc.ts";

let tmp: string;
let saved: string | undefined;
const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};
beforeEach(() => {
  saved = process.env.FORGE_HOME;
  tmp = mkdtempSync(join(tmpdir(), "forge-watch-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  if (saved === undefined) delete process.env.FORGE_HOME; else process.env.FORGE_HOME = saved;
  rmSync(tmp, { recursive: true, force: true });
});

const counts = { ready: 0, inDev: 0, done: 0, cancelled: 0 };
const ticket = { id: "T-1", title: "Cart", status: "human-review", priority: 1, waiting: 0, held: false, lastQa: "ok", prs: [], subtasks: counts };
const stop = new AbortController();
// A rule that ends the watch after the reading it answers.
const once = (rule: ExecRule): ExecRule => ({ ...rule, respond: () => stop.abort() });
const shut = (ctx: ReturnType<typeof fakeContext>) => ctx.exec(["ssh", "-O", "exit", "forge-local"]);
const open = (ctx: ReturnType<typeof fakeContext>) => ctx.exec(["ssh", "-fN", "forge-local"]);

test("--watch is refused without a terminal, and nothing reaches the host", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("tickets.list", { tickets: [], problems: [] })] });
  await assert.rejects(cmdTickets(ctx, [], { host: "forge-local", watch: true, tty: false }), /needs a terminal/);
  await assert.rejects(cmdTeamLaptop(ctx, ["status"], { host: "forge-local", watch: true, tty: false }), /needs a terminal/);
  assert.equal(ctx.calls.length, 0);
});

test("forge tickets --watch draws the reading over the open connection", async () => {
  const ctx = fakeContext({ rules: [once(rpcAnswers("tickets.list", { tickets: [ticket], problems: [] }))] });
  await open(ctx);
  assert.equal(await cmdTickets(ctx, [], { host: "forge-local", watch: true, tty: true, stop: stop.signal }), 0);
  assert.match(ctx.out_lines.join("\n"), /T-1 .*waits for your review/);
});

test("forge tickets --watch stops, and does not reopen, when the shared connection is closed", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("tickets.list", { tickets: [ticket], problems: [] })] });
  await shut(ctx);
  assert.equal(await cmdTickets(ctx, [], { host: "forge-local", watch: true, tty: true }), 1);
  assert.match(ctx.err_lines.join("\n"), /connection .* is closed/);
  assert.ok(!ctx.calls.some((c) => c.join(" ").includes(RPC) || c.includes("-fN")));
});

test("forge team status --watch draws the host's reading, and stops when the connection is closed", async () => {
  const stopStatus = new AbortController();
  const ctx = fakeContext({ rules: [{ match: "'team' 'status'", stdout: "agent-executor-1  working\n", respond: () => stopStatus.abort() }] });
  await open(ctx);
  assert.equal(await cmdTeamLaptop(ctx, ["status"], { host: "forge-local", watch: true, tty: true, stop: stopStatus.signal }), 0);
  assert.match(ctx.out_lines.join("\n"), /agent-executor-1/);
  const closed = fakeContext();
  await shut(closed);
  assert.equal(await cmdTeamLaptop(closed, ["status"], { host: "forge-local", watch: true, tty: true }), 1);
  assert.ok(!closed.calls.some((c) => c.join(" ").includes("'status'")));
});

test("the watch's failure line keeps the firewall sentence that follows the first line (T-111)", async () => {
  const { oneLine } = await import("../src/services/host/watch.ts");
  const { banHint } = await import("../src/services/host/remote.ts");
  const stderr = "ssh: connect to host h port 22: Connection timed out";
  const message = `h does not answer: ssh h failed (exit code 255)${banHint({ name: "h", exposure: "public" }, stderr)}`;
  const line = oneLine(message);
  assert.ok(!line.includes("\n"));
  assert.ok(line.startsWith("h does not answer"));
  assert.ok(line.includes("firewall may be blocking"));
  assert.ok(line.includes("stop retrying"));
});
