// T-154 : la console lit la sous-tâche de résolution (`resolves`), lit encore un hôte d'avant qui ne donne pas le champ et un passage
// `recheck`, et refuse un `resolves` illisible. Rule 2 (a contract between two sides).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readTicketWhole, readTickets } from "../src/services/host/reading.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { RPC } from "../../tests/lib/fake-rpc.ts";

const HOST = { name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] } as LaptopHost;
let tmp: string;
let saved: string | undefined;
beforeEach(() => {
  saved = process.env.FORGE_HOME;
  tmp = mkdtempSync(join(tmpdir(), "forge-resolution-"));
  process.env.FORGE_HOME = tmp;
  saveHost(HOST);
});
afterEach(() => {
  if (saved === undefined) delete process.env.FORGE_HOME; else process.env.FORGE_HOME = saved;
  rmSync(tmp, { recursive: true, force: true });
});

const sub = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, repository: "web", position: 1, rank: 1, status: "done", kind: "implementation", fixes: null, reason: null, branch: null, pr: null, text: "a", ...extra });
const read = async (subtasks: unknown[]) => {
  const data = {
    ticket: { id: "T-3", title: "Cart", description: "d", status: "dev", priority: 2, repositories: [{ name: "web", base: "main" }] },
    held: false, lastQa: null, briefs: [], subtasks, requests: [], comments: [], mission: { spec: null, answers: null, split: null }, actions: [],
  };
  const ctx = fakeContext({ rules: [{ match: RPC, input: `"verb":"ticket.read"`, stdout: `${JSON.stringify({ v: 1, ok: true, data })}\n` }] });
  return (await readTicketWhole(ctx, HOST, "T-3")).reply.subtasks;
};

test("a resolution sub-task is read with `resolves`, and a reading without the field (an older host) is accepted", async () => {
  const subtasks = await read([sub("T-3.1"), sub("T-3.2", { resolves: "T-3.1" })]);
  assert.equal(subtasks[0]!.resolves, undefined);
  assert.equal(subtasks[1]!.resolves, "T-3.1");
});

test("a `recheck` working line is still read in the list of tickets, and a `resolves` that is not text is refused", async () => {
  const line = (kind: string) => ({ id: "T-3", title: "Cart", status: "dev", priority: 2, waiting: 0, held: false, lastQa: null, prs: [], subtasks: { ready: 0, inDev: 1, done: 0, cancelled: 0 },
    working: [{ subtask: "T-3.1", executor: "agent-executor-1", kind }] });
  const list = async (kind: string) => {
    const data = { tickets: [line(kind)], problems: [] };
    const ctx = fakeContext({ rules: [{ match: RPC, input: `"verb":"tickets.list"`, stdout: `${JSON.stringify({ v: 1, ok: true, data })}\n` }] });
    return readTickets(ctx, HOST, []);
  };
  assert.equal((await list("recheck")).reply.tickets[0]!.working![0]!.kind, "recheck");
  await assert.rejects(list("unknown-kind"));
  await assert.rejects(read([sub("T-3.1", { resolves: 4 })]));
});
