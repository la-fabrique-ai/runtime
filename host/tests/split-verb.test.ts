import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { Journal } from "../src/container-api/journal.ts";
import { forgetCloneStates, handleMission, type ApiDeps } from "../src/container-api/missions.ts";
import { CONTROL, executorName, projectMembers } from "../src/services/project/project.ts";

// T-154.3 (règle 1) : `split` crée une branche : un verbe du contrôle seul, jamais d'un exécuteur ; sa forme est fermée.
const cfg = parseConfig("/c.json", {
  limits: { memory: "64MiB" },
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/tickets" } },
});
const E1 = executorName(1);
const member = (name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;
let home: string;
let d: ApiDeps;
const ask = (caller: string, req: Record<string, unknown>) => handleMission(d, member(caller), JSON.stringify(req));

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-split-verb-"));
  process.env.FORGE_HOME = home;
  process.env.XDG_DATA_HOME = join(home, "data");
  process.env.FORGE_MIRRORS = join(home, "mirrors");
  mkdirSync(join(home, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(home, ".config", "agent-forge", "claude-token"), "tok-123\n");
  const fake = FakeIncus.withRuntime();
  for (const name of [CONTROL, E1]) fake.addInstance("agent-forge", name, { status: "Running" });
  forgetCloneStates(E1);
  d = { ctx: fakeContext({ incus: fake }), cfg, journal: Journal.open(join(home, "api", "journal.jsonl")), secrets: [], now: () => new Date("2026-12-24T10:00:00Z"), hostMemory: 2 ** 40 };
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const k of ["FORGE_HOME", "XDG_DATA_HOME", "FORGE_MIRRORS"]) delete process.env[k];
});

const GOOD = { op: "split", repository: "web", branch: "agent/T-1.1", to: "agent/T-1.2", onTop: 1 };

test("an executor cannot ask for a split: it is not a verb of its socket", async () => {
  const r = await ask(E1, GOOD) as { ok: boolean; error: string };
  assert.equal(r.ok, false);
  assert.match(r.error, /not a verb/);
});

test("the control's request has a closed form: two different agent branches, a whole number of commits", async () => {
  for (const bad of [{ ...GOOD, to: "agent/T-1.1" }, { ...GOOD, to: "main" }, { ...GOOD, branch: "../x" }, { ...GOOD, onTop: 0 }, { ...GOOD, onTop: 1.5 }, { ...GOOD, extra: 1 }]) {
    const r = await ask(CONTROL, bad) as { ok: boolean };
    assert.equal(r.ok, false, JSON.stringify(bad));
  }
});
