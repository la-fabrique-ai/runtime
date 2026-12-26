// `forge ticket <id> pause|resume` (T-151) : sur un hôte qui annonce la capacité `ticket.pause` et rend les verbes dans hello,
// la commande passe par le protocole ; sinon elle garde la commande de l'hôte ; sans la capacité, rien n'est envoyé.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers, rpcRefuses } from "../../tests/lib/fake-rpc.ts";
import { cmdTicketPause } from "../src/commands/ticket/pause.ts";
import { hostHasVerb, readCapabilities } from "../src/services/host/capability.ts";
import { saveHost, selectHost, type LaptopHost } from "../src/services/host/state.ts";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "forge-pause-protocol-"));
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

const hello = (verbs: string[], capabilities: string[] = ["ticket.pause"]) => rpcAnswers("hello", { protocol: 1, commit: "a".repeat(40), verbs, capabilities });
const done = { ticket: "T-5", already: false, phase: null, pilot: null, stopped: [{ executor: "e", subtask: "T-5.1", mission: "dev" }] };
const hostCommands = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" ")).filter((c) => /'(pause|resume)-ticket'/.test(c));

test("hello's verbs are read by the client; an old host has none", async () => {
  const ctx = fakeContext({ rules: [hello(["hello", "ticket.pause"])] });
  const h = await readCapabilities(ctx, await selectHost(ctx, "forge-local"));
  assert.equal(hostHasVerb(h, "ticket.pause"), true);
  assert.equal(hostHasVerb(h, "ticket.resume"), false);
  assert.equal(hostHasVerb({ }, "ticket.pause"), false);
});

test("a host that has the verbs: the command sends them, and never the host's command", async () => {
  const ctx = fakeContext({ rules: [hello(["ticket.pause", "ticket.resume"]), rpcAnswers("ticket.pause", done), rpcAnswers("ticket.resume", { ...done, stopped: [] })] });
  assert.equal(await cmdTicketPause(ctx, "T-5", true, { host: "forge-local" }), 0);
  assert.equal(await cmdTicketPause(ctx, "T-5", false, { host: "forge-local" }), 0);
  assert.deepEqual(requests(ctx).map((r) => r.verb).filter((v) => v !== "hello"), ["ticket.pause", "ticket.resume"]);
  assert.deepEqual(requests(ctx).filter((r) => r.verb !== "hello").map((r) => r.params), [{ id: "T-5" }, { id: "T-5" }]);
  assert.deepEqual(hostCommands(ctx), []);
});

test("a host without the verbs keeps the old path; without the capability nothing is sent", async () => {
  const old = fakeContext({ rules: [hello(["hello"]), { match: "'pause-ticket' 'T-5'", stdout: `${JSON.stringify({ ok: true, already: false, stopped: [] })}\n` }] });
  assert.equal(await cmdTicketPause(old, "T-5", true, { host: "forge-local" }), 0);
  assert.equal(hostCommands(old).length, 1);
  assert.deepEqual(requests(old).map((r) => r.verb), ["hello"]);
  const none = fakeContext({ rules: [hello(["ticket.pause", "ticket.resume"], [])] });
  await assert.rejects(() => cmdTicketPause(none, "T-5", true, { host: "forge-local" }), /does not have/);
  assert.deepEqual(requests(none).map((r) => r.verb), ["hello"]);
});

test("the host's refusal through the verb is relayed", async () => {
  const ctx = fakeContext({ rules: [hello(["ticket.pause", "ticket.resume"]), rpcRefuses("ticket.pause", "phase", "T-5 is done: it is not paused")] });
  await assert.rejects(() => cmdTicketPause(ctx, "T-5", true, { host: "forge-local" }), /not paused/);
});
