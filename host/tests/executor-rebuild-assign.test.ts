// T-184 : un exécuteur en reconstruction ne reçoit aucune mission, et l'hôte le dit à l'orchestrateur sans casser un orchestrateur plus ancien.
// Le bug du 26 décembre (règle 6) : trois missions données à une machine retirée puis recréée, sans son lanceur (« cannot start forge-agent ») ;
// règle 2 (le contrat de la lecture d'état : `marks` demandé, `redo` rendu, rien de plus à qui ne le demande pas) et règle 1 (aucun verbe d'un
// exécuteur ne marque, ne lâche ni ne fait refaire une machine).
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
import { NOT_READY_CODE, REBUILD_CAPABILITY } from "../../shared/src/container-api/rebuild.ts";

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
  home = mkdtempSync(join(tmpdir(), "forge-rebuild-"));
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
const assign = (to: string) => call(CONTROL, { op: "assign", to, mission: MISSION }) as Promise<{ ok: boolean; error?: string; code?: string }>;
const markOf = (state: string) => JSON.stringify({ state, fingerprint: null, at: "2026-12-26T09:00:00.000Z", seconds: 0 });

test("an instance still being created, or removed and not created yet, is refused with the code the orchestrator knows, and nothing is recorded", async () => {
  // Créée, pas finie (la clé de création, posée au lancement, ne part qu'à la fin de la préparation) : sans lanceur, rien ne doit y partir.
  keys(E1)["user.forge.provisioning"] = E1;
  setRebuildStep(E1, "script");
  const r1 = await assign(E1);
  assert.deepEqual([r1.ok, r1.code], [false, NOT_READY_CODE]);
  assert.equal(keys(E1)[MISSION_KEY], undefined, "no mission written");
  assert.ok(!ctx.calls.some((c) => c.join(" ").includes("forge-agent")), "no session was started");
  // Retirée, pas encore recréée : le refus n'est pas « does not exist ».
  fake.instances.get("agent-forge")!.delete(E2);
  setRebuildStep(E2, "removed");
  const r2 = await assign(E2);
  assert.deepEqual([r2.ok, r2.code], [false, NOT_READY_CODE]);
  endRebuild(E1);
  endRebuild(E2);
});

test("an executor marked to be redone is refused with the same code; one out of service keeps its plain refusal", async () => {
  keys(E1)[PREPARE_KEY] = markOf("redo");
  const redo = await assign(E1);
  assert.deepEqual([redo.ok, redo.code], [false, NOT_READY_CODE]);
  keys(E2)[PREPARE_KEY] = markOf("failed");
  const failed = await assign(E2);
  assert.equal(failed.ok, false);
  assert.equal(failed.code, undefined, "out of service is not « not ready »: the human has something to do");
});

test("the state read: a rebuilding executor is `unknown` for everyone, and `redo` only when the orchestrator asked", async () => {
  keys(E1)[PREPARE_KEY] = markOf("redo");
  fake.instances.get("agent-forge")!.delete(E2);
  setRebuildStep(E2, "packages");
  const plain = await call(CONTROL, { op: "status" }) as { ok: true; executors: Record<string, unknown>[]; capabilities: string[] };
  assert.ok(plain.capabilities.includes(REBUILD_CAPABILITY));
  const rowOf = (r: typeof plain, n: string) => r.executors.find((x) => x.name === n)!;
  // Un orchestrateur plus ancien (aucun `marks`) ne reçoit aucun champ de plus, et ne lit jamais « libre » une machine en reconstruction.
  assert.deepEqual(Object.keys(rowOf(plain, E2)).sort(), ["mission", "name", "session"]);
  assert.equal(rowOf(plain, E2).session, "unknown");
  assert.equal("redo" in rowOf(plain, E1), false);
  const marks = await call(CONTROL, { op: "status", marks: true }) as typeof plain;
  assert.equal(rowOf(marks, E2).redo, "rebuilding");
  assert.equal(rowOf(marks, E2).session, "unknown");
  assert.equal(rowOf(marks, E1).redo, "marked");
  // Marqué et libre : la lecture demande la file, au même tour.
  assert.ok(redone >= 1, "a free marked executor seen by the read is redone at once");
  endRebuild(E2);
});

test("the read keeps the host's word: `marks` is a boolean and no other field is accepted", () => {
  assert.throws(() => parseMissionRequest(JSON.stringify({ op: "status", marks: "yes" }), "control", []), /marks/);
  assert.throws(() => parseMissionRequest(JSON.stringify({ op: "status", mark: true }), "control", []));
});

test("releasing a mission asks the queue at once, and an executor's own verbs mark, release and redo nothing", async () => {
  keys(E1)[PREPARE_KEY] = markOf("redo");
  keys(E1)[MISSION_KEY] = JSON.stringify({ kind: "dev", ticket: "T-1", subtask: "T-1.1", repository: "web", branch: "agent/T-1.1", base: "origin/main" });
  const before = redone;
  assert.equal(((await call(CONTROL, { op: "release", to: E1 })) as { ok: boolean }).ok, true);
  assert.equal(redone, before + 1);
  // Un exécuteur (un agent) n'a ni `assign`, ni `release`, ni `aside`, ni `stop`, ni la lecture de tous : aucune voie ne marque ou ne refait une autre machine.
  for (const req of [
    { op: "release", to: E2 }, { op: "aside", to: E2, action: "redo", reason: "lost-twice" }, { op: "assign", to: E2, mission: MISSION }, { op: "stop", to: E2 },
  ]) {
    const r = await call(E1, req) as { ok: boolean; error?: string };
    assert.equal(r.ok, false, req.op);
    assert.match(r.error ?? "", /not a verb of the executor container/, req.op);
  }
  assert.equal(keys(E2)[PREPARE_KEY], undefined, "nothing was marked");
  // Son `status` ne lit que sa mission : il ne voit pas l'état des autres exécuteurs.
  const own = await call(E1, { op: "status", marks: true }) as Record<string, unknown>;
  assert.equal("executors" in own, false);
});
