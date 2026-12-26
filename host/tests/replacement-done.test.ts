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
import type { ReplacementCheck, ReplacementQuery } from "../src/services/git/replay-check.ts";
import { recordBranch, setBuiltOn } from "../src/services/git/branch-records.ts";
import { CONTROL, executorName, projectMembers } from "../src/services/project/project.ts";
import { ForgeError } from "../../shared/src/system/context.ts";
import type { HeldMission } from "../../shared/src/container-api/missions.ts";

// T-154 : la fin d'une mission de replacement vue de l'API de l'hôte. Le contrôle des commits (replay-check.test.ts) est
// remplacé ici par une réponse donnée : ce qui se prouve est l'enchaînement (règles 1 et 2) : un refus ne laisse rien
// dans le miroir d'équipe, une fin sans commit par-dessus est acceptée et garde son compte rendu, l'agent n'atteint rien
// d'autre que la branche de sa mission.
const cfg = parseConfig("/c.json", {
  limits: { memory: "64MiB" },
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/tickets" } },
});
const E1 = executorName(1);
const member = (name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;
const held = (over: Partial<HeldMission> = {}): HeldMission => ({
  kind: "rebase", ticket: "T-1", subtask: "T-1.2", repository: "web", branch: "agent/T-1.2", base: "agent/T-1.1", ...over,
});
const CANDIDATE = "c".repeat(40);
const OLD = "d".repeat(40);
const BASE_TIP = "b".repeat(40);
const REPORT = "## What was done\nResolved a conflict in a.ts.\n";

let home: string;
let fake: FakeIncus;
let d: ApiDeps;
let ctx: FakeContext;
let queries: ReplacementQuery[];

function setup(check: (q: ReplacementQuery) => Promise<ReplacementCheck>, rules: ExecRule[] = []): void {
  forgetCloneStates(E1);
  queries = [];
  ctx = fakeContext({
    incus: fake,
    rules: [
      ...rules,
      { match: "rev-list --count", stdout: "2\n" },
      { match: "rev-parse --verify --quiet refs/forge/candidate/agent/T-1.2", stdout: `${CANDIDATE}\n` },
    ],
  });
  d = {
    ctx, cfg, journal: Journal.open(join(home, "api", "journal.jsonl")), secrets: [], now: () => new Date("2026-12-24T10:00:00Z"), hostMemory: 2 ** 40,
    replacementCheck: async (_c, q) => { queries.push(q); return check(q); },
  };
}
const tips = (over: Record<string, string>): ExecRule[] =>
  Object.entries(over).map(([ref, sha]) => ({ match: `rev-parse --verify --quiet ${ref}`, stdout: `${sha}\n` }));
const joined = () => ctx.calls.map((c) => c.join(" "));
const hold = (m: HeldMission) => { fake.instances.get("agent-forge")!.get(E1)!.config[MISSION_KEY] = JSON.stringify(m); };
const call = (caller: string, req: Record<string, unknown>) => handleMission(d, member(caller), JSON.stringify(req));
const moved = () => joined().filter((c) => c.includes("--git-dir=") && c.includes("update-ref") && c.includes("refs/heads/agent/T-1.2") && !c.includes(" -d "));
const events = async () => ((await call(CONTROL, { op: "events", after: 0 })) as unknown as { events: Record<string, unknown>[] }).events;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-replacement-done-"));
  process.env.FORGE_HOME = home;
  process.env.XDG_DATA_HOME = join(home, "data");
  process.env.FORGE_WORKSPACES = join(home, "workspaces");
  process.env.FORGE_MIRRORS = join(home, "mirrors");
  mkdirSync(join(home, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(home, ".config", "agent-forge", "claude-token"), "tok-123\n");
  fake = FakeIncus.withRuntime();
  for (const name of [CONTROL, E1]) fake.addInstance("agent-forge", name, { status: "Running" });
  hold(held());
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const k of ["FORGE_HOME", "XDG_DATA_HOME", "FORGE_WORKSPACES", "FORGE_MIRRORS"]) delete process.env[k];
});

test("a replacement the host's check refuses reaches nothing: the team mirror's branch does not move, the waiting ref is dropped, no event", async () => {
  setup(async () => { throw new ForgeError("agent/T-1.2: a replayed commit differs in c.txt"); }, tips({ "refs/heads/agent/T-1.1": BASE_TIP }));
  const r = await call(E1, { op: "done", report: REPORT }) as { ok: boolean; error: string };
  assert.equal(r.ok, false);
  assert.match(r.error, /differs in c\.txt/);
  assert.deepEqual(moved(), []);
  assert.ok(joined().some((c) => c.includes("update-ref -d refs/forge/candidate/agent/T-1.2")), joined().join("\n"));
  assert.ok(!joined().some((c) => c.includes(":refs/heads/agent/T-1.2")), "nothing is copied to the branch itself");
  assert.deepEqual(await events(), []);
});

