import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../shared/src/system/context.ts";
import { branchRecord, recordBranch } from "../src/services/git/branch-records.ts";
import { splitBranch } from "../src/services/git/split-branch.ts";
import { repoTeamMirror } from "../src/services/project/project.ts";

// T-154.3 : l'hôte sépare les commits par-dessus la pile sur la branche de la sous-tâche de résolution. Vrai git (règle 1 : la
// branche d'un agent ne bouge que par ce que l'orchestrateur demande, et seulement au sommet de la pile).
const REPO = "r";
let root: string;
let work: string;
const saved = { mirrors: process.env.FORGE_MIRRORS, data: process.env.XDG_DATA_HOME };
const ctx = createContext();
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Dev One", GIT_AUTHOR_EMAIL: "dev@example.test", GIT_COMMITTER_NAME: "Bot", GIT_COMMITTER_EMAIL: "bot@example.test" };
const g = (...args: string[]): string => execFileSync("git", args, { cwd: work, env: ENV, encoding: "utf8" }).trim();
const mirrorGit = (...args: string[]): string => execFileSync("git", [`--git-dir=${repoTeamMirror(REPO)}`, ...args], { env: ENV, encoding: "utf8" }).trim();
const commit = (file: string, msg: string): string => {
  writeFileSync(join(work, file), `${msg}\n`);
  g("add", "-A");
  g("commit", "-q", "-m", msg);
  return g("rev-parse", "HEAD");
};
let own: string;
let tip: string;

before(() => {
  root = mkdtempSync(join(tmpdir(), "forge-split-"));
  process.env.FORGE_MIRRORS = join(root, "mirrors");
  process.env.XDG_DATA_HOME = join(root, "data");
  mkdirSync(process.env.FORGE_MIRRORS, { recursive: true });
  work = join(root, "work");
  mkdirSync(work);
  g("init", "-q", "-b", "main");
  g("config", "commit.gpgsign", "false");
  execFileSync("git", ["init", "-q", "--bare", repoTeamMirror(REPO)], { env: ENV });
  commit("a", "base");
  own = commit("b", "feat: replayed");
  commit("c", "fix: on top 1");
  tip = commit("d", "fix: on top 2");
  g("push", "-q", repoTeamMirror(REPO), `${tip}:refs/heads/agent/T-1.1`);
  recordBranch({ branch: "agent/T-1.1", repository: REPO, ticket: "T-1", subtask: "T-1.1", base: "origin/main", executor: null });
});
after(() => {
  rmSync(root, { recursive: true, force: true });
  for (const [k, v] of [["FORGE_MIRRORS", saved.mirrors], ["XDG_DATA_HOME", saved.data]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
const query = (over: Partial<Parameters<typeof splitBranch>[1]> = {}) => ({
  repository: REPO, branch: "agent/T-1.1", record: branchRecord(REPO, "agent/T-1.1")!, to: "agent/T-1.2", onTop: 2, above: null, ...over,
});

test("a branch that has another one on it is not split", async () => {
  await assert.rejects(splitBranch(ctx, query({ above: "agent/T-1.3" })), /stands on it/);
  assert.equal(mirrorGit("rev-parse", "refs/heads/agent/T-1.1"), tip);
});

test("a count that is not the commits on top, or a branch that is not there, is refused and moves nothing", async () => {
  await assert.rejects(splitBranch(ctx, query({ onTop: 0 })), /1 to 100/);
  await assert.rejects(splitBranch(ctx, query({ branch: "agent/T-9.9" })), /not in the team mirror/);
  await assert.rejects(splitBranch(ctx, query({ onTop: 50 })), /plain line/);
  assert.equal(mirrorGit("rev-parse", "refs/heads/agent/T-1.1"), tip);
  assert.equal(mirrorGit("for-each-ref", "refs/heads/agent/T-1.2"), "");
});

test("the commits on top move to the new branch, the replayed branch keeps the replayed ones, the record stands on it; asked again, nothing more", async () => {
  const out = await splitBranch(ctx, query());
  assert.equal(out.kept, own);
  assert.equal(out.tip, tip);
  assert.equal(mirrorGit("rev-parse", "refs/heads/agent/T-1.1"), own);
  assert.equal(mirrorGit("rev-parse", "refs/heads/agent/T-1.2"), tip);
  assert.deepEqual([branchRecord(REPO, "agent/T-1.2")?.base, branchRecord(REPO, "agent/T-1.2")?.builtOn, branchRecord(REPO, "agent/T-1.2")?.ticket], ["agent/T-1.1", own, "T-1"]);
  const again = await splitBranch(ctx, query());
  assert.equal(again.already, true);
  assert.equal(mirrorGit("rev-parse", "refs/heads/agent/T-1.1"), own);
});

test("a target branch that already holds something else is never overwritten", async () => {
  g("push", "-q", repoTeamMirror(REPO), `${own}:refs/heads/agent/T-1.5`);
  await assert.rejects(splitBranch(ctx, query({ to: "agent/T-1.5", onTop: 1 })), /already exists/);
  assert.equal(mirrorGit("rev-parse", "refs/heads/agent/T-1.5"), own);
});
