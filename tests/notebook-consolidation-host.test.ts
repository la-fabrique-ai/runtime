// T-128.2 : la mission de consolidation du carnet, côté hôte. Règle 1 (une frontière : ce qu'un exécuteur ne doit pas pouvoir
// faire : poser une question, rendre une branche, faire disparaître une observation, porter un secret) ; règle 2 (la forme de la
// mission et de son résultat entre l'exécuteur et l'hôte).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type FakeContext } from "./lib/fake-context.ts";
import { FakeIncus } from "./lib/fake-incus.ts";
import { parseConfig } from "../host/src/services/config/config.ts";
import { Journal } from "../host/src/container-api/journal.ts";
import { CONSOLIDATION_KEY, handleMission, MISSION_KEY, parseMissionRequest, type ApiDeps } from "../host/src/container-api/missions.ts";
import { CONSOLIDATE_SUBTASK, type HeldMission, type MissionSpec } from "../shared/src/container-api/missions.ts";
import { subjectDigest, type ConsolidationFrame, type SubjectBody } from "../shared/src/ticket/subjects.ts";
import { CONTROL, executorName, projectMembers } from "../host/src/services/project/project.ts";
import { forgetCloneStates } from "../host/src/container-api/missions.ts";

const cfg = parseConfig("/c.json", {
  limits: { memory: "64MiB" },
  project: { repositories: { web: { repo: "o/web" }, api: { repo: "o/api" } }, executors: { count: 2 }, tickets: { base: "~/tickets" } },
});
const E1 = executorName(1);
const member = (name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;
const SECRET = "tok-123";

const RETAINED: SubjectBody = { title: "Retained", kind: "idea", files: [], text: "kept by the human", importance: "low" };
const FRAME: ConsolidationFrame = {
  pending: ["qa-1-0", "qa-1-1"],
  known: [{ id: "qa-1-0", urgent: false }, { id: "qa-1-1", urgent: true }, { id: "old-1", urgent: false }],
  subjects: [{ id: "r1", state: "retained", digest: subjectDigest(RETAINED), observations: ["old-1"] }],
};
const spec = (over: Partial<MissionSpec> = {}): MissionSpec => ({
  kind: "consolidate", ticket: "", subtask: CONSOLIDATE_SUBTASK, repository: "web", branch: "", base: "", instruction: "Consolidate", files: { spec: null, answers: null, split: null }, briefs: [], consolidation: FRAME, ...over,
});
const heldOf = (): HeldMission => ({ kind: "consolidate", ticket: "", subtask: CONSOLIDATE_SUBTASK, repository: "web", branch: "", base: "" });
const sub = (over: object) => ({ id: null, title: "T", kind: "improvement", files: [], text: "x", importance: "low", urgent: false, observations: ["qa-1-0"], ...over });
const URGENT_SUBJECT = sub({ title: "A hole", kind: "vulnerability", urgent: true, observations: ["qa-1-1"] });
const GOOD = { subjects: [sub({}), URGENT_SUBJECT], setAside: [] };

let home: string;
let fake: FakeIncus;
let ctx: FakeContext;
let d: ApiDeps;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-consolidate-"));
  process.env.FORGE_HOME = home;
  process.env.XDG_DATA_HOME = join(home, "data");
  process.env.FORGE_WORKSPACES = join(home, "workspaces");
  process.env.FORGE_MIRRORS = join(home, "mirrors");
  mkdirSync(join(home, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(home, ".config", "agent-forge", "claude-token"), `${SECRET}\n`);
  fake = FakeIncus.withRuntime();
  for (const name of [CONTROL, E1]) fake.addInstance("agent-forge", name, { status: "Running" });
  forgetCloneStates(E1);
  ctx = fakeContext({ incus: fake, rules: [{ match: "index.lock", stdout: "[]" }, { match: "comm=", stdout: "bash\n" }, { match: "api.anthropic.com", stdout: "{\"ok\":true}\n" }, { match: "symbolic-ref --short HEAD", stdout: "main\n" }, { match: "rev-parse --verify --quiet refs/heads/main", stdout: `${"a".repeat(40)}\n` }] });
  d = { ctx, cfg, journal: Journal.open(join(home, "api", "journal.jsonl")), secrets: [SECRET], now: () => new Date("2026-12-22T10:00:00Z"), hostMemory: 2 ** 40 };
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const k of ["FORGE_HOME", "XDG_DATA_HOME", "FORGE_WORKSPACES", "FORGE_MIRRORS"]) delete process.env[k];
});
const call = (caller: string, req: Record<string, unknown>) => handleMission(d, member(caller), JSON.stringify(req));
const keys = (name: string) => fake.instances.get("agent-forge")!.get(name)!.config;
const joined = () => ctx.calls.map((c) => c.join(" "));
const hold = () => { keys(E1)[MISSION_KEY] = JSON.stringify(heldOf()); keys(E1)[CONSOLIDATION_KEY] = JSON.stringify(FRAME); };
const refused = (r: unknown, f: RegExp) => {
  assert.equal((r as { ok: boolean }).ok, false);
  assert.match((r as { error: string }).error, f);
};

