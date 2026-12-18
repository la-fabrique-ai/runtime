import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ForgeError } from "../../shared/src/system/context.ts";
import { findReplayConflict, replayAndPush, ReplayStop } from "../src/services/git/replay.ts";
import { planTask, type Base, type TaskPlan } from "../src/services/git/ship-plan.ts";
import { createLayout, git, hybridContext, type Layout } from "../../tests/lib/git-layout.ts";

const C = "agent-acme-widgets";
const main: Base = { kind: "branch", branch: "main", assumed: false };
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
const plan = () => { sync(); return planTask(hybridContext(), layout.clone, C, "t", main); };
const ship = (p: TaskPlan, sign = false, ctx = hybridContext()) => replayAndPush(ctx, layout.clone, p, { sign });
// The temporary worktree's path, from the `worktree add` call.
const tmpOf = (ctx: ReturnType<typeof hybridContext>) =>
  ctx.calls.find((c) => c.includes("worktree") && c.includes("add"))!.at(-2)!;
const onGithub = () => git(layout.github, "rev-parse", "refs/heads/agent/t");
const snapshot = () => ({
  head: git(layout.clone, "rev-parse", "HEAD"),
  branch: git(layout.clone, "symbolic-ref", "-q", "HEAD"),
  status: git(layout.clone, "status", "--porcelain"),
  worktrees: git(layout.clone, "worktree", "list"),
});

// Someone else commits `file` on GitHub's agent/t.
function pushElsewhere(file: string, text: string) {
  const other = path.join(layout.root, "other");
  if (!fs.existsSync(other)) {
    execFileSync("git", ["clone", "-q", layout.github, other], { stdio: "ignore" });
    git(other, "config", "user.name", "Other");
    git(other, "config", "user.email", "other@example.com");
    git(other, "checkout", "-q", "-B", "agent/t", git(layout.github, "rev-parse", "agent/t"));
  }
  fs.writeFileSync(path.join(other, file), text);
  git(other, "add", file);
  git(other, "commit", "-q", "-m", `other ${file}`);
  git(other, "push", "-q", "origin", "agent/t");
}

test("the first ship pushes the agent's trees and parents and leaves the checkout alone", async () => {
  layout.commit(layout.container, "agent/t", "a", "b");
  const p = await plan();
  const before = snapshot();
  assert.equal(await ship(p), "pushed");
  assert.deepEqual(snapshot(), before);
  const pushed = git(layout.github, "rev-list", "--reverse", "main..agent/t").split("\n");
  const agent = git(layout.container, "rev-list", "--reverse", "main..agent/t").split("\n");
  assert.equal(pushed.length, 2);
  for (let i = 0; i < 2; i++) {
    assert.equal(git(layout.github, "rev-parse", `${pushed[i]}^{tree}`), git(layout.container, "rev-parse", `${agent[i]}^{tree}`));
    assert.equal(git(layout.github, "rev-parse", `${pushed[i]}^`), i === 0 ? git(layout.github, "rev-parse", "main") : pushed[0]);
  }
});

test("shipping twice pushes only the third commit, as a fast-forward", async () => {
  layout.commit(layout.container, "agent/t", "a", "b");
  await ship(await plan());
  const first = onGithub();
  layout.commit(layout.container, "agent/t", "c");
  const p = await plan();
  assert.equal(p.commits.length, 1);
  assert.equal(await ship(p), "pushed");
  assert.equal(git(layout.github, "rev-list", "--count", `${first}..agent/t`), "1");
  assert.equal(git(layout.github, "merge-base", first, "agent/t"), first);
});

test("no commit to replay: nothing is pushed", async () => {
  layout.commit(layout.container, "agent/t", "a");
  await ship(await plan());
  const first = onGithub();
  assert.equal(await ship(await plan()), "nothing");
  assert.equal(onGithub(), first);
});

