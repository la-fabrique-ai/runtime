// `forge ticket <id> pause|resume` (T-145), avec un faux hôte : la capacité d'abord (rien n'est envoyé sans elle), puis la
// commande de l'hôte, le refus relayé. Aucun test de mots.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdTicketPause } from "../src/commands/ticket/pause.ts";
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
  tmp = mkdtempSync(join(tmpdir(), "forge-pause-cmd-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});

const hello = (capabilities: string[]): ExecRule => ({ match: "'forge-host' 'rpc'", stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: "a".repeat(40), verbs: [], capabilities } })}\n` });
const answer = (verb: string, reply: object): ExecRule => ({ match: `'${verb}' 'T-5'`, stdout: `${JSON.stringify(reply)}\n` });
const sent = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" ")).filter((c) => /'(pause|resume)-ticket'/.test(c));

test("a host without the capability says so and nothing is sent to it", async () => {
  const ctx = fakeContext({ rules: [hello(["ticket.pass"]), answer("pause-ticket", { ok: true, already: false, stopped: [] })] });
  await assert.rejects(() => cmdTicketPause(ctx, "T-5", true, { host: "forge-local" }), /does not have/);
  assert.deepEqual(sent(ctx), []);
});

test("pause and resume each send their own command to the host, once, and a refusal is relayed", async () => {
  const ctx = fakeContext({ rules: [hello(["ticket.pause"]), answer("pause-ticket", { ok: true, already: false, stopped: [{ executor: "e", subtask: "T-5.1", mission: "dev" }] }), answer("resume-ticket", { ok: true, already: false, stopped: [] })] });
  assert.equal(await cmdTicketPause(ctx, "T-5", true, { host: "forge-local" }), 0);
  assert.equal(await cmdTicketPause(ctx, "T-5", false, { host: "forge-local" }), 0);
  assert.deepEqual(sent(ctx).map((c) => (c.includes("'pause-ticket'") ? "pause" : "resume")), ["pause", "resume"]);
  const refused = fakeContext({ rules: [hello(["ticket.pause"]), { match: "'pause-ticket' 'T-5'", code: 1, stderr: "T-5 is done: it is not paused\n" }] });
  await assert.rejects(() => cmdTicketPause(refused, "T-5", true, { host: "forge-local" }), /not paused/);
  await assert.rejects(() => cmdTicketPause(ctx, "nope", true, { host: "forge-local" }), /forge ticket <id> pause/);
});
