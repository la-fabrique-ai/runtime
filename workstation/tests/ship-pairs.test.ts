import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { replayAndPush } from "../src/services/git/replay.ts";
import { pairsOf } from "../src/services/git/pairs.ts";
import { notShipped, planTask, type Base } from "../src/services/git/ship-plan.ts";
import { createLayout, git, hybridContext, type Layout } from "../../tests/lib/git-layout.ts";

// Real git: which signed commit replaces which commit of the team is read from trees and positions, never
// from a memory of the last run. The shipped commits have other ids than the team's (another committer date).
const C = "agent-acme-widgets";
const main: Base = { kind: "branch", branch: "main", assumed: false };
let layout: Layout;
beforeEach(() => { layout = createLayout(C); });
afterEach(() => layout.cleanup());

function sync() {
  const remotes = git(layout.clone, "remote").split("\n");
  if (!remotes.includes(C)) git(layout.clone, "remote", "add", C, layout.container);
  git(layout.clone, "fetch", "-q", "--prune", C);
  git(layout.clone, "fetch", "-q", "--prune", "origin");
}
const plan = () => { sync(); return planTask(hybridContext(), layout.clone, C, "t", main); };
async function shipLater() {
  const p = await plan();
  process.env.GIT_COMMITTER_DATE = "2031-01-01T00:00:00Z";
  try { await replayAndPush(hybridContext(), layout.clone, p, { sign: false }); } finally { delete process.env.GIT_COMMITTER_DATE; }
}
const ids = (repo: string, ref: string) => git(repo, "rev-list", "--reverse", `main..${ref}`).split("\n");

test("a shipped branch gives its commits and the signed ones, two by two, in order", async () => {
  layout.commit(layout.container, "agent/t", "a", "b");
  await shipLater();
  const r = await pairsOf(hybridContext(), layout.clone, await plan());
  assert.equal(r.kind, "pairs");
  if (r.kind !== "pairs") return;
  const team = ids(layout.container, "agent/t"), signed = ids(layout.github, "agent/t");
  assert.notDeepEqual(team, signed);
  assert.deepEqual(r.pairs, [[team[0], signed[0]], [team[1], signed[1]]]);
});

test("a commit GitHub has after the paired ones (forge's spec, someone else's) is never paired", async () => {
  layout.commit(layout.container, "agent/t", "a");
  await shipLater();
  git(layout.clone, "checkout", "-q", "-B", "tmp", "origin/agent/t");
  layout.commit(layout.clone, "tmp", "extra");
  git(layout.clone, "push", "-q", "origin", "tmp:agent/t");
  git(layout.clone, "checkout", "-q", "main");
  const r = await pairsOf(hybridContext(), layout.clone, await plan());
  assert.equal(r.kind === "pairs" && r.pairs.length, 1);
});

test("a pair whose trees differ is not sent, and says which", async () => {
  layout.commit(layout.container, "agent/t", "a");
  await shipLater();
  // GitHub's commit now carries another content than the team's.
  const mainTree = git(layout.github, "rev-parse", "main^{tree}");
  const forged = execFileSync("git", ["-C", layout.github, "commit-tree", mainTree, "-p", git(layout.github, "rev-parse", "main"), "-m", "add a"], {
    encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.com" } }).trim();
  git(layout.github, "update-ref", "refs/heads/agent/t", forged);
  const r = await pairsOf(hybridContext(), layout.clone, await plan());
  assert.equal(r.kind, "unmatched");
  assert.match((r as { why: string }).why, /different trees/);
});

test("a branch whose commits are already GitHub's own is aligned: nothing to take back", async () => {
  layout.commit(layout.container, "agent/t", "a");
  git(layout.container, "push", "-q", layout.github, "agent/t");
  const r = await pairsOf(hybridContext(), layout.clone, await plan());
  assert.equal(r.kind, "aligned");
});

test("the team aligned on GitHub's commits, the bottom merged by a merge commit: the top is not rewritten, and the bottom is merged", async () => {
  layout.commit(layout.container, "agent/a", "a.txt");
  git(layout.container, "branch", "agent/b", "agent/a");
  layout.commit(layout.container, "agent/b", "b.txt");
  // Aligned: GitHub's branches are the team's, commit for commit.
  git(layout.container, "push", "-q", layout.github, "agent/a", "agent/b");
  // The bottom is merged by a merge commit, and main moves on.
  git(layout.clone, "fetch", "-q", "origin");
  git(layout.clone, "checkout", "-q", "-B", "m", "origin/main");
  layout.commit(layout.clone, "other", "o.txt");
  git(layout.clone, "checkout", "-q", "m");
  git(layout.clone, "merge", "-q", "--no-ff", "-m", "Merge a", "origin/agent/a");
  git(layout.clone, "merge", "-q", "--no-ff", "-m", "Merge other", "other");
  git(layout.clone, "push", "-q", "origin", "m:main");
  sync();
  const p = await planTask(hybridContext(), layout.clone, C, "b", { kind: "task", task: "a" }, { prBase: "main", merged: true });
  assert.equal(p.rewrite, false);
  assert.deepEqual(p.commits, []);
  assert.equal(await notShipped(hybridContext(), layout.clone, C, "a", main), 0);
});
