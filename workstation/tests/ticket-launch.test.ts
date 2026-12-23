// forge ticket <id> launch (T-133): launching cannot be undone, so it asks first; a no, or no terminal, sends nothing
// (rule 4); a host without the capability `ticket.launch` is not asked.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers } from "../../tests/lib/fake-rpc.ts";
import { cmdTicketLaunch } from "../src/commands/ticket/launch.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "forge-ticket-launch-"));
  process.env.FORGE_HOME = tmp;
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_DATA_HOME;
  const h: LaptopHost = { name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] };
  saveHost(h);
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

const hello = (capabilities: string[]): ExecRule => ({
  match: "'forge-host' 'rpc'", input: '"verb":"hello"', stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: "a".repeat(40), verbs: [], capabilities } })}\n`,
});
const ctxOf = (answers: (boolean | null)[], capabilities = ["ticket.launch"]) =>
  fakeContext({ answers, rules: [hello(capabilities), rpcAnswers("ticket.launch", { ticket: "T-3", already: false, phase: "launched", pilot: null })] });
const sent = (ctx: ReturnType<typeof ctxOf>) => requests(ctx).map((r) => r.verb).filter((v) => v !== "hello");

test("launch asks before it sends: a no, or no terminal, sends nothing; a yes sends ticket.launch", async () => {
  for (const a of [false, null]) {
    const ctx = ctxOf([a]);
    assert.equal(await cmdTicketLaunch(ctx, "T-3"), 1);
    assert.deepEqual(sent(ctx), []);
  }
  const yes = ctxOf([true]);
  assert.equal(await cmdTicketLaunch(yes, "T-3"), 0);
  assert.deepEqual(sent(yes), ["ticket.launch"]);
});

test("a host without the capability is told to update, and nothing is sent", async () => {
  const ctx = ctxOf([true], []);
  await assert.rejects(() => cmdTicketLaunch(ctx, "T-3"), /forge update --host/);
  assert.deepEqual(sent(ctx), []);
});
