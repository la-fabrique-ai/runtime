// T-189 : un exécuteur qui fait un passage de CI n'est pas un problème signalé. Le refus d'assign porte le code de T-184 (règle 2 : un contrat entre
// l'hôte et l'orchestrateur), la lecture d'état dit le passage dans un champ à part de `redo`, demandé à part, à qui a vu la capacité (rien de plus
// à un orchestrateur plus ancien), et l'état de l'équipe le dit à l'humain au lieu de « free ».
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type FakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { Journal } from "../src/container-api/journal.ts";
import { handleMission, MISSION_KEY, parseMissionRequest, type ApiDeps } from "../src/container-api/missions.ts";
import { CONTROL, executorName, projectMembers } from "../src/services/project/project.ts";
import { PREPARE_KEY } from "../src/services/project/prepare-state.ts";
import { endRebuild, setRebuildStep } from "../src/services/project/rebuild-state.ts";
import { NOT_READY_CODE } from "../../shared/src/container-api/rebuild.ts";
import { CI_KEY } from "../src/container-api/ci-run.ts";
import { CI_STATE_CAPABILITY } from "../../shared/src/container-api/ci-state.ts";
import { memberStatuses } from "../src/workstation-api/reads.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { missionLabel } from "../src/services/project/project.ts";

const cfg = parseConfig("/c.json", {
  limits: { memory: "64MiB" },
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 2 }, tickets: { base: "~/tickets" } },
});
const E1 = executorName(1);
const E2 = executorName(2);
const member = (name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;
const MISSION = { kind: "dev", ticket: "T-1", subtask: "T-1.1", repository: "web", branch: "agent/T-1.1", base: "origin/main", instruction: "do it", files: { spec: null, answers: null, split: null }, briefs: [] };

let home: string;
let fake: FakeIncus;
let ctx: FakeContext;
let d: ApiDeps;
let redone: number;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-ci-state-"));
  process.env.FORGE_HOME = home;
  process.env.XDG_DATA_HOME = join(home, "data");
  process.env.FORGE_MIRRORS = join(home, "mirrors");
  mkdirSync(join(home, "mirrors"), { recursive: true });
  fake = FakeIncus.withRuntime();
  for (const name of [CONTROL, E1, E2]) fake.addInstance("agent-forge", name, { status: "Running" });
  ctx = fakeContext({ incus: fake });
  redone = 0;
  d = { ctx, cfg, journal: Journal.open(join(home, "api", "journal.jsonl")), secrets: [], now: () => new Date("2026-12-26T10:00:00Z"), hostMemory: 2 ** 40, redoNow: async () => { redone += 1; } };
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const k of ["FORGE_HOME", "XDG_DATA_HOME", "FORGE_MIRRORS"]) delete process.env[k];
});

const call = (caller: string, req: Record<string, unknown>) => handleMission(d, member(caller), JSON.stringify(req));
const keys = (name: string) => fake.instances.get("agent-forge")!.get(name)!.config;
type Status = { ok: true; executors: Record<string, unknown>[]; capabilities: string[] };
const markCi = (name: string, until = Date.now() + 600_000) => { keys(name)[CI_KEY] = JSON.stringify({ repository: "web", branch: "origin/main", until }); };

test("an assign to an executor that runs a CI check is refused with the code the orchestrator knows, the sentence still says the check, and nothing is recorded", async () => {
  markCi(E1);
  const r = await call(CONTROL, { op: "assign", to: E1, mission: MISSION }) as { ok: boolean; error?: string; code?: string };
  assert.deepEqual([r.ok, r.code], [false, NOT_READY_CODE]);
  assert.match(r.error ?? "", /runs a CI check of origin\/main/);
  assert.equal(keys(E1)[MISSION_KEY], undefined);
  // Une marque dont l'échéance est passée ne tient plus l'exécuteur : l'assign passe le refus (il n'est pas gardé plus longtemps que sa marque).
  markCi(E2, Date.now() - 1_000);
  const late = await call(CONTROL, { op: "assign", to: E2, mission: MISSION }) as { ok: boolean; code?: string };
  assert.notEqual(late.code, NOT_READY_CODE);
});

test("`ci` is rendered only to a read that asks for it, apart from `marks`: an older orchestrator gets the shape it had, `redo` takes no new value", async () => {
  markCi(E1);
  const plain = await call(CONTROL, { op: "status" }) as Status;
  assert.ok(plain.capabilities.includes(CI_STATE_CAPABILITY));
  assert.deepEqual(plain.executors.map((e) => Object.keys(e).sort()), [["mission", "name", "session"], ["mission", "name", "session"]]);
  const marks = await call(CONTROL, { op: "status", marks: true }) as Status;
  assert.ok(marks.executors.every((e) => !("ci" in e)), "a T-184 orchestrator never gets the field");
  const asked = await call(CONTROL, { op: "status", marks: true, ci: true }) as Status;
  assert.deepEqual(asked.executors.find((e) => e.name === E1)!.ci, { repository: "web", branch: "origin/main" });
  assert.equal(asked.executors.find((e) => e.name === E2)!.ci, undefined);
  assert.equal(asked.executors.find((e) => e.name === E1)!.redo, undefined, "no value of `redo` says the pass");
  // Un nom de branche long est borné : la lecture entière n'est jamais refusée par le lecteur strict de l'orchestrateur.
  keys(E1)[CI_KEY] = JSON.stringify({ repository: "web", branch: `origin/${"x".repeat(400)}`, until: Date.now() + 600_000 });
  assert.equal(((await call(CONTROL, { op: "status", ci: true }) as Status).executors.find((e) => e.name === E1)!.ci as { branch: string }).branch.length, 200);
  // Une marque dépassée ne se dit pas.
  markCi(E1, Date.now() - 1_000);
  assert.equal(((await call(CONTROL, { op: "status", ci: true }) as Status).executors.find((e) => e.name === E1)!).ci, undefined);
});

test("the request carries `ci` only as a boolean, and no executor can ask for it", async () => {
  assert.throws(() => parseMissionRequest(JSON.stringify({ op: "status", ci: "yes" }), "control", []), /ci/);
  const own = await call(E1, { op: "status", ci: true }) as Record<string, unknown>;
  assert.equal("executors" in own, false);
});

test("the team status says the pass and its branch instead of « free », and nothing more on an executor that does not run one", async () => {
  markCi(E1);
  const { members, rows } = await memberStatuses(ctx, cfg.project!, null, missionLabel);
  const one = members.find((m) => m.name === E1)!;
  assert.deepEqual(one.ci, { repository: "web", branch: "origin/main" });
  assert.equal(rows.find((r) => r[0] === E1)![4], "CI check of origin/main");
  assert.equal("ci" in members.find((m) => m.name === E2)!, false);
  assert.equal(rows.find((r) => r[0] === E2)![4], "free");
});

test("the host announces the capability a client asks for: no version, no guess", async () => {
  assert.ok((await declaredCapabilities()).includes(CI_STATE_CAPABILITY));
});
