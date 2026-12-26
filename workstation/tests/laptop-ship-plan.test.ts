import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { ForgeError } from "../../shared/src/system/context.ts";
import { chainFor, notShipped, planTask, resolveBase, type Base } from "../src/services/git/ship-plan.ts";
import { createLayout, git, hybridContext, type Layout } from "../../tests/lib/git-layout.ts";

const C = "agent-acme-widgets";
let layout: Layout;
beforeEach(() => { layout = createLayout(C); });
afterEach(() => layout.cleanup());

// Brings the container's and GitHub's branches into the clone as the fetch does.
function sync() {
  const remotes = git(layout.clone, "remote").split("\n");
  if (!remotes.includes(C)) git(layout.clone, "remote", "add", C, layout.container);
  git(layout.clone, "fetch", "-q", "--prune", C);
  git(layout.clone, "fetch", "-q", "--prune", "origin");
}

const plan = (task: string, base: Base, below?: { prBase: string; merged: boolean }) => {
  sync();
  return planTask(hybridContext(), layout.clone, C, task, base, below);
};
const main: Base = { kind: "branch", branch: "main", assumed: false };
const sha = (ref: string) => git(layout.clone, "rev-parse", ref);
const subjects = (shas: string[]) => shas.map((s) => git(layout.clone, "log", "-1", "--format=%s", s));

test("resolveBase follows the recorded string", () => {
  const tasks = new Set(["a"]);
  const onGithub = (b: string) => b === "feature-x";
  assert.deepEqual(resolveBase(undefined, tasks, onGithub), { kind: "branch", branch: "main", assumed: true });
  assert.deepEqual(resolveBase("", tasks, onGithub), { kind: "branch", branch: "main", assumed: true });
  assert.deepEqual(resolveBase("origin/main", tasks, onGithub), { kind: "branch", branch: "main", assumed: false });
  assert.deepEqual(resolveBase("origin/feature-x", tasks, onGithub), { kind: "branch", branch: "feature-x", assumed: false });
  assert.deepEqual(resolveBase("agent/a", tasks, onGithub), { kind: "task", task: "a" });
  assert.deepEqual(resolveBase("agent/gone", tasks, onGithub), { kind: "branch", branch: "main", assumed: true });
  // The rules apply in order: an unknown agent/<a> falls through to the GitHub rule.
  assert.deepEqual(resolveBase("agent/gone", tasks, (b) => b === "agent/gone"), { kind: "branch", branch: "agent/gone", assumed: false });
  assert.deepEqual(resolveBase("feature-x", tasks, onGithub), { kind: "branch", branch: "feature-x", assumed: false });
  assert.deepEqual(resolveBase("v1.0", tasks, onGithub), { kind: "branch", branch: "main", assumed: true });
  assert.deepEqual(resolveBase("0123abcd", tasks, onGithub), { kind: "branch", branch: "main", assumed: true });
});

test("chainFor lists a chain bottom first", () => {
  const bases = new Map<string, Base>([
    ["c", { kind: "task", task: "b" }],
    ["b", { kind: "task", task: "a" }],
    ["a", main],
  ]);
  assert.deepEqual(chainFor("c", bases), ["a", "b", "c"]);
  assert.deepEqual(chainFor("a", bases), ["a"]);
});

test("chainFor rejects a cycle and names the tasks", () => {
  const bases = new Map<string, Base>([
    ["a", { kind: "task", task: "b" }],
    ["b", { kind: "task", task: "a" }],
  ]);
  assert.throws(() => chainFor("a", bases), /: a -> b -> a$/);
});

test("chainFor names only the tasks of the cycle, not those above it", () => {
  const bases = new Map<string, Base>([
    ["c", { kind: "task", task: "b" }],
    ["b", { kind: "task", task: "a" }],
    ["a", { kind: "task", task: "b" }],
  ]);
  assert.throws(() => chainFor("c", bases), /: b -> a -> b$/);
});

