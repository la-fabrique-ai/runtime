// T-176 : le poste lit `repairsMerged` d'un correctif posé pour une sous-tâche fusionnée, lit encore un hôte d'avant qui ne donne
// pas le champ, et refuse un champ illisible. Règle 2 (un contrat entre deux côtés).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readTicketWhole } from "../src/services/host/reading.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { RPC } from "../../tests/lib/fake-rpc.ts";

const HOST = { name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] } as LaptopHost;
let tmp: string;
let saved: string | undefined;
beforeEach(() => {
  saved = process.env.FORGE_HOME;
  tmp = mkdtempSync(join(tmpdir(), "forge-merged-fix-"));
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

test("a fix placed for a merged sub-task is read with its origin and branch; a host from before, without the field, is accepted", async () => {
  const subtasks = await read([sub("T-3.1"), sub("T-3.2", { kind: "fix", fixes: "T-3.1", repairsMerged: { repairs: "T-3.0", branch: "agent/T-3.1" } })]);
  assert.equal(subtasks[0]!.repairsMerged, undefined);
  assert.deepEqual(subtasks[1]!.repairsMerged, { repairs: "T-3.0", branch: "agent/T-3.1" });
});

test("a `repairsMerged` that is not the expected shape is refused", async () => {
  await assert.rejects(read([sub("T-3.1", { repairsMerged: "T-3.0" })]));
  await assert.rejects(read([sub("T-3.1", { repairsMerged: { repairs: "T-3.0" } })]));
});
