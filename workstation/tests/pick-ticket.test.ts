// Une commande lancée sans son ticket (première installation, plan 1, tâche 4) :
// elle propose ceux auxquels elle s'applique. Un faux hôte (ssh scripté), un
// faux terminal (réponses scriptées).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pickTicket } from "../src/ui/pick-ticket.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { rpcAnswers, rpcFails } from "../../tests/lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-pick-"));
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
const counts = { ready: 0, inDev: 0, done: 2, cancelled: 0 };
const ticket = (id: string, title: string) => ({ id, title, status: "human-review", priority: 1, waiting: 0, held: false, lastQa: "ok", prs: [], subtasks: counts });
// The host's tickets in human-review: the request asks for that status only.
const hostWith = (...tickets: object[]): ExecRule => ({ ...rpcAnswers("tickets.list", { tickets, problems: [] }), input: '"params":{"statuses":["human-review"]}' });
const SHIP = { statuses: ["human-review"], verb: "ship", usage: "forge ship <ticket>" };

test("one ticket in human-review is offered to ship, and taken on yes; no is nothing done", async () => {
  const ctx = fakeContext({ rules: [hostWith(ticket("T-3", "Cart"))], answers: [1] });
  assert.equal(await pickTicket(ctx, host, SHIP), "T-3");
  assert.ok(ctx.err_lines.some((l) => l.startsWith("ship T-3 (Cart)?")), ctx.err_lines.join("\n"));
  const no = fakeContext({ rules: [hostWith(ticket("T-3", "Cart"))], answers: [2] });
  await assert.rejects(pickTicket(no, host, SHIP), /nothing done/);
});

test("several tickets are a menu", async () => {
  const ctx = fakeContext({ rules: [hostWith(ticket("T-3", "Cart"), ticket("T-4", "Pay"))], answers: [2] });
  assert.equal(await pickTicket(ctx, host, SHIP), "T-4");
  assert.ok(ctx.err_lines.some((l) => l.includes("T-3  Cart") && l.includes("T-4  Pay")), ctx.err_lines.join("\n"));
});

test("none is an error naming the status", async () => {
  const ctx = fakeContext({ rules: [hostWith()] });
  await assert.rejects(pickTicket(ctx, host, SHIP), { message: "no ticket to ship (it takes one in human-review)" });
});

test("without a terminal nothing is asked: the usage lists the tickets", async () => {
  const ctx = fakeContext({ rules: [hostWith(ticket("T-3", "Cart"), ticket("T-4", "Pay"))], tty: false });
  await assert.rejects(pickTicket(ctx, host, SHIP), (e: Error) =>
    e.message.startsWith("forge ship <ticket>") && e.message.includes("T-3  Cart") && e.message.includes("T-4  Pay"));
});
