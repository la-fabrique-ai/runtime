// Les priorités en mots et le compte des revues (T-134), avec un faux hôte : la commande envoie toujours le nombre au protocole,
// la lecture porte `awaitingReview` quand l'hôte le dit et rien d'inventé quand il ne le dit pas. Aucun test des mots à l'écran.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdTickets } from "../src/commands/ticket/list.ts";
import { cmdTicketPriority } from "../src/commands/ticket/priority.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers } from "../../tests/lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-priority-words-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});

const sentFor = async (raw: string): Promise<unknown> => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.priority", { ok: true, ticket: "T-3", already: false, phase: "dev", wake: false, pilot: null })] });
  assert.equal(await cmdTicketPriority(ctx, "T-3", raw, { host: "forge-local" }), 0);
  return requests(ctx).find((r) => r.verb === "ticket.priority")?.params;
};

test("a word and a number send the same protocol number; neither a bad word nor a missing one reaches the host", async () => {
  for (const [raw, priority] of [["urgent", 1], ["high", 2], ["normal", 3], ["low", 4], ["none", 0], ["haute", 2], ["3", 3], ["0", 0]] as const) {
    assert.deepEqual(await sentFor(raw), { id: "T-3", priority }, raw);
  }
  const ctx = fakeContext({ rules: [] });
  for (const raw of ["5", "soon", undefined]) await assert.rejects(cmdTicketPriority(ctx, "T-3", raw, { host: "forge-local" }));
  assert.equal(requests(ctx).length, 0);
});

const counts = { ready: 0, inDev: 0, done: 0, cancelled: 0 };
const ticket = (id: string, status: string, awaits: string | null) => ({ id, title: id, status, priority: 2, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts, awaits });
const listOf = (extra: object): ExecRule => rpcAnswers("tickets.list", { tickets: [ticket("T-1", "human-review", "review"), ticket("T-2", "dev", null)], problems: [], ...extra });

test("forge tickets --json passes the count of reviews as the host says it; an older host's list is read as before", async () => {
  const withCount = fakeContext({ rules: [listOf({ awaitingReview: 1 })] });
  assert.equal(await cmdTickets(withCount, [], { host: "forge-local", json: true }), 0);
  assert.equal(JSON.parse(withCount.out_lines.join("\n")).data.awaitingReview, 1);
  const older = fakeContext({ rules: [listOf({})] });
  assert.equal(await cmdTickets(older, [], { host: "forge-local" }), 0);
  const refused = fakeContext({ rules: [listOf({ awaitingReview: -1 })] });
  await assert.rejects(cmdTickets(refused, [], { host: "forge-local" }), /does not know|shape|list of tickets/);
});