test("the first ship of a task on main replays all its commits onto the merge base", async () => {
  layout.commit(layout.container, "agent/t", "a.txt", "b.txt");
  const p = await plan("t", main);
  assert.equal(p.tip, `refs/remotes/${C}/agent/t`);
  assert.equal(p.limit, "refs/remotes/origin/main");
  assert.equal(p.shipped, false);
  assert.deepEqual(subjects(p.commits), ["add a.txt", "add b.txt"]);
  assert.equal(p.onto, sha("origin/main"));
  assert.equal(p.prBase, "main");
});

test("shipping twice signs only the new commits", async () => {
  layout.commit(layout.container, "agent/t", "a.txt", "b.txt");
  // GitHub holds signed copies of the first two: same patches, another committer.
  const mb = git(layout.container, "rev-parse", "main");
  git(layout.container, "checkout", "-q", "-b", "signed", mb);
  git(layout.container, "-c", "user.name=Maintainer", "-c", "user.email=m@example.com", "cherry-pick", "agent/t~1", "agent/t");
  git(layout.container, "push", "-q", layout.github, "signed:refs/heads/agent/t");
  git(layout.container, "checkout", "-q", "main");
  layout.commit(layout.container, "agent/t", "c.txt");
  const p = await plan("t", main);
  assert.equal(p.shipped, true);
  assert.deepEqual(subjects(p.commits), ["add c.txt"]);
  assert.equal(p.onto, "refs/remotes/origin/agent/t");
});

// Ce clone n'a jamais livré agent/t : il ne peut pas dire si le commit de
// GitHub vient d'un autre ship ou de quelqu'un d'autre. Le plan est une
// réécriture qui le nomme, sans bail ; l'humain voit ce qui serait remplacé.
test("a clone that never shipped the branch: an outside commit on GitHub makes a rewrite that names it", async () => {
  layout.commit(layout.container, "agent/t", "a.txt");
  git(layout.container, "checkout", "-q", "-b", "outside", "main");
  layout.commit(layout.container, "outside", "z.txt");
  git(layout.container, "push", "-q", layout.github, "outside:refs/heads/agent/t");
  const p = await plan("t", main);
  assert.deepEqual([p.shipped, p.rewrite, p.lease], [true, true, null]);
  assert.deepEqual(subjects(p.commits), ["add a.txt"]);
  assert.deepEqual(subjects(p.foreign), ["add z.txt"]);
});

// Livré par ce clone, puis un commit de quelqu'un d'autre sur GitHub : il
// devient le parent, sans réécriture.
test("outside commits on GitHub after this clone's ship become the parent", async () => {
  layout.commit(layout.container, "agent/t", "a.txt");
  pushSignedCopies("agent/t");
  const signed = git(layout.container, "rev-parse", "signed");
  layout.commit(layout.container, "signed", "z.txt");
  publishSigned("t");
  sync();
  git(layout.clone, "update-ref", "refs/forge/shipped/agent/t", signed);
  layout.commit(layout.container, "agent/t", "b.txt");
  const p = await plan("t", main);
  assert.deepEqual([p.shipped, p.rewrite], [true, false]);
  assert.equal(p.onto, "refs/remotes/origin/agent/t");
  assert.deepEqual(subjects(p.commits), ["add b.txt"]);
});

test("a stacked task excludes the commits of the task below", async () => {
  layout.commit(layout.container, "agent/a", "a.txt");
  git(layout.container, "branch", "agent/b", "agent/a");
  layout.commit(layout.container, "agent/b", "b.txt");
  const p = await plan("b", { kind: "task", task: "a" });
  assert.equal(p.limit, `refs/remotes/${C}/agent/a`);
  assert.deepEqual(subjects(p.commits), ["add b.txt"]);
  // agent/a is not on GitHub yet: onto is a name the caller makes exist.
  assert.equal(p.onto, "refs/remotes/origin/agent/a");
  assert.equal(p.prBase, "agent/a");
  assert.equal(p.shipped, false);
});

test("a stacked task over a merged task targets the merged task's base", async () => {
  layout.commit(layout.container, "agent/a", "a.txt");
  git(layout.container, "branch", "agent/b", "agent/a");
  layout.commit(layout.container, "agent/b", "b.txt");
  const p = await plan("b", { kind: "task", task: "a" }, { prBase: "main", merged: true });
  assert.equal(p.onto, "refs/remotes/origin/main");
  assert.equal(p.prBase, "main");
  assert.deepEqual(subjects(p.commits), ["add b.txt"]);
});

