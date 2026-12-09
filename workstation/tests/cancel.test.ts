// `forge cancel <ticket>` sur la machine de l'humain (plan c des briefs, tâche 5).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdCancel } from "../src/commands/ticket/workflow/cancel.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers } from "../../tests/lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-cancel-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});
const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};
const TICKET: ExecRule = rpcAnswers("ticket.read", {
  ticket: { id: "T-1", title: "Paginate", description: "d", status: "dev", priority: 1, repositories: [{ name: "web", base: "main" }] },
  held: false, lastQa: null, briefs: [], subtasks: [], requests: [], comments: [], mission: { spec: null, answers: null, split: null }, actions: [],
});
const CANCELLED: ExecRule = rpcAnswers("ticket.cancel", { ticket: "T-1", already: false, phase: null, wake: false, pilot: null, warnings: [] });
const cancels = (ctx: ReturnType<typeof fakeContext>) => requests(ctx).filter((r) => r.verb === "ticket.cancel");

test("forge cancel asks first, names the ticket, and calls the host only after a yes", async () => {
  const no = fakeContext({ rules: [TICKET, CANCELLED], answers: [2] });
  assert.equal(await cmdCancel(no, "T-1", { host: "forge-local" }), 1);
  assert.deepEqual(cancels(no), []);
  assert.ok(no.err_lines.some((l) => l.startsWith("Cancel T-1 (Paginate, dev)? Its branches stay in the team mirror.")), no.err_lines.join("\n"));
  const yes = fakeContext({ rules: [TICKET, CANCELLED], answers: [1] });
  assert.equal(await cmdCancel(yes, "T-1", { host: "forge-local" }), 0);
  assert.equal(cancels(yes).length, 1);
  assert.ok(yes.out_lines.includes("T-1: cancelled."));
  // Without a terminal to ask: nothing.
  const blind = fakeContext({ rules: [TICKET, CANCELLED], tty: false });
  assert.equal(await cmdCancel(blind, "T-1", { host: "forge-local" }), 1);
  assert.deepEqual(cancels(blind), []);
});

// #240, lot 2 : --yes, la confirmation donnée ailleurs (une console) : aucune
// question, même sans terminal ; jamais sans un ticket nommé.
test("forge cancel --yes cancels without asking, with or without a terminal; it needs a ticket id", async () => {
  const blind = fakeContext({ rules: [TICKET, CANCELLED], tty: false });
  assert.equal(await cmdCancel(blind, "T-1", { host: "forge-local", yes: true }), 0);
  assert.equal(cancels(blind).length, 1);
  assert.ok(!blind.err_lines.some((l) => l.startsWith("Cancel T-1")), blind.err_lines.join("\n"));
  assert.ok(blind.out_lines.includes("T-1: cancelled."));
  await assert.rejects(cmdCancel(fakeContext({ rules: [TICKET, CANCELLED] }), undefined, { host: "forge-local", yes: true }), /--yes needs a ticket id/);
});
