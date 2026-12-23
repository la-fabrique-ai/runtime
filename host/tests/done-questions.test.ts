import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule, type FakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { Journal } from "../src/container-api/journal.ts";
import { forgetCloneStates, handleMission, MISSION_KEY, parseMissionRequest, type ApiDeps } from "../src/container-api/missions.ts";
import { CONTROL, executorName, projectMembers } from "../src/services/project/project.ts";
import type { HeldMission } from "../../shared/src/container-api/missions.ts";

// T-144 (règle 1 : un secret dans une question est refusé, un exécuteur ne répond pas ; règle 2 : le champ `questions` du verbe
// `done` et le refus de chacun de ses champs).
const cfg = parseConfig("/c.json", {
  limits: { memory: "64MiB" },
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/tickets" } },
});
const E1 = executorName(1);
const member = (name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;
const held = (over: Partial<HeldMission> = {}): HeldMission => ({
  kind: "dev", ticket: "T-1", subtask: "T-1.1", repository: "web", branch: "agent/T-1.1", base: "origin/main", ...over,
});
const REPORT = "## What was done\nRead the API.\n\n## No commit\nA research.\n";
const Q = { type: "functional", question: "Which page size?", decides: "The pagination of the list", choices: ["50", "100"], recommended: "100" };
const parse = (json: Record<string, unknown>) => parseMissionRequest(JSON.stringify({ op: "done", report: "r", ...json }), "executor", ["tok-123"]);

let home: string;
let fake: FakeIncus;
let d: ApiDeps;
let ctx: FakeContext;
function setup(rules: ExecRule[] = []): void {
  forgetCloneStates(E1);
  ctx = fakeContext({ incus: fake, rules });
  d = { ctx, cfg, journal: Journal.open(join(home, "api", "journal.jsonl")), secrets: ["tok-123"], now: () => new Date("2026-12-23T10:00:00Z"), hostMemory: 2 ** 40 };
}
const hold = (m: HeldMission) => { fake.instances.get("agent-forge")!.get(E1)!.config[MISSION_KEY] = JSON.stringify(m); };
const call = (req: Record<string, unknown>) => handleMission(d, member(E1), JSON.stringify(req));
const ahead0: ExecRule = { match: "rev-list --count origin/main..agent/T-1.1", stdout: "0\n" };

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-questions-"));
  process.env.FORGE_HOME = home;
  process.env.XDG_DATA_HOME = join(home, "data");
  process.env.FORGE_WORKSPACES = join(home, "workspaces");
  process.env.FORGE_MIRRORS = join(home, "mirrors");
  mkdirSync(join(home, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(home, ".config", "agent-forge", "claude-token"), "tok-123\n");
  fake = FakeIncus.withRuntime();
  for (const name of [CONTROL, E1]) fake.addInstance("agent-forge", name, { status: "Running" });
  setup();
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const k of ["FORGE_HOME", "XDG_DATA_HOME", "FORGE_WORKSPACES", "FORGE_MIRRORS"]) delete process.env[k];
});

test("the verb carries a questions list, completed with its defaults; absent, the request is the old one", () => {
  assert.deepEqual(parse({ questions: [Q] }), { op: "done", report: "r", qa: null, questions: [Q] });
  assert.deepEqual(parse({ questions: [{ type: "security", question: "q", decides: "d" }] }),
    { op: "done", report: "r", qa: null, questions: [{ type: "security", question: "q", decides: "d", choices: [], recommended: null }] });
  assert.deepEqual(parse({}), { op: "done", report: "r", qa: null });
});

test("each field of a question is refused when it is wrong", () => {
  const bad: [unknown, RegExp][] = [
    ["x", /must be a list/], [[], /is empty/], [Array(6).fill(Q), /at most 5/], [["x"], /must be an object/],
    [[{ ...Q, type: "other" }], /type must be/], [[{ ...Q, type: undefined }], /type must be/],
    [[{ ...Q, question: "" }], /question must be a non-empty/], [[{ ...Q, question: "x".repeat(2_001) }], /question is longer/],
    [[{ ...Q, decides: 3 }], /decides must be/], [[{ ...Q, decides: "x".repeat(601) }], /decides is longer/],
    [[{ ...Q, choices: "a" }], /choices must be/], [[{ ...Q, choices: [] }], /choices must be/], [[{ ...Q, choices: Array(7).fill("a") }], /at most 6/],
    [[{ ...Q, choices: [""] }], /choices\[0\]/], [[{ ...Q, choices: ["x".repeat(301)] }], /choices\[0\] is longer/],
    [[{ ...Q, recommended: "" }], /recommended must be/], [[{ ...Q, recommended: "x".repeat(1_001) }], /recommended is longer/],
    [[{ ...Q, approve: true }], /unknown field: approve/],
  ];
  for (const [questions, re] of bad) assert.throws(() => parse({ questions }), re, JSON.stringify(questions).slice(0, 60));
});

test("a question that carries a secret the host handed out is refused, wherever it is", () => {
  for (const q of [{ ...Q, question: "use tok-123" }, { ...Q, decides: "tok-123" }, { ...Q, choices: ["tok-123"] }, { ...Q, recommended: "tok-123" }]) {
    assert.throws(() => parse({ questions: [q] }), /holds a secret/);
  }
});

test("questions are journalled and become part of the done event, with or without --no-commit", async () => {
  hold(held());
  setup([ahead0]);
  const r = await call({ op: "done", report: REPORT, noCommit: true, questions: [Q] });
  assert.equal(r.ok, true);
  const events = await handleMission(d, member(CONTROL), JSON.stringify({ op: "events", after: 0 })) as unknown as { events: { kind: string; questions?: unknown[] }[] };
  assert.deepEqual(events.events.map((e) => [e.kind, e.questions]), [["done", [Q]]]);
});

test("a fix, a rebase and a QA cannot hand in questions", async () => {
  for (const m of [held({ subtask: "T-1.2" }), held({ kind: "rebase" }), held({ kind: "qa" })]) {
    hold(m);
    setup([ahead0]);
    const r = await call({ op: "done", report: REPORT, noCommit: true, qa: null, questions: [Q] }) as { ok: boolean; error?: string };
    assert.equal(r.ok, false);
    assert.match(r.error ?? "", /questions file goes with a development mission only/);
  }
});

test("an executor has no verb to answer a question or lift a hold, and cannot reach the control's", () => {
  for (const op of ["answer", "request.answer", "release", "stop", "events", "tell"]) {
    assert.throws(() => parseMissionRequest(JSON.stringify({ op, text: "yes", request: 1, to: E1 }), "executor", []), /./, op);
  }
});
