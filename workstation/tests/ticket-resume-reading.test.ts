// Le lien d'un ticket repris (T-146, sous-tâche 5) dans la lecture du poste, règle 2 : un hôte d'avant ne le donne pas et la liste se lit
// comme avant ; un hôte qui le donne est lu, et un brief changé (`changing.file` `brief`) est accepté. Aucun test de mots.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readTickets } from "../src/services/host/reading.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { RPC } from "../../tests/lib/fake-rpc.ts";

let tmp: string;
beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), "forge-resume-reading-")); process.env.FORGE_HOME = tmp; saveHost(host); });
afterEach(() => { delete process.env.FORGE_HOME; rmSync(tmp, { recursive: true, force: true }); });
const host: LaptopHost = { name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] };
const counts = { ready: 0, inDev: 0, done: 0, cancelled: 0 };
const base = { title: "t", priority: 1, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts };
const read = (tickets: object[]) => readTickets(
  fakeContext({ rules: [{ match: RPC, input: '"verb":"tickets.list"', stdout: `${JSON.stringify({ v: 1, ok: true, data: { tickets, problems: [] } })}\n` }] }), host, []);

test("a list without the link reads as before; with it, both sides of the link are read", async () => {
  assert.equal((await read([{ id: "T-1", status: "dev", ...base }])).reply.tickets.length, 1);
  const r = await read([
    { id: "T-1", status: "cancelled", ...base, resumedBy: ["T-2"] },
    { id: "T-2", status: "spec", ...base, resumes: { ticket: "T-1", branch: "agent/T-1.2" } },
    { id: "T-3", status: "spec", ...base, resumes: { ticket: "T-1", branch: null } },
  ]);
  assert.deepEqual(r.reply.tickets.map((t) => t.resumes ?? null), [null, { ticket: "T-1", branch: "agent/T-1.2" }, { ticket: "T-1", branch: null }]);
  await assert.rejects(read([{ id: "T-2", status: "spec", ...base, resumes: { branch: "x" } }]));
});

test("a ticket held by a changed brief is read", async () => {
  const r = await read([{ id: "T-1", status: "dev", ...base, changing: { by: "a", at: "2026-12-23T10:00:00.000Z", file: "brief", revision: 1 } }]);
  assert.equal(r.reply.tickets[0]!.changing?.file, "brief");
});