test("the shape of the mission: no ticket, branch, base, files, briefs or ships; a frame is required, and only for this kind", () => {
  const parse = (m: unknown) => () => parseMissionRequest(JSON.stringify({ op: "assign", to: E1, mission: m }), "control", [SECRET]);
  assert.equal((parse(spec())() as { mission: MissionSpec }).mission.consolidation?.pending.length, 2);
  assert.throws(parse(spec({ ticket: "T-1" })), /has no ticket, branch or base/);
  assert.throws(parse(spec({ branch: "agent/T-1.1" })), /has no ticket, branch or base/);
  assert.throws(parse(spec({ subtask: "T-1.1" })), /subtask is "notebook"/);
  assert.throws(parse(spec({ files: { spec: "a spec", answers: null, split: null } })), /no ticket files or briefs/);
  assert.throws(parse(spec({ briefs: ["set/brief.md"] })), /no ticket files or briefs/);
  assert.throws(parse({ ...spec(), ships: ["T-1.1"] }), /QA mission only/);
  const { consolidation: _c, ...noFrame } = spec();
  assert.throws(parse(noFrame), /carries mission\.consolidation/);
  assert.throws(parse({ ...noFrame, kind: "dev", ticket: "T-1", subtask: "T-1.1", branch: "agent/T-1.1", base: "origin/main", consolidation: FRAME }), /consolidate mission only/);
  assert.throws(parse(spec({ consolidation: { ...FRAME, pending: ["qa-9-9"] } })), /not in known/);
});

test("an assign detaches the clone of every repository on its default branch, records the frame and no branch", async () => {
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
  const detached = joined().filter((c) => c.includes("switch --detach"));
  assert.equal(detached.length, 2);
  assert.ok(detached.some((c) => c.includes("/workspace/web") && c.endsWith("origin/main")) && detached.some((c) => c.includes("/workspace/api") && c.endsWith("origin/main")), detached.join("\n"));
  assert.equal(JSON.parse(keys(E1)[MISSION_KEY]).kind, "consolidate");
  assert.deepEqual(JSON.parse(keys(E1)[CONSOLIDATION_KEY]), FRAME);
  // Une seule consolidation à la fois : le jeton est tenu comme une sous-tâche.
  fake.addInstance("agent-forge", executorName(2), { status: "Running" });
  refused(await call(CONTROL, { op: "assign", to: executorName(2), mission: spec() }), /notebook is held by/);
});

test("a consolidation ends with its result: done carries it verified, and the event hands it to the orchestrator; no copy to the team mirror", async () => {
  hold();
  assert.deepEqual(await call(E1, { op: "done", notebook: GOOD }), { ok: true, id: 1 });
  assert.ok(!joined().some((c) => c.includes(" fetch ") || c.includes("update-ref")), joined().join("\n"));
  const ev = (await call(CONTROL, { op: "events", after: 0 })) as unknown as { events: { mission: string; ticket: string; consolidation: { subjects: unknown[] } }[] };
  assert.equal(ev.events[0]!.mission, "consolidate");
  assert.equal(ev.events[0]!.ticket, "");
  assert.equal(ev.events[0]!.consolidation.subjects.length, 2);
});

test("a consolidation has two ways out: it asks nothing, and a done without a result is refused; no-object says it could not", async () => {
  hold();
  refused(await call(E1, { op: "ask", text: "which one?", recommended: null }), /asks nothing/);
  refused(await call(E1, { op: "done" }), /--notebook-file/);
  refused(await call(E1, { op: "done", notebook: GOOD, qa: { verdict: "ok" } }), /not a QA mission/);
  assert.equal(((await call(E1, { op: "no-object", text: "the clones do not build" })) as { ok: boolean }).ok, true);
  const ev = (await call(CONTROL, { op: "events", after: 0 })) as unknown as { events: { kind: string; mission: string }[] };
  assert.deepEqual(ev.events.map((e) => [e.kind, e.mission]), [["no-object", "consolidate"]]);
});

test("a result that leaves out, invents, hides or changes is refused whole, and nothing is journaled as done", async () => {
  hold();
  const bad = (notebook: unknown, f: RegExp) => call(E1, { op: "done", notebook }).then((r) => refused(r, f));
  await bad({ subjects: [sub({})], setAside: [] }, /leaves out 1 observation: qa-1-1/);
  await bad({ subjects: [sub({}), { ...URGENT_SUBJECT, observations: ["qa-1-1", "qa-9-9"] }], setAside: [] }, /not exist or were not given: qa-9-9/);
  await bad({ subjects: [sub({})], setAside: [{ observation: "qa-1-1", reason: "vague", ref: null }] }, /sets aside an urgent observation/);
  await bad({ subjects: [sub({}), { ...URGENT_SUBJECT, urgent: false }], setAside: [] }, /not urgent/);
  await bad({ subjects: [sub({}), URGENT_SUBJECT, sub({ id: "r1", title: "Reopened", observations: ["old-1"] })], setAside: [] }, /which the human retained/);
  await bad({ subjects: [sub({}), URGENT_SUBJECT], setAside: [], branch: "agent/x" }, /unknown field: "branch"/);
  assert.ok(d.journal.entries().every((e) => e.outcome !== "ok"));
});

test("a secret in a subject (title, text, file) or in a covered reference refuses the result, without repeating it", async () => {
  hold();
  for (const bad of [sub({ title: `Leak ${SECRET}` }), sub({ text: `see ${SECRET}` }), sub({ files: [`web/${SECRET}.ts`] })]) {
    const r = (await call(E1, { op: "done", notebook: { subjects: [bad, URGENT_SUBJECT], setAside: [] } })) as { ok: boolean; error: string };
    refused(r, /secret/);
    assert.ok(!r.error.includes(SECRET));
  }
  const r = (await call(E1, { op: "done", notebook: { subjects: [URGENT_SUBJECT], setAside: [{ observation: "qa-1-0", reason: "covered", ref: `brief-${SECRET}` }] } })) as { error: string };
  refused(r, /secret/);
  assert.ok(!r.error.includes(SECRET));
});
