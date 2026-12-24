// T-161.1 : un ticket qui attend le Pilote se lit « waits for the Pilot, rank n » dans `forge tickets` et `forge ticket` ; un hôte
// d'avant, qui ne dit ni `queued` ni `rank`, se lit comme avant ; un rang qui n'en est pas un est refusé comme toute lecture abîmée.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdTickets } from "../src/commands/ticket/list.ts";
import { cmdTicket } from "../src/commands/ticket/show.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { RPC } from "../../tests/lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-queue-cmd-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});

const counts = { ready: 0, inDev: 0, done: 0, cancelled: 0 };
const since = "2026-12-23T22:39:00.000Z";
const line = (id: string, pilot: object | null) => ({
  id, title: `Ticket ${id}`, status: "spec", priority: 2, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts, preparing: "splitting", pilot,
});
const says = (tickets: object[]): ExecRule => ({ match: RPC, input: `"verb":"tickets.list"`, stdout: `${JSON.stringify({ v: 1, ok: true, data: { tickets, problems: [] } })}\n` });

test("forge tickets says where a ticket stands in the Pilot's queue; a host that does not say it is read as before", async () => {
  const ctx = fakeContext({ rules: [says([
    line("T-1", { state: "waiting", on: "split", since, queued: true, rank: 1 }),
    line("T-2", { state: "waiting", on: "split", since, queued: true, rank: 2 }),
    line("T-3", { state: "waiting", on: null, since }),
    line("T-4", null),
  ])] });
  assert.equal(await cmdTickets(ctx, [], { host: "forge-local" }), 0);
  const out = ctx.out_lines;
  assert.match(out.find((l) => l.startsWith("T-1 "))!, /\(waits for the Pilot, rank 1\)/);
  assert.match(out.find((l) => l.startsWith("T-2 "))!, /\(waits for the Pilot, rank 2\)/);
  assert.doesNotMatch(out.find((l) => l.startsWith("T-3 "))!, /Pilot/);
  assert.doesNotMatch(out.find((l) => l.startsWith("T-4 "))!, /Pilot/);
});

test("a rank that is not a place (0, a word) or a queued flag that is not true is a damaged reading", async () => {
  for (const bad of [{ queued: true, rank: 0 }, { queued: true, rank: "1" }, { queued: false }]) {
    const ctx = fakeContext({ rules: [says([line("T-1", { state: "waiting", on: "split", since, ...bad })])] });
    await assert.rejects(cmdTickets(ctx, [], { host: "forge-local" }), /list of tickets/);
  }
});

const whole = (pilot: object) => ({
  ticket: { id: "T-3", title: "Cart", description: "The cart.", status: "spec", priority: 2, repositories: [{ name: "web", base: "main" }] },
  held: false, lastQa: null, briefs: [], subtasks: [], requests: [], comments: [], mission: { spec: null, answers: null, split: null }, actions: [],
  preparation: { phase: "splitting", since, openedBy: null, interviewEnded: true, pilot, questions: [], spec: { revisions: [], text: null }, split: { revisions: [], items: null } },
});
const reads = (data: object): ExecRule => ({ match: RPC, input: `"verb":"ticket.read"`, stdout: `${JSON.stringify({ v: 1, ok: true, data })}\n` });

test("forge ticket says the place of its preparation in the Pilot's queue; without it, the older words", async () => {
  const queued = fakeContext({ rules: [reads(whole({ state: "waiting", on: "split", since, queued: true, rank: 3 }))] });
  assert.equal(await cmdTicket(queued, "T-3", { host: "forge-local" }), 0);
  assert.match(queued.out_lines.join("\n"), /Preparation: splitting \(waits for the Pilot, rank 3\)/);
  const plain = fakeContext({ rules: [reads(whole({ state: "waiting", on: null, since }))] });
  assert.equal(await cmdTicket(plain, "T-3", { host: "forge-local" }), 0);
  assert.match(plain.out_lines.join("\n"), /Preparation: splitting \(waits for you\)/);
});
