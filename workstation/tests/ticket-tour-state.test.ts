// T-166, règle 2 : la lecture d'un ticket dont la visite n'a pas été contrôlée ou n'existe pas. Un hôte d'avant ne donne ni l'état ni le mot
// « unknown » : la lecture est celle d'avant ; un hôte qui les donne est lu (le mot de sensibilité passe la garde des mots du poste, il
// est gardé et montré tel quel) ; un état d'une forme qui n'est pas un mot est refusé.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdTicket } from "../src/commands/ticket/show.ts";
import { readTickets } from "../src/services/host/reading.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { RPC } from "../../tests/lib/fake-rpc.ts";

let tmp: string;
let saved: string | undefined;
const host: LaptopHost = { name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] };
beforeEach(() => { saved = process.env.FORGE_HOME; tmp = mkdtempSync(join(tmpdir(), "forge-tour-state-")); process.env.FORGE_HOME = tmp; saveHost(host); });
afterEach(() => { if (saved === undefined) delete process.env.FORGE_HOME; else process.env.FORGE_HOME = saved; rmSync(tmp, { recursive: true, force: true }); });

const whole = (extra: Record<string, unknown>) => ({
  ticket: { id: "T-3", title: "Cart", description: "d", status: "human-review", priority: 2, repositories: [{ name: "web", base: "main" }] },
  held: false, lastQa: "ok", briefs: [], subtasks: [], requests: [], comments: [], mission: { spec: null, answers: null, split: null }, actions: [], ...extra,
});
const show = async (extra: Record<string, unknown>): Promise<{ code: number; out: string }> => {
  const ctx = fakeContext({ rules: [{ match: RPC, input: `"verb":"ticket.read"`, stdout: `${JSON.stringify({ v: 1, ok: true, data: whole(extra) })}\n` }] });
  const code = await cmdTicket(ctx, "T-3", { host: "forge-local" });
  return { code, out: ctx.out_lines.join("\n") };
};

test("a ticket read without the state is read as before; with a state, the reading is accepted for each state", async () => {
  assert.equal((await show({})).code, 0);
  assert.equal((await show({ tour: null, tourState: null })).code, 0);
  assert.equal((await show({ tour: null, tourState: { state: "unchecked", cause: "timeout" } })).code, 0);
  assert.equal((await show({ tour: null, tourState: { state: "none", cause: "not-rendered" } })).code, 0);
  // A word of a newer host is kept: the guard asks for a word, not for a known one.
  assert.equal((await show({ tour: null, tourState: { state: "unchecked", cause: "a-newer-cause" } })).code, 0);
});

test("a state that is not a pair of words is refused", async () => {
  await assert.rejects(show({ tourState: { state: "unchecked", cause: "Free text, with spaces" } }), /not a ticket|shape this forge does not know/);
  await assert.rejects(show({ tourState: "none" }), /not a ticket|shape this forge does not know/);
});

test("the list reads the sensitivity unknown of a ticket without a checked walkthrough", async () => {
  const counts = { ready: 0, inDev: 0, done: 0, cancelled: 0 };
  const line = { id: "T-1", status: "human-review", title: "t", priority: 1, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts };
  const ctx = fakeContext({ rules: [{ match: RPC, input: '"verb":"tickets.list"', stdout: `${JSON.stringify({ v: 1, ok: true, data: { tickets: [{ ...line, sensitivity: "unknown" }, { ...line, id: "T-2" }], problems: [] } })}\n` }] });
  const r = await readTickets(ctx, host, []);
  assert.deepEqual(r.reply.tickets.map((t) => t.sensitivity), ["unknown", undefined]);
});
