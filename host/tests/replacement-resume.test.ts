import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule, type FakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { Journal } from "../src/container-api/journal.ts";
import { forgetCloneStates, handleMission, MISSION_KEY, type ApiDeps } from "../src/container-api/missions.ts";
import type { ReplacementQuery } from "../src/services/git/replay-check.ts";
import { branchRecord, recordBranch, setBuiltOn } from "../src/services/git/branch-records.ts";
import { CONTROL, executorName, projectMembers } from "../src/services/project/project.ts";
import { ForgeError } from "../../shared/src/system/context.ts";
import type { HeldMission } from "../../shared/src/container-api/missions.ts";

// T-154 : le contrôle du rejeu de `done` tient aussi après une question ou une publication en cours de route. Une
// mission de replacement qui publie son travail (ask, release --publish) ne fait pas de ce rendu non jugé la « branche
// d'avant » : sans cela, ses propres commits seraient comparés à leur propre rejeu et un changement caché passerait.
// Le contrôle des commits (replay-check.test.ts) est remplacé ici par une règle qui dit ce que l'hôte compare : il refuse
// tout rendu qui n'est pas comparé à la branche d'avant la mission (règle 1, une frontière de sécurité).
const cfg = parseConfig("/c.json", {
  limits: { memory: "64MiB" },
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/tickets" } },
});
const E1 = executorName(1);
const member = (name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;
const MISSION: HeldMission = { kind: "rebase", ticket: "T-1", subtask: "T-1.2", repository: "web", branch: "agent/T-1.2", base: "agent/T-1.1" };
const CANDIDATE = "c".repeat(40);
const BEFORE = "d".repeat(40); // la branche d'avant la mission, dans le miroir d'équipe
const PUBLISHED = "e".repeat(40); // ce que l'agent y publie en cours de route (non jugé)
const BUILT_ON = "a".repeat(40); // la base de la branche d'avant
const NEW_BASE = "b".repeat(40); // la base d'aujourd'hui
const REPORT = "## What was done\nResolved a conflict in a.ts.\n";

let home: string;
let fake: FakeIncus;
let d: ApiDeps;
let ctx: FakeContext;
let queries: ReplacementQuery[];
let mirrorBranch: ExecRule;

function setup(): void {
  forgetCloneStates(E1);
  queries = [];
  mirrorBranch = { match: "rev-parse --verify --quiet refs/heads/agent/T-1.2", stdout: `${BEFORE}\n` };
  ctx = fakeContext({
    incus: fake,
    rules: [
      mirrorBranch,
      // La copie vers la branche elle-même déplace la pointe du miroir ; la copie vers la réf d'attente, non.
      { match: ":refs/heads/agent/T-1.2", respond: () => { mirrorBranch.stdout = `${PUBLISHED}\n`; } },
      { match: "rev-parse --verify --quiet refs/heads/agent/T-1.1", stdout: `${NEW_BASE}\n` },
      { match: "rev-list --count", stdout: "2\n" },
      { match: "rev-parse --verify --quiet refs/forge/candidate/agent/T-1.2", stdout: `${CANDIDATE}\n` },
    ],
  });
  d = {
    ctx, cfg, journal: Journal.open(join(home, "api", "journal.jsonl")), secrets: [], now: () => new Date("2026-12-24T10:00:00Z"), hostMemory: 2 ** 40,
    // Ce que l'hôte compare : la branche d'avant la mission et sa base, jamais ce que la mission a publiée.
    replacementCheck: async (_c, q) => {
      queries.push(q);
      if (q.oldTip !== BEFORE || q.builtOn !== BUILT_ON) throw new ForgeError("agent/T-1.2: the replay is compared with a branch the agent published itself");
      return { kind: "checked", replayed: 2, onTop: 0 };
    },
  };
}
const hold = () => { fake.instances.get("agent-forge")!.get(E1)!.config[MISSION_KEY] = JSON.stringify(MISSION); };
const call = (caller: string, req: Record<string, unknown>) => handleMission(d, member(caller), JSON.stringify(req)) as Promise<{ ok: boolean; error?: string }>;
const joined = () => ctx.calls.map((c) => c.join(" "));
const moved = () => joined().filter((c) => c.includes("--git-dir=") && c.includes("update-ref") && c.includes("refs/heads/agent/T-1.2") && !c.includes(" -d "));

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-replacement-resume-"));
  process.env.FORGE_HOME = home;
  process.env.XDG_DATA_HOME = join(home, "data");
  process.env.FORGE_WORKSPACES = join(home, "workspaces");
  process.env.FORGE_MIRRORS = join(home, "mirrors");
  mkdirSync(join(home, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(home, ".config", "agent-forge", "claude-token"), "tok-123\n");
  fake = FakeIncus.withRuntime();
  for (const name of [CONTROL, E1]) fake.addInstance("agent-forge", name, { status: "Running" });
  recordBranch({ branch: "agent/T-1.2", repository: "web", ticket: "T-1", subtask: "T-1.2", base: "agent/T-1.1", executor: E1 });
  setBuiltOn("web", "agent/T-1.2", BUILT_ON);
  hold();
  setup();
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const k of ["FORGE_HOME", "XDG_DATA_HOME", "FORGE_WORKSPACES", "FORGE_MIRRORS"]) delete process.env[k];
});