test("a merge commit among the commits is rejected", async () => {
  layout.commit(layout.container, "agent/t", "a.txt");
  layout.commit(layout.container, "side", "s.txt");
  git(layout.container, "checkout", "-q", "agent/t");
  git(layout.container, "merge", "-q", "--no-ff", "-m", "merge side", "side");
  git(layout.container, "checkout", "-q", "main");
  await assert.rejects(plan("t", main), (e: unknown) => e instanceof ForgeError && /merge commit/.test(e.message));
});

// Creates `signed` on main with signed copies (another committer) of `refs`;
// publishSigned pushes it to GitHub as agent/<task> and returns to main.
function pushSignedCopies(...refs: string[]) {
  git(layout.container, "checkout", "-q", "-b", "signed", "main");
  git(layout.container, "-c", "user.name=Maintainer", "-c", "user.email=m@example.com", "cherry-pick", ...refs);
}
const publishSigned = (task: string) => {
  git(layout.container, "push", "-q", layout.github, `signed:refs/heads/agent/${task}`);
  git(layout.container, "checkout", "-q", "main");
};

test("signed copies, then an outside commit on GitHub: only the new commit is replayed", async () => {
  layout.commit(layout.container, "agent/t", "a.txt", "b.txt");
  pushSignedCopies("agent/t~1", "agent/t");
  // Ce que ce clone a livré : les copies signées, avant le commit de dehors.
  const signed = git(layout.container, "rev-parse", "signed");
  git(layout.container, "checkout", "-q", "signed");
  layout.commit(layout.container, "signed", "z.txt");
  publishSigned("t");
  sync();
  git(layout.clone, "update-ref", "refs/forge/shipped/agent/t", signed);
  layout.commit(layout.container, "agent/t", "c.txt");
  const p = await plan("t", main);
  assert.deepEqual(subjects(p.commits), ["add c.txt"]);
  assert.equal(p.onto, "refs/remotes/origin/agent/t");
});

test("an Update branch merge on GitHub is not a merge commit of the agent", async () => {
  layout.commit(layout.container, "agent/t", "a.txt", "b.txt");
  pushSignedCopies("agent/t~1", "agent/t");
  layout.commit(layout.container, "newer", "n.txt");
  git(layout.container, "checkout", "-q", "main");
  git(layout.container, "merge", "-q", "--ff-only", "newer");
  git(layout.container, "push", "-q", layout.github, "main");
  git(layout.container, "checkout", "-q", "signed");
  git(layout.container, "merge", "-q", "--no-ff", "-m", "Update branch", "main");
  publishSigned("t");
  layout.commit(layout.container, "agent/t", "c.txt");
  const p = await plan("t", main);
  assert.deepEqual(subjects(p.commits), ["add c.txt"]);
  assert.equal(p.onto, "refs/remotes/origin/agent/t");
});

test("after a squash merge, the first ship goes onto the branch and replays cleanly", async () => {
  layout.commit(layout.container, "agent/t", "a.txt");
  // The PR was squash-merged into main and its branch deleted.
  git(layout.container, "checkout", "-q", "main");
  git(layout.container, "merge", "-q", "--squash", "agent/t");
  git(layout.container, "commit", "-q", "-m", "squash t");
  git(layout.container, "push", "-q", layout.github, "main");
  // The agent then edits the same file.
  layout.commit(layout.container, "agent/t", "a.txt");
  const p = await plan("t", main);
  assert.equal(p.shipped, false);
  assert.equal(p.onto, "refs/remotes/origin/main");
  assert.deepEqual(subjects(p.commits), ["add a.txt"]);
  git(layout.clone, "checkout", "-q", "--detach", p.onto);
  git(layout.clone, "cherry-pick", ...p.commits);
});

