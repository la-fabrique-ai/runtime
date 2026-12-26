// T-142 : le verbe `ci-setting`, qui donne au contrôle la commande de CI d'un dépôt pour la mission d'un développeur. Il lit le réglage
// du projet et rien d'autre (lecture seule), et seul le contrôle le connaît (un exécuteur ne lit pas le réglage).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { Journal } from "../src/container-api/journal.ts";
import { handleMission, type ApiDeps } from "../src/container-api/missions.ts";
import { CONTROL, executorName, projectMembers } from "../src/services/project/project.ts";

const cfg = parseConfig("/c.json", {
  limits: { memory: "64MiB" },
  project: {
    repositories: { web: { repo: "o/web", ci: { command: "pnpm test", timeoutSeconds: 600 } }, api: { repo: "o/api" } },
    executors: { count: 1 }, tickets: { base: "~/tickets" },
  },
});
const member = (name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;

async function withApi(f: (call: (caller: string, req: Record<string, unknown>) => Promise<unknown>) => Promise<void>): Promise<void> {
  const home = mkdtempSync(join(tmpdir(), "forge-ci-setting-"));
  process.env.FORGE_HOME = home;
  try {
    const fake = FakeIncus.withRuntime();
    fake.addInstance("agent-forge", CONTROL, { status: "Running" });
    const d: ApiDeps = { ctx: fakeContext({ incus: fake }), cfg, journal: Journal.open(join(home, "api", "journal.jsonl")), secrets: [], now: () => new Date("2026-12-23T10:00:00Z"), hostMemory: 2 ** 40 };
    await f((caller, req) => handleMission(d, member(caller), JSON.stringify(req)));
  } finally {
    rmSync(home, { recursive: true, force: true });
    delete process.env.FORGE_HOME;
  }
}

test("ci-setting gives the control the command and time of a repository, null without a setting, a refusal for an unknown one", async () => {
  await withApi(async (call) => {
    assert.deepEqual(await call(CONTROL, { op: "ci-setting", repository: "web" }), { ok: true, setting: { command: "pnpm test", timeoutSeconds: 600 } });
    assert.deepEqual(await call(CONTROL, { op: "ci-setting", repository: "api" }), { ok: true, setting: null });
    assert.equal(((await call(CONTROL, { op: "ci-setting", repository: "nope" })) as { ok: boolean }).ok, false);
    assert.equal(((await call(CONTROL, { op: "ci-setting", repository: "../x" })) as { ok: boolean }).ok, false);
  });
});

test("an executor is not told the verb", async () => {
  await withApi(async (call) => {
    const r = await call(executorName(1), { op: "ci-setting", repository: "web" }) as { ok: boolean; error: string };
    assert.equal(r.ok, false);
    assert.match(r.error, /not a verb of the executor container/);
  });
});