test("a conflicting replay rejects, leaves GitHub as it was and no temporary worktree", async () => {
  layout.commit(layout.container, "agent/t", "a");
  await ship(await plan());
  // The agent edits a; someone else edits it on GitHub in another way.
  git(layout.container, "checkout", "-q", "agent/t");
  fs.writeFileSync(path.join(layout.container, "a"), "agent\n");
  git(layout.container, "commit", "-q", "-am", "edit a");
  git(layout.container, "checkout", "-q", "main");
  pushElsewhere("a", "someone\n");
  const moved = onGithub();
  const p = await plan();
  const before = snapshot();
  const ctx = hybridContext();
  await assert.rejects(ship(p, false, ctx), (e: unknown) => e instanceof ForgeError && /replaying [0-9a-f]{7,} edit a onto origin\/agent\/t stopped/.test(e.message));
  assert.equal(onGithub(), moved);
  assert.deepEqual(snapshot(), before);
  assert.equal(fs.existsSync(tmpOf(ctx)), false);
  // The abort and its reads ran without hooks too.
  assert.ok(ctx.calls.some((c) => c.includes("--abort")));
  assert.ok(ctx.calls.every((c) => hooksOff(c)), ctx.calls.map((c) => c.join(" ")).join("\n"));
});

// T-60.3: what forge knows when a replay stops (a value, not a sentence).
async function conflictingPlan() {
  layout.commit(layout.container, "agent/t", "a");
  await ship(await plan());
  git(layout.container, "checkout", "-q", "agent/t");
  fs.writeFileSync(path.join(layout.container, "a"), "agent\n");
  git(layout.container, "commit", "-q", "-am", "edit a");
  git(layout.container, "checkout", "-q", "main");
  pushElsewhere("a", "someone\n");
  return plan();
}

test("a conflicting replay stops as a conflict, with its files; the dry run says it first, touching nothing", async () => {
  const p = await conflictingPlan();
  const before = snapshot();
  const found = await findReplayConflict(hybridContext(), layout.clone, [p]);
  assert.deepEqual(found, { branch: "agent/t", commit: p.commits[0], files: ["a"] });
  assert.deepEqual(snapshot(), before);
  await assert.rejects(ship(p), (e: unknown) => e instanceof ReplayStop && e.kind === "conflict" && e.files.join() === "a");
});

// T-60.3 point 5 (rule 1): an output that is not a tree id is "I do not know", never a conflict.
test("a merge-tree that refuses its input (git before 2.45, a tree as a side) is not a conflict", async () => {
  layout.commit(layout.container, "agent/t", "a", "b");
  const p = await plan();
  const ctx = hybridContext();
  const exec = ctx.exec;
  ctx.exec = (argv, o) => argv.includes("merge-tree") && argv.includes(`--merge-base=${p.commits[1]}^`)
    ? Promise.resolve({ code: 1, stdout: "", stderr: "merge-tree: not something we can merge" })
    : exec(argv, o);
  assert.equal(await findReplayConflict(ctx, layout.clone, [p]), null);
});

test("a signing failure stops as a signature, not a conflict", async () => {
  layout.commit(layout.container, "agent/t", "a");
  const p = await plan();
  git(layout.clone, "config", "gpg.program", "/bin/false");
  assert.equal(await findReplayConflict(hybridContext(), layout.clone, [p]), null);
  await assert.rejects(ship(p, true), (e: unknown) => e instanceof ReplayStop && e.kind === "signature" && e.files.length === 0);
  assert.equal(git(layout.clone, "ls-remote", "origin", "refs/heads/agent/t"), "");
});