test("tags in the clone named like the refs the plan reads change nothing", async () => {
  const hidden = layout.commit(layout.container, "agent/t", "hidden.txt");
  layout.commit(layout.container, "agent/t", "visible.txt");
  sync();
  // git's short-name lookup takes refs/tags/<name> before refs/remotes/<name>.
  for (const name of ["origin/main", "origin/agent/t", `${C}/agent/t`]) git(layout.clone, "tag", name, hidden);
  const p = await planTask(hybridContext(), layout.clone, C, "t", main);
  assert.equal(p.tip, `refs/remotes/${C}/agent/t`);
  assert.equal(p.limit, "refs/remotes/origin/main");
  assert.equal(p.shipped, false);
  assert.deepEqual(subjects(p.commits), ["add hidden.txt", "add visible.txt"]);
  assert.equal(p.onto, sha("refs/remotes/origin/main"));
});

test("a stacked task's refs are the remote-tracking ones, whatever the tags", async () => {
  layout.commit(layout.container, "agent/a", "a.txt");
  git(layout.container, "branch", "agent/b", "agent/a");
  layout.commit(layout.container, "agent/b", "b.txt");
  sync();
  git(layout.clone, "tag", `${C}/agent/a`, "refs/remotes/origin/main");
  const p = await planTask(hybridContext(), layout.clone, C, "b", { kind: "task", task: "a" });
  assert.equal(p.limit, `refs/remotes/${C}/agent/a`);
  assert.equal(p.onto, "refs/remotes/origin/agent/a");
  assert.deepEqual(subjects(p.commits), ["add b.txt"]);
});

test("a tag named after a full ref that does not exist does not stand in for it", async () => {
  layout.commit(layout.container, "agent/t", "a.txt");
  const other = layout.commit(layout.container, "side", "z.txt");
  sync();
  // On a first ship refs/remotes/origin/agent/t is missing: rev-parse would try refs/tags/refs/remotes/….
  git(layout.clone, "tag", "refs/remotes/origin/agent/t", other);
  const p = await planTask(hybridContext(), layout.clone, C, "t", main);
  assert.equal(p.shipped, false);
  assert.deepEqual(subjects(p.commits), ["add a.txt"]);
  assert.equal(p.onto, sha("refs/remotes/origin/main"));
});

test("notShipped counts a merged task's commits GitHub has no copy of", async () => {
  layout.commit(layout.container, "agent/t", "a.txt");
  // Its branch kept, with a signed copy of the first commit.
  pushSignedCopies("agent/t");
  publishSigned("t");
  layout.commit(layout.container, "agent/t", "b.txt");
  sync();
  assert.equal(await notShipped(hybridContext(), layout.clone, C, "t", main), 1);
  // Its branch deleted: what counts is main, which holds neither commit.
  git(layout.github, "update-ref", "-d", "refs/heads/agent/t");
  sync();
  assert.equal(await notShipped(hybridContext(), layout.clone, C, "t", main), 2);
  // A base gone from GitHub: it cannot be told.
  assert.equal(await notShipped(hybridContext(), layout.clone, C, "t", { kind: "branch", branch: "gone", assumed: false }), null);
});

test("a base that is gone from GitHub is reported by task and branch", async () => {
  layout.commit(layout.container, "agent/t", "a.txt");
  await assert.rejects(
    plan("t", { kind: "branch", branch: "feature-x", assumed: false }),
    /base feature-x is gone from GitHub/,
  );
});

// T-60.2. La pile livrée, puis replacée par l'équipe sur un socle qui a avancé.
// Ce que ce clone a livré est enregistré : bail. `moveBase` fait avancer main
// sur GitHub ; `restack` rejoue la branche de l'équipe dessus.
function shipFirst(task: string, file: string) {
  layout.commit(layout.container, `agent/${task}`, file);
  pushSignedCopies(`agent/${task}`);
  const signed = git(layout.container, "rev-parse", "signed");
  publishSigned(task);
  sync();
  git(layout.clone, "update-ref", `refs/forge/shipped/agent/${task}`, signed);
}
function moveBase(file: string) {
  layout.commit(layout.container, "newer", file);
  git(layout.container, "checkout", "-q", "main");
  git(layout.container, "merge", "-q", "--ff-only", "newer");
  git(layout.container, "push", "-q", layout.github, "main");
}
const restack = (branch: string, onto: string) => {
  git(layout.container, "checkout", "-q", branch);
  git(layout.container, "rebase", "-q", onto);
  git(layout.container, "checkout", "-q", "main");
};

