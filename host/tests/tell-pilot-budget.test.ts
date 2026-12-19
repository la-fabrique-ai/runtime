import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { Journal } from "../src/container-api/journal.ts";
import { handleMission, TELL_PILOT_MS, TELL_KEPT } from "../src/container-api/missions.ts";
import { PilotRefusal } from "../src/services/sessions/pilot.ts";

// Le faux envoi finit tout de même (comme le vrai, borné par son `expiresAt`) : la file des lignes est partagée.
// Contrat entre l'hôte et l'orchestrateur : un `tell` vers le Pilote répond dans les 30 s de l'orchestrateur
// (machine à états : tapée, ou gardée à rejouer), jamais par une attente sans borne ni une erreur de l'hôte.
const cfg = parseConfig("/c.json", { project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 } } });
const control = { name: "agent-control", kind: "control", index: null } as const;
const line = JSON.stringify({ op: "tell", to: "pilot", what: "returned", ticket: "T-1", subtasks: [] });

async function ask(tell: NonNullable<Parameters<typeof handleMission>[0]["tellPilot"]>, tellPilotMs: number) {
  const root = mkdtempSync(join(tmpdir(), "forge-tell-"));
  try {
    const journal = Journal.open(join(root, "journal.jsonl"));
    const started = Date.now();
    const reply = await handleMission({ ctx: fakeContext(), cfg, journal, secrets: [], now: () => new Date(), tellPilotMs, tellPilot: tell }, control, line);
    return { reply, ms: Date.now() - started, entries: journal.entries() };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("the host's wait for the Pilot is under the orchestrator's 30 s", () => {
  assert.ok(TELL_PILOT_MS < 30_000);
});

test("a Pilot that never finishes typing: the answer comes at the bound, ok and not told (kept, to replay)", async () => {
  const { reply, ms, entries } = await ask(() => new Promise((_, no) => setTimeout(() => no(new PilotRefusal("pilot_send_timeout")), 300)), 80);
  assert.equal((reply as unknown as { ok: boolean }).ok, true);
  assert.equal((reply as unknown as { told: boolean }).told, false);
  assert.ok(ms < 2_000, `answered after ${ms} ms`);
  assert.equal(entries.at(-1)?.outcome, "refused");
  assert.equal(entries.at(-1)?.error, TELL_KEPT);
});

test("a send that runs out of its own budget is the same answer, not an error", async () => {
  const { reply } = await ask(async () => { throw new PilotRefusal("pilot_send_timeout"); }, 5_000);
  assert.equal((reply as unknown as { ok: boolean }).ok, true);
  assert.equal((reply as unknown as { told: boolean }).told, false);
});

test("a line typed in time is told", async () => {
  const { reply } = await ask(async () => "told", 5_000);
  assert.equal((reply as unknown as { told: boolean }).told, true);
});
