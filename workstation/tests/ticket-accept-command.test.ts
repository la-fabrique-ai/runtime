// `forge ticket <id> accept` (T-155), avec un faux hôte : la capacité d'abord, la lecture, la question (un non ne change rien),
// puis l'acceptation avec le verdict lu. Règle 4 (geste irréversible : il demande, un non ne fait rien). Aucun test de mots.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdTicketAccept } from "../src/commands/ticket/accept.ts";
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
  tmp = mkdtempSync(join(tmpdir(), "forge-accept-cmd-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});

const hello = (capabilities: string[]): ExecRule => ({ match: "'forge-host' 'rpc'", stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: "a".repeat(40), verbs: [], capabilities } })}\n` });
const read: ExecRule = {
  match: "'accept-ticket' 'T-5'",
  stdout: `${JSON.stringify({ ok: true, confirmed: false, already: false, event: 7, defects: [{ subtask: "T-5.1", reason: "unmet", security: true, text: "a hole" }, { subtask: "T-5.2", reason: null, security: false, text: "a bug" }] })}\n`,
};
const sent = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" ")).filter((c) => c.includes("'accept-ticket'"));

test("a host without the capability says so and nothing is sent to it", async () => {
  const ctx = fakeContext({ rules: [hello(["ticket.pause"]), read] });
  await assert.rejects(() => cmdTicketAccept(ctx, "T-5", { host: "forge-local" }), /does not have/);
  assert.deepEqual(sent(ctx), []);
});

test("a no changes nothing: only the read was sent", async () => {
  const ctx = fakeContext({ rules: [hello(["ticket.accept"]), read], answers: [2] });
  assert.equal(await cmdTicketAccept(ctx, "T-5", { host: "forge-local" }), 1);
  assert.equal(sent(ctx).length, 1);
  assert.ok(!sent(ctx)[0]!.includes("confirm"));
});

test("a yes sends the verdict that was read with confirm", async () => {
  const ctx = fakeContext({ rules: [hello(["ticket.accept"]), read], answers: [1] });
  assert.equal(await cmdTicketAccept(ctx, "T-5", { host: "forge-local" }), 0);
  assert.equal(sent(ctx).length, 2);
  assert.ok(sent(ctx)[1]!.includes("'7' 'confirm'"));
});