// Règle 3, raisons 4 et 6 (T-49) : mêmes changements, socle qui a bougé.
test("a first branch replaced on a moved base, with identical changes, is a rewrite under a lease", async () => {
  shipFirst("t", "a.txt");
  moveBase("n.txt");
  restack("agent/t", "main");
  const p = await plan("t", main);
  assert.deepEqual([p.shipped, p.rewrite], [true, true]);
  assert.deepEqual(subjects(p.commits), ["add a.txt"]);
  assert.equal(p.onto, sha("origin/main"));
  assert.equal(p.lease, sha("origin/agent/t"));
});

test("a first branch replaced on a moved base is a rewrite that names the commits of someone else", async () => {
  shipFirst("t", "a.txt");
  git(layout.container, "checkout", "-q", "signed");
  layout.commit(layout.container, "signed", "z.txt");
  publishSigned("t");
  moveBase("n.txt");
  restack("agent/t", "main");
  const p = await plan("t", main);
  assert.deepEqual([p.rewrite, p.lease], [true, null]);
  assert.ok(subjects(p.foreign).includes("add z.txt"));
});

// Raison 3 : une branche qui n'a pas à bouger ne bouge pas.
test("a first branch whose base did not move is not rewritten, though main moved on", async () => {
  shipFirst("t", "a.txt");
  moveBase("n.txt");
  const p = await plan("t", main);
  assert.deepEqual([p.rewrite, p.commits], [false, []]);
});

test("the branch above a replaced first branch is replayed onto the new first branch", async () => {
  shipFirst("a", "a.txt");
  git(layout.container, "branch", "agent/b", "agent/a");
  layout.commit(layout.container, "agent/b", "b.txt");
  git(layout.container, "branch", "-q", "-D", "signed");
  git(layout.container, "checkout", "-q", "-b", "signed", "refs/heads/agent/a");
  git(layout.container, "-c", "user.name=Maintainer", "-c", "user.email=m@example.com", "cherry-pick", "agent/b");
  const signedB = git(layout.container, "rev-parse", "signed");
  publishSigned("b");
  moveBase("n.txt");
  restack("agent/a", "main");
  restack("agent/b", "agent/a");
  sync();
  git(layout.clone, "update-ref", "refs/forge/shipped/agent/b", signedB);
  const first = await planTask(hybridContext(), layout.clone, C, "a", main);
  assert.equal(first.rewrite, true);
  const second = await planTask(hybridContext(), layout.clone, C, "b", { kind: "task", task: "a" },
    { prBase: "agent/a", merged: false, changes: first.commits.length > 0 || first.rewrite });
  assert.deepEqual([second.rewrite, second.onto], [true, "refs/remotes/origin/agent/a"]);
});

// T-60.2, revue point 2 : la pull request du bas est fusionnée (squash), la première
// branche vivante a une base de genre `task` avec `below.merged`.
function liveAboveSquashed() {
  layout.commit(layout.container, "agent/l", "a.txt");
  git(layout.container, "branch", "agent/b", "agent/l");
  layout.commit(layout.container, "agent/b", "b.txt");
  git(layout.container, "checkout", "-q", "main");
  git(layout.container, "merge", "-q", "--squash", "agent/l");
  git(layout.container, "commit", "-q", "-m", "squash l");
  git(layout.container, "push", "-q", layout.github, "main");
  // b shipped onto the main that holds the squash.
  git(layout.container, "checkout", "-q", "-b", "signed", "main");
  git(layout.container, "-c", "user.name=Maintainer", "-c", "user.email=m@example.com", "cherry-pick", "agent/b");
  const signed = git(layout.container, "rev-parse", "signed");
  publishSigned("b");
  sync();
  git(layout.clone, "update-ref", "refs/forge/shipped/agent/b", signed);
}
const underMerged = { prBase: "main", merged: true };
const onLow: Base = { kind: "task", task: "l" };

