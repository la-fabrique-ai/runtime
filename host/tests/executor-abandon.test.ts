import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { home, project, useHome } from "../../tests/lib/control-fixture.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { answerLine } from "../src/workstation-api/server.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";

// executor.branch and executor.abandon (T-19.2): the way out of an assignment refused because the clone's branch
// has commits the team mirror does not have. The gesture is irreversible: only the tip the human was shown moves.
useHome();

const E1 = "agent-executor-1";
const BRANCH = "agent/T-1.1";
const TIP = "a".repeat(40);
const TEAM = "b".repeat(40);
const OTHER = "c".repeat(40);
const params = { executor: E1, repository: "web", branch: BRANCH };

const MARK = `refs/forge/replacing/${BRANCH}`;
// A clone on its branch, three commits ahead of the team mirror, one behind, clean.
const clone = (over: ExecRule[] = []): ExecRule[] => [
  ...over,
  { match: `rev-parse --verify --quiet refs/heads/${BRANCH}`, stdout: `${TIP}\n` },
  { match: `rev-parse --verify --quiet refs/remotes/team/${BRANCH}`, stdout: `${TEAM}\n` },
  { match: `rev-parse --verify --quiet ${MARK}`, code: 1 },
  { match: `rev-list --count ${TEAM}..${TIP}`, stdout: "3\n" },
  { match: `rev-list --count ${TIP}..${TEAM}`, stdout: "1\n" },
  { match: "symbolic-ref --short HEAD", stdout: `${BRANCH}\n` },
  { match: "status --porcelain", stdout: "" },
];

function setup(rules: ExecRule[], mission?: object) {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", E1, { status: "Running", config: { "user.forge.role": "executor", ...(mission ? { "user.forge.mission": JSON.stringify(mission) } : {}) } });
  return project(fake, rules);
}
const call = async (f: ReturnType<typeof setup>, verb: string, p: object) => JSON.parse(await answerLine(f.ctx, JSON.stringify({ v: 1, verb, params: p }),
  { handlers: HANDLERS, project: () => loadConfig(configPath()).project, commit: () => null }));
const joined = (f: ReturnType<typeof setup>) => f.ctx.calls.map((c) => c.join(" "));
const writes = (f: ReturnType<typeof setup>) => joined(f).filter((c) => / (update-ref|switch|rebase|reset) /.test(c));
const journal = () => readFileSync(join(home, ".local", "share", "agent-forge", "api", "journal.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

test("executor.branch says what the clone carries and changes nothing", async () => {
  const f = setup(clone());
  const a = await call(f, "executor.branch", params);
  assert.deepEqual([a.ok, a.data.tip, a.data.commits, a.data.behind, a.data.onBranch, a.data.dirty, a.data.marked, a.data.held], [true, TIP, 3, 1, true, 0, false, null], JSON.stringify(a));
  assert.deepEqual(writes(f), []);
});

test("executor.abandon moves the branch onto the team mirror, only from the tip that was shown, and is journaled", async () => {
  const f = setup(clone([{ match: `rev-parse --verify --quiet ${MARK}`, stdout: `${OTHER}\n` }]));
  const a = await call(f, "executor.abandon", { ...params, tip: TIP });
  assert.deepEqual([a.ok, a.data.abandoned, a.data.tip], [true, 3, TIP], JSON.stringify(a));
  const w = writes(f).map((c) => c.slice(c.indexOf(" git -C ") + 5).replace(/^-C \S+ (-c \S+ )*(--no-optional-locks )?/, ""));
  // Off the branch, then the branch moves with the tip as its expected old value, then the marks go.
  assert.deepEqual(w.map((c) => c.split(" ").slice(0, 3).join(" ")), [
    "rebase --abort", `switch --detach ${TEAM}`, `update-ref refs/heads/${BRANCH} ${TEAM}`, `update-ref -d ${MARK}`, `update-ref -d refs/forge/published/${BRANCH}`,
  ].map((c) => c.split(" ").slice(0, 3).join(" ")));
  assert.ok(joined(f).some((c) => c.endsWith(`update-ref refs/heads/${BRANCH} ${TEAM} ${TIP}`)), joined(f).join("\n"));
  assert.deepEqual(journal().map((l) => [l.id, l.caller, l.op, l.to, l.outcome]), [[0, "human", "abandon", E1, "ok"]]);
});

test("a branch that moved since it was shown is stale: nothing is dropped", async () => {
  const f = setup(clone());
  const a = await call(f, "executor.abandon", { ...params, tip: OTHER });
  assert.equal(a.error?.code, "stale", JSON.stringify(a));
  assert.deepEqual(writes(f), []);
  assert.deepEqual(journal().map((l) => [l.op, l.outcome]), [["abandon", "refused"]]);
});

test("an executor that holds a mission, a dirty clone, or no commit beyond the mirror: refused, nothing dropped", async () => {
  const held = { kind: "dev", ticket: "T-1", subtask: "T-1.1", repository: "web", branch: BRANCH, base: "origin/main" };
  const f = setup(clone(), held);
  assert.equal((await call(f, "executor.abandon", { ...params, tip: TIP })).error?.code, "refused");
  assert.deepEqual(writes(f), []);
  const dirty = setup(clone([{ match: "status --porcelain", stdout: " M src/a.ts\n" }]));
  assert.equal((await call(dirty, "executor.abandon", { ...params, tip: TIP })).error?.code, "refused");
  assert.ok(!joined(dirty).some((c) => c.includes("update-ref") || c.includes(" switch ")), joined(dirty).join("\n"));
  const none = setup(clone([{ match: `rev-list --count ${TEAM}..${TIP}`, stdout: "0\n" }]));
  assert.equal((await call(none, "executor.abandon", { ...params, tip: TIP })).error?.code, "refused");
  assert.deepEqual(writes(none), []);
});

test("a branch the team mirror never had is not abandoned (an assign resumes it as it is); the params are strict", async () => {
  const f = setup(clone([{ match: `rev-parse --verify --quiet refs/remotes/team/${BRANCH}`, code: 1 }]));
  assert.equal((await call(f, "executor.abandon", { ...params, tip: TIP })).error?.code, "refused");
  assert.deepEqual(writes(f), []);
  for (const bad of [{ branch: "main" }, { branch: "agent/--force" }, { branch: "agent/a..b" }, { executor: "agent-control" }, { tip: "HEAD" }]) {
    assert.equal((await call(f, "executor.abandon", { ...params, tip: TIP, ...bad })).error?.code, "usage", JSON.stringify(bad));
  }
});