test("a replacement that asked a question is judged against the branch from before the mission, not against what it published", async () => {
  assert.equal((await call(E1, { op: "ask", text: "Which side wins in a.ts?", recommended: null })).ok, true);
  // La question a publié le rendu : le miroir porte ce que l'agent y a posé, et la fiche a suivi la nouvelle base.
  assert.equal(branchRecord("web", "agent/T-1.2")!.builtOn, NEW_BASE);
  hold();
  assert.equal((await call(E1, { op: "done", report: REPORT })).ok, true);
  assert.deepEqual(queries.map((q) => [q.oldTip, q.builtOn]), [[BEFORE, BUILT_ON]]);
  assert.equal(moved().length, 1);
  assert.equal(branchRecord("web", "agent/T-1.2")!.replacing ?? null, null, "the reference is dropped once the replacement is accepted");
});

test("a replacement published by a release with publication is judged the same way", async () => {
  assert.equal((await call(CONTROL, { op: "release", to: E1, publish: true })).ok, true);
  assert.equal(branchRecord("web", "agent/T-1.2")!.builtOn, NEW_BASE);
  hold();
  assert.equal((await call(E1, { op: "done", report: REPORT })).ok, true);
  assert.deepEqual(queries.map((q) => [q.oldTip, q.builtOn]), [[BEFORE, BUILT_ON]]);
});

test("a second question keeps the first reference, and a refused done keeps it for the next one", async () => {
  await call(E1, { op: "ask", text: "First?", recommended: null });
  hold();
  await call(E1, { op: "ask", text: "Second?", recommended: null });
  hold();
  d.replacementCheck = async (_c, q) => { queries.push(q); throw new ForgeError("agent/T-1.2: refused"); };
  assert.equal((await call(E1, { op: "done", report: REPORT })).ok, false);
  d.replacementCheck = async (_c, q) => {
    queries.push(q);
    if (q.oldTip !== BEFORE || q.builtOn !== BUILT_ON) throw new ForgeError("compared with the agent's own branch");
    return { kind: "checked", replayed: 2, onTop: 0 };
  };
  assert.equal((await call(E1, { op: "done", report: REPORT })).ok, true);
  assert.deepEqual(queries.map((q) => [q.oldTip, q.builtOn]), [[BEFORE, BUILT_ON], [BEFORE, BUILT_ON]]);
});

test("a reference whose published branch is no longer the mirror's is ignored: the branch changed by other means", async () => {
  await call(E1, { op: "ask", text: "Which side wins?", recommended: null });
  const later = "f".repeat(40); // un correctif, ou un replacement de l'hôte, a depuis déplacé la branche du miroir
  mirrorBranch.stdout = `${later}\n`;
  hold();
  d.replacementCheck = async (_c, q) => { queries.push(q); return { kind: "checked", replayed: 2, onTop: 0 }; };
  assert.equal((await call(E1, { op: "done", report: REPORT })).ok, true);
  assert.equal(queries[0]!.oldTip, later);
});