test("a first live branch above a merged one, replaced on a moved base with identical changes, is a rewrite onto the base", async () => {
  liveAboveSquashed();
  const oldL = git(layout.container, "rev-parse", "agent/l");
  moveBase("n.txt");
  restack("agent/l", "main");
  git(layout.container, "rebase", "-q", "--onto", "agent/l", oldL, "agent/b");
  git(layout.container, "checkout", "-q", "main");
  const p = await plan("b", onLow, underMerged);
  assert.deepEqual([p.rewrite, p.onto, p.prBase], [true, "refs/remotes/origin/main", "main"]);
  assert.equal(p.lease, sha("origin/agent/b"));
});

test("a first live branch above a merged one whose base did not move is not rewritten, though main moved on", async () => {
  liveAboveSquashed();
  moveBase("n.txt");
  const p = await plan("b", onLow, underMerged);
  assert.deepEqual([p.rewrite, p.commits], [false, []]);
});

// T-60.2, revue de l'humain, second tour, point 5 : la pull request du bas est fusionnée par un
// commit de fusion (pas un squash), et l'équipe a replacé la pile sur un socle qui n'est pas
// dans main. GitHub a alors les commits d'origine de la branche du bas, qui ne sont pas sous la pile.
function liveAboveMergeCommit() {
  layout.commit(layout.container, "agent/l", "a.txt");
  git(layout.container, "branch", "agent/b", "agent/l");
  layout.commit(layout.container, "agent/b", "b.txt");
  git(layout.container, "checkout", "-q", "main");
  git(layout.container, "merge", "-q", "--no-ff", "-m", "merge l", "agent/l");
  git(layout.container, "push", "-q", layout.github, "main");
  git(layout.container, "checkout", "-q", "-b", "signed", "main");
  git(layout.container, "-c", "user.name=Maintainer", "-c", "user.email=m@example.com", "cherry-pick", "agent/b");
  const signed = git(layout.container, "rev-parse", "signed");
  publishSigned("b");
  sync();
  git(layout.clone, "update-ref", "refs/forge/shipped/agent/b", signed);
}

test("a first live branch above a branch merged by a merge commit, replaced by the team, is a rewrite onto the base", async () => {
  git(layout.container, "branch", "newer", "main");
  liveAboveMergeCommit();
  layout.commit(layout.container, "newer", "n.txt");
  const oldL = git(layout.container, "rev-parse", "agent/l");
  restack("agent/l", "newer");
  git(layout.container, "rebase", "-q", "--onto", "agent/l", oldL, "agent/b");
  git(layout.container, "checkout", "-q", "main");
  const p = await plan("b", onLow, underMerged);
  assert.deepEqual([p.rewrite, p.onto, p.prBase], [true, "refs/remotes/origin/main", "main"]);
});

test("a first live branch above a branch merged by a merge commit, not replaced, is not rewritten", async () => {
  liveAboveMergeCommit();
  const p = await plan("b", onLow, underMerged);
  assert.deepEqual([p.rewrite, p.commits], [false, []]);
});

// Règle 4 : le refus indécis. planTask lève avant d'avoir un plan ; ship appelle planTask avant toute
// signature ou envoi (commands/git/ship.ts), donc rien n'en sort. GitHub a la branche du haut sur un commit de fusion de la branche du bas, mais la
// branche du bas de l'équipe n'a plus de point commun avec elle : forge ne peut dire ni « replacée » ni
// « pas replacée ».
test("a first live branch above a branch merged by a merge commit, whose team base shares no history with it, is refused as undecided", async () => {
  // GitHub merged the signed tip of l (a single-parent commit, on the merge's second parent); b was shipped on it.
  layout.commit(layout.container, "agent/l", "a.txt");
  git(layout.container, "branch", "agent/b", "agent/l");
  layout.commit(layout.container, "agent/b", "b.txt");
  git(layout.container, "checkout", "-q", "-b", "signed", "main");
  git(layout.container, "-c", "user.name=Maintainer", "-c", "user.email=m@example.com", "cherry-pick", "agent/l");
  const signedL = git(layout.container, "rev-parse", "signed");
  git(layout.container, "-c", "user.name=Maintainer", "-c", "user.email=m@example.com", "cherry-pick", "agent/b");
  const signedB = git(layout.container, "rev-parse", "signed");
  git(layout.container, "checkout", "-q", "main");
  git(layout.container, "merge", "-q", "--no-ff", "-m", "merge l", signedL);
  git(layout.container, "push", "-q", layout.github, "main");
  git(layout.container, "push", "-q", layout.github, "signed:refs/heads/agent/b");
  sync();
  git(layout.clone, "update-ref", "refs/forge/shipped/agent/b", signedB);
  git(layout.container, "checkout", "-q", "--orphan", "unrelated");
  git(layout.container, "commit", "-q", "--allow-empty", "-m", "unrelated base");
  git(layout.container, "branch", "-f", "agent/l", "unrelated");
  git(layout.container, "checkout", "-q", "main");
  await assert.rejects(plan("b", onLow, underMerged), (e: unknown) =>
    e instanceof ForgeError && e.message.includes("cannot tell whether the team replaced it"));
});

