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
import type { HeldMission, MissionSpec } from "../../shared/src/container-api/missions.ts";

// T-144 : `done --no-commit` (règle 1 : un clone sale ou des commits ne passent pas par l'option ; règle 2 : le champ du
// verbe ; règle 5 : la raison sous `## No commit`, l'hôte ne la juge pas).
const cfg = parseConfig("/c.json", {
  limits: { memory: "64MiB" },
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/tickets" } },
});
const E1 = executorName(1);
const member = (name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;
const held = (over: Partial<MissionSpec> = {}): HeldMission => ({
  kind: "dev", ticket: "T-1", subtask: "T-1.1", repository: "web", branch: "agent/T-1.1", base: "origin/main", ...over,
});
const REPORT = "## What was done\nRead the API.\n\n## No commit\nA research: the result is what I found, no code to change.\n";
const GIT = "git -C /workspace/web";

let home: string;
let fake: FakeIncus;
let d: ApiDeps;
let ctx: FakeContext;

function setup(rules: ExecRule[] = []): void {
  forgetCloneStates(E1);
  ctx = fakeContext({ incus: fake, rules });
  d = { ctx, cfg, journal: Journal.open(join(home, "api", "journal.jsonl")), secrets: ["tok-123"], now: () => new Date("2026-12-23T10:00:00Z"), hostMemory: 2 ** 40 };
}
const joined = () => ctx.calls.map((c) => c.join(" "));
const hold = (m: HeldMission) => { fake.instances.get("agent-forge")!.get(E1)!.config[MISSION_KEY] = JSON.stringify(m); };
const call = (req: Record<string, unknown>) => handleMission(d, member(E1), JSON.stringify(req));
const refused = (r: unknown, fragment: RegExp) => {
  assert.equal((r as { ok: boolean }).ok, false);
  assert.match((r as { error: string }).error, fragment);
};
const ahead = (n: number): ExecRule => ({ match: "rev-list --count origin/main..agent/T-1.1", stdout: `${n}\n` });

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-no-commit-"));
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

test("the verb carries noCommit as a boolean, and only true is kept", () => {
  assert.deepEqual(parseMissionRequest(JSON.stringify({ op: "done", report: "r", noCommit: true }), "executor", []), { op: "done", report: "r", qa: null, noCommit: true });
  assert.deepEqual(parseMissionRequest(JSON.stringify({ op: "done", report: "r", noCommit: false }), "executor", []), { op: "done", report: "r", qa: null });
  assert.throws(() => parseMissionRequest(JSON.stringify({ op: "done", report: "r", noCommit: "yes" }), "executor", []), /noCommit must be a boolean/);
});

test("without the option, a mission with no commit is still refused", async () => {
  hold(held());
  setup([ahead(0)]);
  refused(await call({ op: "done", report: REPORT }), /nothing committed on agent\/T-1\.1 beyond origin\/main/);
});

test("--no-commit with no commit and a reason is accepted: nothing is copied, the event says so", async () => {
  hold(held());
  setup([ahead(0)]);
  const r = await call({ op: "done", report: REPORT, noCommit: true });
  assert.equal(r.ok, true);
  assert.ok(!joined().some((c) => c.includes("fetch --no-tags src")));
  const e = d.journal.entries().find((x) => x.op === "done");
  assert.equal(e?.outcome, "ok");
  assert.equal(e?.noCommit, true);
  const events = await handleMission(d, member(CONTROL), JSON.stringify({ op: "events", after: 0 })) as unknown as { events: { kind: string; noCommit?: boolean; mission: string }[] };
  assert.deepEqual(events.events.map((x) => [x.kind, x.noCommit, x.mission]), [["done", true, "dev"]]);
});

test("--no-commit without the reason title, or with it empty, is refused", async () => {
  hold(held());
  setup([ahead(0)]);
  for (const report of ["## What was done\nRead the API.\n", "## No commit\n\n## What was done\nx\n", "## No commit\nNothing.\n"]) {
    refused(await call({ op: "done", report, noCommit: true }), /## No commit.*missing or empty/);
  }
  assert.ok(d.journal.entries().every((e) => e.outcome !== "ok"));
});

test("--no-commit with a dirty clone is refused", async () => {
  hold(held());
  setup([ahead(0), { match: `${GIT} -c core.fsmonitor=false`, stdout: " M package-lock.json\n" }]);
  refused(await call({ op: "done", report: REPORT, noCommit: true }), /has uncommitted changes/);
  assert.ok(d.journal.entries().every((e) => e.outcome !== "ok"));
});

test("--no-commit on a branch that carries commits is refused, never published without them", async () => {
  hold(held());
  setup([ahead(2)]);
  refused(await call({ op: "done", report: REPORT, noCommit: true }), /carries commits.*without --no-commit/);
  assert.ok(!joined().some((c) => c.includes("fetch --no-tags src")));
});

test("a fix and a replacement do not have the option", async () => {
  hold(held({ subtask: "T-1.2", branch: "agent/T-1.1" }));
  setup([ahead(0)]);
  refused(await call({ op: "done", report: REPORT, noCommit: true }), /a fix adds its own commit/);
  hold(held({ kind: "rebase" }));
  refused(await call({ op: "done", report: REPORT, noCommit: true }), /only a development mission/);
});
