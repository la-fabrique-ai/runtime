// `forge ticket <id> pass on|off` (T-134), avec un faux hôte : la capacité d'abord, la lecture sans écriture, un non qui
// ne change rien (règle 4), un oui qui confirme. Aucun test de mots.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdTicketPass } from "../src/commands/ticket/pass.ts";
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
  tmp = mkdtempSync(join(tmpdir(), "forge-pass-cmd-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});

const hello = (capabilities: string[]): ExecRule => ({ match: "'forge-host' 'rpc'", stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: "a".repeat(40), verbs: [], capabilities } })}\n` });
const READ = { ok: true, already: false, confirmed: false, pass: true, effect: "interrupts", interrupts: { ticket: "T-4", subtask: "T-4.1", mission: "dev" } };
const reading: ExecRule = { match: "'pass-ticket' 'T-5'", stdout: `${JSON.stringify(READ)}\n` };
// Les appels à l'hôte : le réglage et `confirm` ou non.
const sent = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" ")).filter((c) => c.includes("'pass-ticket'")).map((c) => [c.includes("'on'") ? "on" : "off", c.includes("'confirm'")]);

test("a host without the capability says so and nothing is sent to it", async () => {
  const ctx = fakeContext({ rules: [hello(["studio.write"]), reading], answers: [1] });
  await assert.rejects(() => cmdTicketPass(ctx, "T-5", "on", { host: "forge-local" }), /does not have/);
  assert.deepEqual(sent(ctx), []);
});

test("a no changes nothing: the host was only read, confirm never sent", async () => {
  const ctx = fakeContext({ rules: [hello(["ticket.pass"]), reading], answers: [2] });
  assert.notEqual(await cmdTicketPass(ctx, "T-5", "on", { host: "forge-local" }), 0);
  assert.deepEqual(sent(ctx), [["on", false]]);
});

test("a yes confirms, after the reading; an unknown setting is refused before any call", async () => {
  const ctx = fakeContext({ rules: [hello(["ticket.pass"]), reading], answers: [1] });
  assert.equal(await cmdTicketPass(ctx, "T-5", "on", { host: "forge-local" }), 0);
  assert.deepEqual(sent(ctx), [["on", false], ["on", true]]);
  await assert.rejects(() => cmdTicketPass(ctx, "T-5", "maybe", { host: "forge-local" }), /pass/);
});
