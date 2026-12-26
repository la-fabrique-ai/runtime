// `forge ticket <id> relaunch` (T-155), avec un faux hôte : la capacité d'abord (rien n'est envoyé sans elle), puis la commande de
// l'hôte avec la consigne sur stdin, le refus relayé. Aucun test de mots.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdTicketRelaunch } from "../src/commands/ticket/relaunch.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-relaunch-cmd-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});

const hello = (capabilities: string[]): ExecRule => ({ match: "'forge-host' 'rpc'", stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: "a".repeat(40), verbs: [], capabilities } })}\n` });
const relaunch: ExecRule = { match: "'relaunch-ticket' 'T-5'", stdout: `${JSON.stringify({ ok: true, already: false, fixes: ["T-5.3"] })}\n` };
const sent = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" ")).filter((c) => c.includes("'relaunch-ticket'"));
const say = (text: string) => async () => text;

test("a host without the capability says so and nothing is sent to it", async () => {
  const ctx = fakeContext({ rules: [hello(["ticket.pause"]), relaunch] });
  await assert.rejects(() => cmdTicketRelaunch(ctx, "T-5", { host: "forge-local", stdin: say("Try the cache.") }), /does not have/);
  assert.deepEqual(sent(ctx), []);
});

test("the instruction goes to the host on stdin, never in the command line; an empty one is not sent; a refusal is relayed", async () => {
  const ctx = fakeContext({ rules: [hello(["ticket.relaunch"]), relaunch] });
  assert.equal(await cmdTicketRelaunch(ctx, "T-5", { host: "forge-local", stdin: say("Try the cache.\n") }), 0);
  assert.equal(sent(ctx).length, 1);
  assert.equal(sent(ctx)[0]!.includes("Try the cache"), false);
  const none = fakeContext({ rules: [hello(["ticket.relaunch"]), relaunch] });
  await assert.rejects(() => cmdTicketRelaunch(none, "T-5", { host: "forge-local", stdin: say("  \n") }), /say what you want/);
  assert.deepEqual(sent(none), []);
  const refused = fakeContext({ rules: [hello(["ticket.relaunch"]), { match: "'relaunch-ticket' 'T-5'", code: 1, stderr: "T-5 is not held after three refusals of the QA\n" }] });
  await assert.rejects(() => cmdTicketRelaunch(refused, "T-5", { host: "forge-local", stdin: say("x") }), /not held/);
  await assert.rejects(() => cmdTicketRelaunch(ctx, "nope", { host: "forge-local", stdin: say("x") }), /forge ticket <id> relaunch/);
});
