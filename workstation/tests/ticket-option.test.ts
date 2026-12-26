// forge ticket <id> option, and the options of forge briefs push (T-133): a host without the capability is not sent
// anything (an option is never lost in silence); the options go as a parameter of the push, never a line of a brief.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers } from "../../tests/lib/fake-rpc.ts";
import { cmdTicketOption } from "../src/commands/ticket/option.ts";
import { cmdBriefs } from "../src/commands/briefs/index.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "forge-ticket-option-"));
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

test("an option is sent as the verb ticket.option, the ticket, the option and a boolean; a name or a state that is not one is refused before anything is sent", async () => {
  const ctx = fakeContext({ rules: [hello(["ticket.options"]), rpcAnswers("ticket.option", { ticket: "T-3", already: false, phase: "interview", pilot: null })] });
  assert.equal(await cmdTicketOption(ctx, "T-3", "approve-plan", "on"), 0);
  const sent = requests(ctx).filter((r) => r.verb !== "hello");
  assert.deepEqual(sent.map((r) => [r.verb, r.params]), [["ticket.option", { id: "T-3", option: "approve-plan", on: true }]]);
  for (const [id, name, state] of [["T-3", "approve-all", "on"], ["T-3", "launch", "maybe"], ["nope", "launch", "on"]] as const) {
    await assert.rejects(() => cmdTicketOption(ctx, id, name, state), /forge ticket <id> option/);
  }
  assert.equal(requests(ctx).filter((r) => r.verb !== "hello").length, 1);
});

test("a host without the capability is told to update, and nothing is sent", async () => {
  const ctx = fakeContext({ rules: [hello([])] });
  await assert.rejects(() => cmdTicketOption(ctx, "T-3", "launch", "on"), /forge update --host/);
  assert.deepEqual(requests(ctx).filter((r) => r.verb !== "hello"), []);
});

const folder = (): string => {
  const dir = join(tmp, "Specs");
  mkdirSync(dir);
  writeFileSync(join(dir, "a.md"), "launch: true\n");
  return dir;
};

test("briefs push --launch sends the options as an argument of the push, and the file as it is", async () => {
  const ctx = fakeContext({ rules: [hello(["briefs.options"]), { match: "'briefs-push' 'specs'", stdout: `${JSON.stringify({ added: ["a.md"], changed: [], removed: [], entries: { "a.md": { version: 1, outcome: "pushed" } } })}\n` }] });
  assert.equal(await cmdBriefs(ctx, ["push", folder()], { host: "forge-local", approveSpec: true, launch: true }), 0);
  const ssh = ctx.calls.find((c) => c.join(" ").includes("'briefs-push'"))!.join(" ");
  assert.match(ssh, /options=\{"by":"human","options":\["approve-spec","launch"\]\}/);
});

test("briefs push without an option sends none, and with one to a host that cannot keep it, sends nothing", async () => {
  const plain = fakeContext({ rules: [{ match: "'briefs-push' 'specs'", stdout: `${JSON.stringify({ added: ["a.md"], changed: [], removed: [], entries: { "a.md": { version: 1, outcome: "pushed" } } })}\n` }] });
  assert.equal(await cmdBriefs(plain, ["push", folder()], { host: "forge-local" }), 0);
  assert.ok(!plain.calls.map((c) => c.join(" ")).join("\n").includes("options="));
  writeFileSync(join(tmp, "Specs", "b.md"), "b");
  const old = fakeContext({ rules: [hello([])] });
  await assert.rejects(() => cmdBriefs(old, ["push", join(tmp, "Specs")], { host: "forge-local", approvePlan: true }), /forge update --host/);
  assert.ok(!old.calls.some((c) => c.join(" ").includes("'briefs-push'")));
});
