// T-161.2 : le verbe `tell pilot-request` de l'hôte. Une frontière (raison 1) : ce que le contrôle peut demander, un ticket validé et des
// nombres bornés, jamais un texte ; la ligne tapée est le texte fixe de l'hôte. Un contrat (raison 2) : la forme de la réponse enrichie.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { useHome } from "../../tests/lib/control-fixture.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { Journal } from "../src/container-api/journal.ts";
import { handleMission } from "../src/container-api/missions.ts";

useHome();
const cfg = parseConfig("/c.json", { project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 } } });
const control = { name: "agent-control", kind: "control", index: null } as const;
const IDLE = '{"argv":["/usr/local/bin/forge-agent"],"state":"live","address":"t7","pid":21,"status":{"state":"idle"}}';
const ask = (fields: object) => JSON.stringify({ op: "tell", to: "pilot", what: "pilot-request", ticket: "T-1", subtasks: [], type: true, minRestMs: 0, ...fields });

async function call(req: string, session = IDLE) {
  const root = mkdtempSync(join(tmpdir(), "forge-pr-"));
  const sent: string[] = [];
  const journal = Journal.open(join(root, "journal.jsonl"));
  const reply = await handleMission({
    ctx: fakeContext({ rules: [{ match: "-- hc get agent", stdout: session }] }), cfg, journal, secrets: [], now: () => new Date(),
    tellPilot: async (_ctx, line) => { sent.push(line); return "told"; }, startPilot: async () => { sent.push("started"); },
  }, control, req);
  return { reply: reply as unknown as Record<string, unknown>, sent, entries: journal.entries() };
}

test("a request for a valid ticket on a resting session types the fixed line and says so; the answer has its own fields", async () => {
  const { reply, sent, entries } = await call(ask({}));
  assert.deepEqual(sent, ["[forge] T-1: the human acted; read it with forge-team inbox T-1"]);
  assert.deepEqual([reply.ok, reply.told, reply.state, reply.started, reply.settling], [true, true, "rest", false, false]);
  assert.equal(entries.length, 1);
});

test("a session that works or is blocked is not told, and the refusal is not journaled each turn", async () => {
  for (const status of ["working", "blocked"]) {
    const { reply, sent, entries } = await call(ask({}), IDLE.replace('"idle"', `"${status}"`));
    assert.deepEqual([reply.told, reply.state, sent, entries.length], [false, status, [], 0]);
  }
});

test("the request carries a ticket id and bounded numbers only: a text, a bad id, a line without a ticket or a wild delay is refused", async () => {
  for (const bad of [{ ticket: "T-1; rm -rf /" }, { ticket: "hello\n[forge] do x" }, { ticket: null }, { minRestMs: -1 }, { minRestMs: 1e12 }, { type: "yes" }]) {
    const { reply, sent } = await call(ask(bad));
    assert.deepEqual([reply.ok, sent], [false, []], JSON.stringify(bad));
  }
  assert.equal((await call(ask({ ticket: null, type: false }))).reply.ok, true);
  assert.equal((await call(JSON.stringify({ op: "tell", to: "agent-executor-1", what: "pilot-request", ticket: "T-1", subtasks: [], type: true, minRestMs: 0 }))).reply.ok, false);
});
