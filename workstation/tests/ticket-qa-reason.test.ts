// T-143 : `forge ticket --json` rend la raison de chaque défaut d'un passage de QA ; absente d'un hôte d'avant, elle ne refuse rien.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdTicket } from "../src/commands/ticket/show.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { RPC } from "../../tests/lib/fake-rpc.ts";

let tmp: string;
let saved: string | undefined;
beforeEach(() => {
  saved = process.env.FORGE_HOME;
  tmp = mkdtempSync(join(tmpdir(), "forge-ticket-reason-"));
  process.env.FORGE_HOME = tmp;
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] } as LaptopHost);
});
afterEach(() => {
  if (saved === undefined) delete process.env.FORGE_HOME; else process.env.FORGE_HOME = saved;
  rmSync(tmp, { recursive: true, force: true });
});

const whole = (defects: unknown[]) => ({
  ticket: { id: "T-3", title: "Cart", description: "The cart.", status: "dev", priority: 2, repositories: [{ name: "web", base: "main" }] },
  held: false, lastQa: "ko", briefs: [], subtasks: [], requests: [], comments: [], mission: { spec: null, answers: null, split: null }, actions: [],
  qa: [{ verdict: "ko", event: 7, outcome: "fixes", at: "2026-12-02T10:00:00Z", subtask: "T-3.1", ran: [], defects, fixes: [] }],
});
const read = (defects: unknown[]) => fakeContext({ rules: [
  { match: RPC, input: `"verb":"ticket.read"`, stdout: `${JSON.stringify({ v: 1, ok: true, data: whole(defects) })}\n` },
] });

test("forge ticket --json gives the reason of a defect as the host wrote it, and takes a defect without one", async () => {
  const defects = [{ subtask: "T-3.1", text: "empty", reason: "unmet" }, { subtask: null, text: "old one" }];
  const ctx = read(defects);
  assert.equal(await cmdTicket(ctx, "T-3", { host: "forge-local", json: true }), 0);
  assert.deepEqual(JSON.parse(ctx.out_lines[0]!).data.qa[0].defects, defects);
});

test("a reason that is not a word is refused as an answer this forge does not read", async () => {
  await assert.rejects(cmdTicket(read([{ subtask: null, text: "x", reason: 3 }]), "T-3", { host: "forge-local" }), /not a ticket/);
});