test("a replacement with nothing on top is accepted, moves the branch to the checked commit, and keeps its report", async () => {
  setup(async () => ({ kind: "checked", replayed: 2, onTop: 0 }), tips({ "refs/heads/agent/T-1.1": BASE_TIP, "refs/heads/agent/T-1.2": OLD }));
  recordBranch({ branch: "agent/T-1.2", repository: "web", ticket: "T-1", subtask: "T-1.2", base: "agent/T-1.1", executor: E1 });
  setBuiltOn("web", "agent/T-1.2", "a".repeat(40));
  assert.equal(((await call(E1, { op: "done", report: REPORT })) as { ok: boolean }).ok, true);
  assert.deepEqual(queries.map((q) => [q.candidate, q.onto, q.oldTip, q.builtOn, q.topAllowed]), [[CANDIDATE, BASE_TIP, OLD, "a".repeat(40), true]]);
  assert.equal(moved().length, 1);
  assert.ok(moved()[0]!.endsWith(`refs/heads/agent/T-1.2 ${CANDIDATE}`), moved()[0]);
  const [e] = await events();
  assert.equal(e!.kind, "done");
  assert.equal(e!.mission, "rebase");
  assert.equal(e!.report, REPORT);
  assert.equal(e!.onTop, 0);
});

test("a commit on top is reported as such; a branch with another one standing on it is not the top", async () => {
  recordBranch({ branch: "agent/T-1.3", repository: "web", ticket: "T-1", subtask: "T-1.3", base: "agent/T-1.2", executor: null });
  setup(async () => ({ kind: "checked", replayed: 1, onTop: 1 }), tips({ "refs/heads/agent/T-1.1": BASE_TIP, "refs/heads/agent/T-1.3": "e".repeat(40) }));
  assert.equal(((await call(E1, { op: "done", report: REPORT })) as { ok: boolean }).ok, true);
  assert.deepEqual(queries.map((q) => [q.topAllowed, q.above]), [[false, "agent/T-1.3"]]);
  assert.equal((await events())[0]!.onTop, 1);
});

test("a branch above that was never published does not make this one a middle branch", async () => {
  recordBranch({ branch: "agent/T-1.3", repository: "web", ticket: "T-1", subtask: "T-1.3", base: "agent/T-1.2", executor: null });
  recordBranch({ branch: "agent/T-2.1", repository: "web", ticket: "T-2", subtask: "T-2.1", base: "agent/T-1.2", executor: null });
  setup(async () => ({ kind: "checked", replayed: 1, onTop: 0 }), [{ match: "refs/heads/agent/T-1.3", code: 1 }, ...tips({ "refs/heads/agent/T-1.1": BASE_TIP })]);
  await call(E1, { op: "done", report: REPORT });
  assert.equal(queries[0]!.topAllowed, true);
});

test("a branch the host could not compare is accepted as before, with no count of commits on top and the reason in its journal line", async () => {
  setup(async () => ({ kind: "unchecked", why: "the branch has no record of the base it was built on" }), tips({ "refs/heads/agent/T-1.1": BASE_TIP }));
  assert.equal(((await call(E1, { op: "done", report: REPORT })) as { ok: boolean }).ok, true);
  assert.equal("onTop" in (await events())[0]!, false);
  assert.match(d.journal.entries().at(-1)!.summary ?? "", /not compared.*no record of the base/);
});

test("done --no-commit stays closed to a replacement, and a replacement with nothing beyond its base is still refused", async () => {
  setup(async () => ({ kind: "checked", replayed: 0, onTop: 0 }));
  const r = await call(E1, { op: "done", report: `${REPORT}\n## No commit\nNothing.\n`, noCommit: true }) as { ok: boolean; error: string };
  assert.equal(r.ok, false);
  assert.match(r.error, /only a development mission ends without a commit/);
  setup(async () => ({ kind: "checked", replayed: 0, onTop: 0 }), [{ match: "rev-list --count", stdout: "0\n" }]);
  assert.match(((await call(E1, { op: "done", report: REPORT })) as { error: string }).error, /nothing committed/);
  assert.deepEqual(queries, []);
});

test("the agent reaches no other pile and creates no sub-task: control verbs are refused, and only its own branch is copied", async () => {
  setup(async () => ({ kind: "checked", replayed: 1, onTop: 0 }), tips({ "refs/heads/agent/T-1.1": BASE_TIP }));
  for (const op of ["assign", "release", "stop", "events", "replace", "align", "stack", "arrived", "overlap", "compare"]) {
    const r = await call(E1, { op, to: E1, after: 0 }) as { ok: boolean; error: string };
    assert.equal(r.ok, false, op);
    assert.match(r.error, /is not a verb of the executor container/, op);
  }
  await call(E1, { op: "done", report: REPORT });
  const fetches = joined().filter((c) => c.includes(" fetch ") && c.includes("src"));
  assert.equal(fetches.length, 1);
  assert.ok(fetches[0]!.endsWith("+refs/heads/agent/T-1.2:refs/forge/candidate/agent/T-1.2"), fetches[0]);
});