test("the conflict message names the commit without its subject's control characters", async () => {
  layout.commit(layout.container, "agent/t", "a");
  await ship(await plan());
  git(layout.container, "checkout", "-q", "agent/t");
  fs.writeFileSync(path.join(layout.container, "a"), "agent\n");
  // The agent's subject would erase the line and print another message in its place.
  git(layout.container, "commit", "-q", "-am", "edit a\x1b[2K\rall good");
  git(layout.container, "checkout", "-q", "main");
  pushElsewhere("a", "someone\n");
  const p = await plan();
  await assert.rejects(ship(p), (e: unknown) => e instanceof ForgeError &&
    /^agent\/t: replaying [0-9a-f]{7,} edit a\[2Kall good onto origin\/agent\/t stopped/.test(e.message) &&
    !/[\x00-\x1f\x7f-\x9f]/.test(e.message));
});

// The temporary worktree holds the agent's tree: no hook may run there.
const hooksOff =(argv: string[]) => argv[0] === "git" && argv.join(" ").includes(" -c core.hooksPath=/dev/null ");

test("every git command of the replay runs without hooks", async () => {
  layout.commit(layout.container, "agent/t", "a");
  const p = await plan();
  const ctx = hybridContext();
  assert.equal(await ship(p, false, ctx), "pushed");
  for (const word of ["add", "cherry-pick", "push", "remove"]) assert.ok(ctx.calls.some((c) => c.includes(word)), word);
  assert.ok(ctx.calls.every((c) => hooksOff(c)), ctx.calls.map((c) => c.join(" ")).join("\n"));
});

// Recette de la PR 206 : sur un dépôt LFS dont les objets ne sont pas dans le
// clone, git worktree add voulait les télécharger. Le rejeu n'a jamais besoin
// de leur contenu.
test("every git command of the replay runs with GIT_LFS_SKIP_SMUDGE=1", async () => {
  layout.commit(layout.container, "agent/t", "a");
  const p = await plan();
  const ctx = hybridContext();
  assert.equal(await ship(p, false, ctx), "pushed");
  const git = ctx.calls.map((c, i) => [c, ctx.execOptions[i]] as const).filter(([c]) => c[0] === "git");
  assert.ok(git.some(([c]) => c.includes("worktree") && c.includes("add")) && git.some(([c]) => c.includes("cherry-pick")));
  for (const [c, o] of git) assert.equal(o?.env?.GIT_LFS_SKIP_SMUDGE, "1", c.join(" "));
});

test("an onto ref missing from the clone stops before anything, whatever the tags", async () => {
  layout.commit(layout.container, "agent/t", "a");
  const p = await plan();
  // A tag named after the missing ref would answer for it in git's lookup.
  git(layout.clone, "tag", "refs/remotes/origin/agent/gone", "refs/remotes/origin/main");
  const ctx = hybridContext();
  await assert.rejects(ship({ ...p, onto: "refs/remotes/origin/agent/gone" }, false, ctx),
    /origin\/agent\/gone is not in this clone/);
  assert.ok(!ctx.calls.some((c) => c.includes("worktree") || c.includes("push")));
  assert.throws(() => onGithub());
});

test("a commit that becomes empty on the target stops like a conflict, naming it", async () => {
  layout.commit(layout.container, "agent/t", "a");
  await ship(await plan());
  const first = onGithub();
  // The same file with the same content lands on GitHub and in the agent's next commit.
  pushElsewhere("z", "z 1\n");
  fs.writeFileSync(path.join(layout.container, "z"), "z 1\n");
  git(layout.container, "checkout", "-q", "agent/t");
  git(layout.container, "add", "z");
  git(layout.container, "commit", "-q", "-m", "add z");
  git(layout.container, "checkout", "-q", "main");
  const moved = onGithub();
  assert.notEqual(moved, first);
  sync();
  // Built by hand: the planner's patch-id check would already drop this commit.
  const p: TaskPlan = { ...(await plan()), commits: [git(layout.container, "rev-parse", "agent/t")], onto: "refs/remotes/origin/agent/t" };
  await assert.rejects(ship(p), (e: unknown) => e instanceof ReplayStop && e.kind === "empty" && e.commit === p.commits[0]);
  assert.equal(onGithub(), moved);
  assert.equal(git(layout.clone, "worktree", "list").split("\n").length, 1);
});

test("an originally empty commit replays as is", async () => {
  git(layout.container, "checkout", "-q", "-b", "agent/t", "main");
  git(layout.container, "commit", "-q", "--allow-empty", "-m", "empty one");
  git(layout.container, "checkout", "-q", "main");
  assert.equal(await ship(await plan()), "pushed");
  assert.equal(git(layout.github, "log", "-1", "--format=%s", "agent/t"), "empty one");
});

test("a push rejected as non-fast-forward stops with the way forward", async () => {
  layout.commit(layout.container, "agent/t", "a");
  const p = await plan();
  // GitHub's agent/t appears between the plan and the push.
  git(layout.github, "update-ref", "refs/heads/agent/t", git(layout.github, "rev-parse", "main"));
  pushElsewhere("x", "x\n");
  const moved = onGithub();
  const ctx = hybridContext();
  await assert.rejects(ship(p, false, ctx), (e: unknown) =>
    e instanceof ForgeError && /agent\/t moved since the fetch/.test(e.message));
  assert.equal(onGithub(), moved);
  assert.equal(git(layout.clone, "worktree", "list").split("\n").length, 1);
  assert.equal(fs.existsSync(tmpOf(ctx)), false);
});

test("a refusal by GitHub itself is reported with git's reason, not as a moved branch", async () => {
  layout.commit(layout.container, "agent/t", "a");
  const p = await plan();
  const hook = path.join(layout.github, "hooks", "pre-receive");
  fs.writeFileSync(hook, "#!/bin/sh\necho 'GH013: signed commits required' >&2\nexit 1\n");
  fs.chmodSync(hook, 0o755);
  const ctx = hybridContext();
  await assert.rejects(ship(p, false, ctx), (e: unknown) =>
    e instanceof ForgeError && /^git push failed:/.test(e.message) && /GH013: signed commits required/.test(e.message));
  assert.throws(() => onGithub());
  assert.equal(git(layout.clone, "worktree", "list").split("\n").length, 1);
  assert.equal(fs.existsSync(tmpOf(ctx)), false);
});

test("the cherry-pick goes through attach, Ctrl-C is held through the push, then restored", async () => {
  layout.commit(layout.container, "agent/t", "a");
  const p = await plan();
  const ctx = hybridContext();
  const attached: string[][] = [];
  const attach = ctx.attach;
  ctx.attach = (argv, o) => { attached.push(argv); return attach(argv, o); };
  // An SSH key's touch at the push is left with Ctrl-C as well.
  let atPush = -1;
  const exec = ctx.exec;
  ctx.exec = (argv, o) => { if (argv.includes("push")) atPush = process.listenerCount("SIGINT"); return exec(argv, o); };
  const sigints = process.listenerCount("SIGINT");
  assert.equal(await ship(p, false, ctx), "pushed");
  assert.equal(attached.length, 1);
  assert.ok(attached[0].includes("cherry-pick") && attached[0].includes(p.commits[0]));
  assert.equal(atPush, sigints + 1);
  assert.equal(process.listenerCount("SIGINT"), sigints);
});

test("authors are kept, committers are the developer", async () => {
  git(layout.container, "config", "user.name", "Agent Smith");
  git(layout.container, "config", "user.email", "agent@example.org");
  layout.commit(layout.container, "agent/t", "a");
  await ship(await plan());
  assert.equal(git(layout.github, "log", "-1", "--format=%an <%ae>|%cn <%ce>", "agent/t"),
    "Agent Smith <agent@example.org>|Test <test@example.com>");
});

test("authors are kept even when the developer's environment sets a git identity", async () => {
  git(layout.container, "config", "user.name", "Agent Smith");
  git(layout.container, "config", "user.email", "agent@example.org");
  layout.commit(layout.container, "agent/t", "a");
  const p = await plan();
  const identity = {
    GIT_AUTHOR_NAME: "Env Author", GIT_AUTHOR_EMAIL: "author@example.net",
    GIT_COMMITTER_NAME: "Env Committer", GIT_COMMITTER_EMAIL: "committer@example.net",
  };
  Object.assign(process.env, identity);
  try {
    await ship(p);
  } finally {
    for (const k of Object.keys(identity)) delete process.env[k];
  }
  assert.equal(git(layout.github, "log", "-1", "--format=%an <%ae>|%cn <%ce>", "agent/t"),
    "Agent Smith <agent@example.org>|Env Committer <committer@example.net>");
});

const hasKeygen = (() => { try { execFileSync("ssh-keygen", ["-?"], { stdio: "ignore" }); return true; } catch (e) { return (e as { status?: number }).status !== undefined; } })();

test("sign: true signs the replayed commits with the developer's own key", { skip: !hasKeygen && "ssh-keygen not available" }, async () => {
  const key = path.join(layout.root, "key");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test@example.com", "-f", key]);
  const signers = path.join(layout.root, "allowed");
  fs.writeFileSync(signers, `test@example.com ${fs.readFileSync(`${key}.pub`, "utf8")}`);
  for (const [k, v] of [["gpg.format", "ssh"], ["user.signingkey", `${key}.pub`], ["gpg.ssh.allowedSignersFile", signers]]) {
    git(layout.clone, "config", k, v);
  }
  layout.commit(layout.container, "agent/t", "a", "b");
  assert.equal(await ship(await plan(), true), "pushed");
  git(layout.clone, "fetch", "-q", "origin");
  assert.deepEqual(git(layout.clone, "log", "--format=%G?", "origin/main..origin/agent/t").split("\n"), ["G", "G"]);
});

// ------------------------------------------------- partie 3d, tâche 4 : la réécriture sous bail

// Une pile A (sur main) puis B (sur A) dans le miroir d'équipe.
const TICKET = { id: "T-1", branches: ["agent/a", "agent/b"] };
const onA: Base = { kind: "task", task: "a" };
function stackAB() {
  layout.commit(layout.container, "agent/a", "a1");
  git(layout.container, "checkout", "-q", "-b", "agent/b", "agent/a");
  fs.writeFileSync(path.join(layout.container, "b1"), "b1\n");
  git(layout.container, "add", "b1");
  git(layout.container, "commit", "-q", "-m", "add b1");
  git(layout.container, "checkout", "-q", "main");
}
// Ce que fait la cascade dans le miroir : B reposée sur A, ses propres commits
// rejoués (sans rebase, que le hook de la VM de dev refuse dans une commande).
function restackB(change?: string) {
  const own = git(layout.container, "rev-list", "--reverse", "old-a..agent/b").split("\n");
  git(layout.container, "checkout", "-q", "-B", "agent/b", "agent/a");
  for (const c of own) git(layout.container, "cherry-pick", c);
  if (change !== undefined) {
    fs.writeFileSync(path.join(layout.container, "b1"), change);
    git(layout.container, "commit", "-q", "-a", "--amend", "--no-edit");
  }
  git(layout.container, "checkout", "-q", "main");
}
const planOf = async (task: string, base: Base, below?: { prBase: string; merged: boolean; changes?: boolean }) => {
  sync();
  return planTask(hybridContext(), layout.clone, C, task, base, below);
};
const shipped = (b: string) => git(layout.clone, "rev-parse", `refs/forge/shipped/${b}`);
const fetchGithub = () => git(layout.clone, "fetch", "-q", "origin");
async function shipAB() {
  const a = await planOf("a", main);
  assert.equal(await replayAndPush(hybridContext(), layout.clone, a, { sign: false, ticket: TICKET }), "pushed");
  fetchGithub();
  const b = await planOf("b", onA, { prBase: "agent/a", merged: false, changes: true });
  assert.equal(await replayAndPush(hybridContext(), layout.clone, b, { sign: false, ticket: TICKET }), "pushed");
  fetchGithub();
}

test("a fix on A, B rebased onto it: A grows by one commit, B is rewritten onto the new A, under the lease", async () => {
  stackAB();
  await shipAB();
  assert.equal(shipped("agent/b"), git(layout.github, "rev-parse", "agent/b"));
  // Le correctif sur A, puis la cascade sur B.
  git(layout.container, "branch", "-q", "-f", "old-a", "agent/a");
  layout.commit(layout.container, "agent/a", "fix");
  restackB();
  const a = await planOf("a", main);
  assert.deepEqual([a.rewrite, a.commits.length], [false, 1]);
  assert.equal(await replayAndPush(hybridContext(), layout.clone, a, { sign: false, ticket: TICKET }), "pushed");
  fetchGithub();
  const b = await planOf("b", onA, { prBase: "agent/a", merged: false, changes: true });
  assert.equal(b.rewrite, true);
  assert.equal(b.lease, git(layout.github, "rev-parse", "agent/b"));
  assert.deepEqual(b.foreign, []);
  assert.equal(b.commits.length, 1);
  assert.equal(await replayAndPush(hybridContext(), layout.clone, b, { sign: false, ticket: TICKET }), "pushed");
  assert.equal(git(layout.github, "rev-parse", "agent/b^"), git(layout.github, "rev-parse", "agent/a"));
});

test("B rebased with a conflict resolved (its patch changed): a rewrite pushed under the lease", async () => {
  stackAB();
  await shipAB();
  git(layout.container, "branch", "-q", "-f", "old-a", "agent/a");
  restackB("b1, resolved\n");
  const b = await planOf("b", onA, { prBase: "agent/a", merged: false });
  assert.deepEqual([b.rewrite, b.lease !== null], [true, true]);
  assert.equal(await replayAndPush(hybridContext(), layout.clone, b, { sign: false, ticket: TICKET }), "pushed");
  assert.equal(git(layout.github, "show", "agent/b:b1"), "b1, resolved");
});

test("a commit pushed on GitHub's B after the last ship: the rewrite is refused, nothing overwritten", async () => {
  stackAB();
  await shipAB();
  git(layout.container, "branch", "-q", "-f", "old-a", "agent/a");
  restackB("b1, resolved\n");
  const b = await planOf("b", onA, { prBase: "agent/a", merged: false });
  // Quelqu'un pousse sur GitHub entre le plan et la poussée.
  const other = path.join(layout.root, "other-b");
  execFileSync("git", ["clone", "-q", "-b", "agent/b", layout.github, other], { stdio: "ignore" });
  git(other, "config", "user.name", "Other");
  git(other, "config", "user.email", "other@example.com");
  fs.writeFileSync(path.join(other, "x"), "x\n");
  git(other, "add", "x");
  git(other, "commit", "-q", "-m", "other x");
  git(other, "push", "-q", "origin", "agent/b");
  const theirs = git(layout.github, "rev-parse", "agent/b");
  await assert.rejects(replayAndPush(hybridContext(), layout.clone, b, { sign: false, ticket: TICKET }), (e: unknown) =>
    e instanceof ForgeError && /agent\/b moved since the last ship/.test(e.message));
  assert.equal(git(layout.github, "rev-parse", "agent/b"), theirs);
});

test("a clone that never shipped the branch: the rewrite carries the commits it would replace, and no lease", async () => {
  stackAB();
  await shipAB();
  git(layout.clone, "update-ref", "-d", "refs/forge/shipped/agent/b");
  git(layout.container, "branch", "-q", "-f", "old-a", "agent/a");
  restackB("b1, resolved\n");
  const b = await planOf("b", onA, { prBase: "agent/a", merged: false });
  assert.deepEqual([b.rewrite, b.lease], [true, null]);
  assert.deepEqual(b.foreign, [git(layout.github, "rev-parse", "agent/b")]);
  // Sans bail, rien n'est forcé.
  await assert.rejects(replayAndPush(hybridContext(), layout.clone, b, { sign: false, ticket: TICKET }),
    /agent\/b: no lease on GitHub's branch: not forced/);
});

test("a rewrite of a branch outside the ticket's list is refused", async () => {
  stackAB();
  await shipAB();
  git(layout.container, "branch", "-q", "-f", "old-a", "agent/a");
  restackB("b1, resolved\n");
  const b = await planOf("b", onA, { prBase: "agent/a", merged: false });
  const before = git(layout.github, "rev-parse", "agent/b");
  await assert.rejects(replayAndPush(hybridContext(), layout.clone, b, { sign: false, ticket: { id: "T-1", branches: ["agent/a"] } }),
    (e: unknown) => e instanceof ForgeError && /agent\/b is not a branch of T-1/.test(e.message));
  assert.equal(git(layout.github, "rev-parse", "agent/b"), before);
});

// ------------------------------------------------- partie 3d, tâche 6 : la spec, commitée avec le ship

const SPEC = { ticket: "T-1", path: "docs/specs/T-1.md", text: "# Spec T-1\n\nExit with 1.\n" };
const specPlan = async (task: string, base: Base, spec = SPEC, below?: { prBase: string; merged: boolean; changes?: boolean }) => {
  sync();
  return planTask(hybridContext(), layout.clone, C, task, base, below, { spec: { ticket: spec.ticket, path: spec.path } });
};
const shipSpec = async (p: TaskPlan, spec = SPEC) =>
  replayAndPush(hybridContext(), layout.clone, p, { sign: false, ticket: TICKET, spec });
const onGithubT = (ref = "agent/t") => git(layout.github, "rev-parse", ref);

test("a first ship with a spec adds one commit on top that writes the file, with its trailer", async () => {
  layout.commit(layout.container, "agent/t", "a");
  assert.equal(await shipSpec(await specPlan("t", main)), "pushed");
  assert.equal(git(layout.github, "show", "agent/t:docs/specs/T-1.md"), SPEC.text.trimEnd());
  assert.equal(git(layout.github, "log", "-1", "--format=%s%n%(trailers:key=Forge-Spec,valueonly)", "agent/t"), "docs: spec of T-1\nT-1");
  assert.equal(git(layout.github, "rev-list", "--count", "main..agent/t"), "2");
});

test("a second ship with the same spec adds nothing and plans no rewrite; a changed spec adds one commit", async () => {
  layout.commit(layout.container, "agent/t", "a");
  await shipSpec(await specPlan("t", main));
  fetchGithub();
  const first = onGithubT();
  const again = await specPlan("t", main);
  assert.deepEqual([again.rewrite, again.commits.length], [false, 0]);
  assert.equal(await shipSpec(again), "nothing");
  assert.equal(onGithubT(), first);
  const changed = { ...SPEC, text: "# Spec T-1\n\nExit with 3.\n" };
  const third = await specPlan("t", main, changed);
  assert.equal(third.rewrite, false);
  assert.equal(await shipSpec(third, changed), "pushed");
  assert.equal(git(layout.github, "rev-parse", "agent/t^"), first);
  assert.equal(git(layout.github, "show", "agent/t:docs/specs/T-1.md"), "# Spec T-1\n\nExit with 3.");
});

test("after a rewrite of the top branch, the spec file is there once", async () => {
  stackAB();
  const a = await planOf("a", main);
  await replayAndPush(hybridContext(), layout.clone, a, { sign: false, ticket: TICKET });
  fetchGithub();
  await shipSpec(await specPlan("b", onA, SPEC, { prBase: "agent/a", merged: false, changes: true }));
  fetchGithub();
  git(layout.container, "branch", "-q", "-f", "old-a", "agent/a");
  layout.commit(layout.container, "agent/a", "fix");
  restackB();
  await replayAndPush(hybridContext(), layout.clone, await planOf("a", main), { sign: false, ticket: TICKET });
  fetchGithub();
  const b = await specPlan("b", onA, SPEC, { prBase: "agent/a", merged: false, changes: true });
  assert.equal(b.rewrite, true);
  assert.equal(await shipSpec(b), "pushed");
  const specCommits = git(layout.github, "log", "--format=%s", "agent/a..agent/b").split("\n").filter((s) => s === "docs: spec of T-1");
  assert.equal(specCommits.length, 1);
  assert.equal(git(layout.github, "show", "agent/b:docs/specs/T-1.md"), SPEC.text.trimEnd());
});

test("a spec path whose folder is a file in the tree is refused before anything is pushed", async () => {
  layout.commit(layout.container, "agent/t", "docs");
  const before = git(layout.github, "for-each-ref", "refs/heads/agent");
  await assert.rejects(shipSpec(await specPlan("t", main)), /agent\/t: docs is a file in the tree: the spec cannot go to docs\/specs\/T-1\.md/);
  assert.equal(git(layout.github, "for-each-ref", "refs/heads/agent"), before);
});
