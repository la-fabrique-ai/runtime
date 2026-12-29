// `forge ticket <id> merged` (T-72), avec un faux hôte : la capacité d'abord, la lecture sans écriture, un non qui
// ne change rien (règle 4), un refus qui nomme la branche, un oui qui confirme. Aucun test de mots.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdTicketMerged } from "../src/commands/ticket/merged.ts";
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
  tmp = mkdtempSync(join(tmpdir(), "forge-merged-cmd-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});

const hello = (capabilities: string[]): ExecRule => ({ match: "'forge-host' 'rpc'", stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: "a".repeat(40), verbs: [], capabilities } })}\n` });
const READ = { ok: true, already: false, confirmed: false, merged: ["T-5.1", "T-5.2"], undoes: ["agent-executor-1 is released (the QA)", "T-5 goes qa -> done, with no QA"] };
const reading: ExecRule = { match: "'merge-ticket' 'T-5'", stdout: `${JSON.stringify(READ)}\n` };
// Les appels à l'hôte, `confirm` ou non.
const sent = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" ")).filter((c) => c.includes("'merge-ticket'")).map((c) => c.includes("'confirm'"));

test("a host without the capability says so and nothing is sent to it", async () => {
  const ctx = fakeContext({ rules: [hello(["studio.write"]), reading], answers: [1] });
  await assert.rejects(() => cmdTicketMerged(ctx, "T-5", { host: "forge-local" }), /does not have/);
  assert.deepEqual(sent(ctx), []);
});

test("a no changes nothing: the host was only read, confirm never sent", async () => {
  const ctx = fakeContext({ rules: [hello(["ticket.merged"]), reading], answers: [2] });
  assert.notEqual(await cmdTicketMerged(ctx, "T-5", { host: "forge-local" }), 0);
  assert.deepEqual(sent(ctx), [false]);
});

test("a yes confirms, after the reading", async () => {
  const ctx = fakeContext({ rules: [hello(["ticket.merged"]), reading], answers: [1] });
  assert.equal(await cmdTicketMerged(ctx, "T-5", { host: "forge-local" }), 0);
  assert.deepEqual(sent(ctx), [false, true]);
});

test("a branch that is not in the base: the host's refusal is the error, nothing confirmed, nothing asked", async () => {
  const refused: ExecRule = { match: "'merge-ticket' 'T-5'", code: 1, stderr: "merge-ticket: agent/T-5.2 is not in origin/main: T-5 is not merged, nothing was changed\n" };
  const ctx = fakeContext({ rules: [hello(["ticket.merged"]), refused], answers: [1] });
  await assert.rejects(() => cmdTicketMerged(ctx, "T-5", { host: "forge-local" }), /agent\/T-5\.2/);
  assert.deepEqual(sent(ctx), [false]);
});

// T-220 : « pas prouvé » se montre avec sa raison et ne ferme que sur la parole de l'humain ; un non ne change rien.
const UNPROVEN = { ...READ, unproven: [{ subtask: "T-5.2", branch: "agent/T-5.2", base: "origin/main", reason: "conflict", detail: "the trial merge conflicts" }] };
const unprovenReading: ExecRule = { match: "'merge-ticket' 'T-5'", stdout: `${JSON.stringify(UNPROVEN)}\n` };

test("a branch the host could not prove is shown with its reason; a yes closes it on the human's word, a no changes nothing", async () => {
  const yes = fakeContext({ rules: [hello(["ticket.merged"]), unprovenReading], answers: [1] });
  assert.equal(await cmdTicketMerged(yes, "T-5", { host: "forge-local" }), 0);
  assert.deepEqual(sent(yes), [false, true]);
  assert.match(yes.out_lines.join("\n"), /agent\/T-5\.2 in origin\/main \(conflict\): the trial merge conflicts/);
  const nope = fakeContext({ rules: [hello(["ticket.merged"]), unprovenReading], answers: [2] });
  assert.notEqual(await cmdTicketMerged(nope, "T-5", { host: "forge-local" }), 0);
  assert.deepEqual(sent(nope), [false]);
});