// T-104 (règles 4 et 6) : le bas de la pile est fusionné dans main (commit de fusion), d'autres fusions
// arrivent ensuite sur main, et le reste de la pile est replacé sur cette main. Les commits et les fusions de
// main ne sont pas ceux de la sous-tâche : seuls ses commits propres sont rejoués, sans refus.
function mainMergesMore() {
  for (const n of ["x", "y"]) {
    git(layout.container, "checkout", "-q", "-b", `side-${n}`, "main");
    layout.commit(layout.container, `side-${n}`, `${n}.txt`);
    git(layout.container, "checkout", "-q", "main");
    git(layout.container, "merge", "-q", "--no-ff", "-m", `merge ${n}`, `side-${n}`);
  }
  git(layout.container, "push", "-q", layout.github, "main");
}
function rebaseOnMain(branch: string, oldBelow: string) {
  git(layout.container, "rebase", "-q", "--onto", "main", oldBelow, branch);
  git(layout.container, "checkout", "-q", "main");
}

test("above a merged bottom, replaced on a main that merged more, only the task's own commits are replayed", async () => {
  layout.commit(layout.container, "agent/l", "a.txt");
  git(layout.container, "branch", "agent/b", "agent/l");
  layout.commit(layout.container, "agent/b", "b.txt");
  const oldL = git(layout.container, "rev-parse", "agent/l");
  git(layout.container, "checkout", "-q", "main");
  git(layout.container, "merge", "-q", "--no-ff", "-m", "merge l", "agent/l");
  mainMergesMore();
  rebaseOnMain("agent/b", oldL);
  const p = await plan("b", onLow, underMerged);
  assert.deepEqual([p.shipped, p.rewrite, subjects(p.commits)], [false, false, ["add b.txt"]]);
  assert.equal(p.onto, "refs/remotes/origin/main");
});

test("the same, delivered before (re-ship): only the task's own commits, no refusal", async () => {
  liveAboveMergeCommit();
  const oldL = git(layout.container, "rev-parse", "agent/l");
  mainMergesMore();
  rebaseOnMain("agent/b", oldL);
  const p = await plan("b", onLow, underMerged);
  assert.equal(p.shipped, true);
  assert.deepEqual(subjects(p.commits), ["add b.txt"]);
  assert.equal(p.commits.length, 1);
});

test("above a merged bottom on a moved main, a merge commit of the task itself is still refused", async () => {
  layout.commit(layout.container, "agent/l", "a.txt");
  git(layout.container, "branch", "agent/b", "agent/l");
  layout.commit(layout.container, "agent/b", "b.txt");
  const oldL = git(layout.container, "rev-parse", "agent/l");
  git(layout.container, "checkout", "-q", "main");
  git(layout.container, "merge", "-q", "--no-ff", "-m", "merge l", "agent/l");
  mainMergesMore();
  rebaseOnMain("agent/b", oldL);
  git(layout.container, "checkout", "-q", "-b", "own-side", "agent/b");
  layout.commit(layout.container, "own-side", "o.txt");
  git(layout.container, "checkout", "-q", "agent/b");
  git(layout.container, "merge", "-q", "--no-ff", "-m", "own merge", "own-side");
  git(layout.container, "checkout", "-q", "main");
  await assert.rejects(plan("b", onLow, underMerged), (e: unknown) => e instanceof ForgeError && /merge commit/.test(e.message));
});
