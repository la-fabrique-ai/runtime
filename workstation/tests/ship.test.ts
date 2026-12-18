import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { leftOver } from "../src/commands/git/ship.ts";
import { ForgeError } from "../../shared/src/system/context.ts";
import { cmdFetch, fetchAgents } from "../src/commands/git/fetch.ts";
import { cmdShip } from "../src/commands/git/ship.ts";
import { loadHosts, saveHost } from "../src/services/host/state.ts";
import type { ExecRule, FakeContext } from "../../tests/lib/fake-context.ts";
import { createLayout, git, hybridContext, type Layout } from "../../tests/lib/git-layout.ts";

// The host answers `forge team for-repo` with the team the layout stands for.
const teamContext = (opts: NonNullable<Parameters<typeof hybridContext>[0]> = {}) =>
  hybridContext({ ...opts, rules: [{ match: "'forge-host' 'team' 'for-repo'", stdout: "web\n" },
    { match: "'forge-host' 'team' 'task-base'", stdout: "" }, ...(opts.rules ?? []), { match: "'forge-host' 'team' 'repositories'", stdout: `${JSON.stringify({ version: 1, repositories: [{ name: "web", repo: "acme/widgets", deployKey: false, base: "main" }] })}\n` }] });
// For the tests that are not about the text of the pull requests: the text questions (every new pull request has
// one, spec T-39) are answered "use this text" without taking an answer from the list.
const plainContext = (opts: NonNullable<Parameters<typeof hybridContext>[0]> = {}) => {
  const ctx = teamContext(opts);
  const pick = ctx.prompt.pick.bind(ctx.prompt);
  ctx.prompt.pick = (label, items, initial) =>
    label.startsWith("Text of ") ? (ctx.err_lines.push(`${label}> auto`), Promise.resolve(1)) : pick(label, items, initial);
  return ctx;
};
import { hookScript } from "../../tests/lib/hostile-repo.ts";
import { rpcAnswers } from "../../tests/lib/fake-rpc.ts";

const T = "web";
// The clone's remote for the team.
const C = "forge-web";
const OR = "acme/widgets";
const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
let layout: Layout;

beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-ship-test-"));
  process.env.FORGE_HOME = tmp;
  saveHost({
    name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
    adminKey: "/keys/admin", exposure: "public", done: [],
  });
  layout = createLayout(T, OR);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  fs.rmSync(tmp, { recursive: true, force: true });
  layout.cleanup();
});

const url = (n: number) => `https://github.com/${OR}/pull/${n}`;
const taskBase = (stdout: string): ExecRule => ({ match: `'forge-host' 'team' 'task-base' '${T}'`, stdout });
// gh's answer for the PRs of `branch`; none by default (an unmatched gh call prints nothing).
const prs = (branch: string, ...list: [string, string][]): ExecRule => ({
  match: `gh pr list --repo ${OR} --head ${branch} --state`,
  stdout: JSON.stringify(list.map(([u, state]) => ({ url: u, state }))),
});
// The PR gh creates for `branch` against `base`: any other base gets no URL, and ensurePr fails.
const creates = (base: string, branch: string, u: string): ExecRule => ({
  match: `gh pr create --repo ${OR} --base ${base} --head ${branch} --title`,
  stdout: `Creating pull request for ${branch} into ${base} in ${OR}\n\n${u}\n`,
});

// The developer's forge fetch, before the review.
const fetched = () => fetchAgents(teamContext(), { cwd: layout.clone });
// forge ship <ticket> after the developer's forge fetch and review (the remote exists).
const ship = async (ctx: FakeContext, id = "T-1") => { await fetched(); return shipNow(ctx, id); };
// forge ship alone.
const shipNow = (ctx: FakeContext, id = "T-1") => cmdShip(ctx, id, { cwd: layout.clone, sign: false });

// The host's answer to `forge team ticket T-1`: T-1 in human-review, its stack in web.
const sub = (n: number, text: string, title?: string) => ({ id: `T-1.${n}`, branch: `agent/T-1.${n}`, text, ...(title === undefined ? {} : { title }), pr: null });
const ticket = (over: Record<string, unknown> = {}): ExecRule => {
  const { subtasks = [sub(1, "The API"), sub(2, "The list")], specDir = null, previewed = null, behind, ...rest } = over;
  return {
    match: "'forge-host' 'team' 'ticket' 'T-1'",
    stdout: JSON.stringify({
      id: "T-1", title: "Paginate", status: "human-review",
      stacks: [{ repository: T, base: "origin/main", specDir, subtasks, previewed, ...(behind === undefined ? {} : { behind }) }],
      fixes: 0, unfinished: [], spec: null, answers: null, lastQa: null, ...rest,
    }),
  };
};
// The pull requests sent with `forge team shipped T-1`, on stdin; null when not sent.
const shippedSent = (ctx: FakeContext): string | null => {
  const i = ctx.calls.findIndex((c) => c.join(" ").includes("'forge-host' 'team' 'shipped' 'T-1'"));
  return i < 0 ? null : (ctx.execOptions[i]?.input ?? null);
};
// The signing question names how many commits it covers, so none can be hidden from it.
const signQuestions = (ctx: FakeContext) => ctx.err_lines.filter((l) => l.startsWith("Sign and push "));
const signed = (question: string) => Number(/^Sign and push (\d+) commits?\?/.exec(question)?.[1]);
// No control character (C0, DEL, C1): no escape sequence can rewrite what the terminal shows.
const CONTROL = /[\x00-\x1f\x7f-\x9f]/;
// The list ship prints before its question: per task, its commits to sign, oldest first.
const listed = (ctx: FakeContext) => ctx.out_lines.filter((l) => /^agent\/\S+:$/.test(l) || (l.startsWith("  ") && !l.startsWith("  title: ") && !l.startsWith("  | ")));
const line = (ref: string) => `  ${git(layout.container, "log", "-1", "--format=%h %s", ref)}`;
const onGithub = (branch: string): string | null => {
  try { return git(layout.github, "rev-parse", "-q", "--verify", `refs/heads/${branch}`); } catch { return null; }
};
const pushes = (ctx: FakeContext) => ctx.calls.filter((c) => c[0] === "git" && c.includes("push")).map((c) => c.at(-1)!.split(":")[1]);
const ran = (ctx: FakeContext, word: string) => ctx.calls.some((c) => c.includes(word));
const snapshot = () => ({
  head: git(layout.clone, "rev-parse", "HEAD"),
  branch: git(layout.clone, "symbolic-ref", "-q", "HEAD"),
  status: git(layout.clone, "status", "--porcelain"),
  worktrees: git(layout.clone, "worktree", "list"),
});

// A on main, B on A, C on B, in the container.
function chain(...tasks: [string, ...string[]][]) {
  let below = "main";
  for (const [task, ...files] of tasks) {
    git(layout.container, "branch", `agent/${task}`, below);
    layout.commit(layout.container, `agent/${task}`, ...files);
    below = `agent/${task}`;
  }
}

// Someone else commits `file` on GitHub's `branch`.
function pushElsewhere(branch: string, file: string, text: string) {
  const other = path.join(layout.root, "other");
  if (!fs.existsSync(other)) {
    execFileSync("git", ["clone", "-q", layout.github, other], { stdio: "ignore" });
    git(other, "config", "user.name", "Other");
    git(other, "config", "user.email", "other@example.com");
  }
  git(other, "fetch", "-q", "origin");
  git(other, "checkout", "-q", "-B", branch, `origin/${branch}`);
  fs.writeFileSync(path.join(other, file), text);
  git(other, "add", file);
  git(other, "commit", "-q", "-m", `other ${file}`);
  git(other, "push", "-q", "origin", branch);
}

// The task's PR was squash-merged into main on GitHub, and its branch deleted.
function squashMerged(task: string) {
  git(layout.container, "merge", "-q", "--squash", `agent/${task}`);
  git(layout.container, "commit", "-q", "-m", `squash ${task}`);
  git(layout.container, "push", "-q", "origin", "main");
}

test("gh missing stops before any fetch", async () => {
  const ctx = teamContext({ rules: [{ match: "gh --version", code: 127 }] });
  await assert.rejects(shipNow(ctx, "T-1"), (e: unknown) => e instanceof ForgeError && /install the GitHub CLI/.test(e.message));
  assert.deepEqual(ctx.calls, [["gh", "--version"]]);
});

// T-60.3 point 4 (rule 3): everything is signed before anything is pushed.
test("no push before the last signature, and the second branch goes onto the first one's signed tip", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  const ctx = plainContext({ rules: [ticket(), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2))], answers: [1] });
  assert.equal(await ship(ctx), 0);
  const at = (word: string) => ctx.calls.map((c, i) => (c.includes(word) ? i : -1)).filter((i) => i >= 0);
  const picks = at("cherry-pick"), pushed = at("push");
  assert.equal(picks.length, 2);
  assert.equal(pushed.length, 2);
  assert.ok(picks.at(-1)! < pushed[0], JSON.stringify(ctx.calls));
  // The second branch sits on the commit the first one was pushed at.
  assert.equal(onGithub("agent/T-1.2")!.length, 40);
  assert.equal(git(layout.github, "rev-parse", "agent/T-1.2~1"), git(layout.github, "rev-parse", "agent/T-1.1"));
});

// T-74.2 (rule 3): three times, in order: all signed, all pushed, then the pull requests.
test("no pull request is opened before the last branch is pushed", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  const ctx = plainContext({ rules: [ticket(), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2))], answers: [1] });
  assert.equal(await ship(ctx), 0);
  const at = (word: string) => ctx.calls.map((c, i) => (c.includes(word) ? i : -1)).filter((i) => i >= 0);
  const pushed = at("push"), created = at("create");
  assert.equal(pushed.length, 2);
  assert.equal(created.length, 2);
  assert.ok(pushed.at(-1)! < created[0], JSON.stringify(ctx.calls));
});

test("a push that stops on the second branch opens no pull request, says what left, and a run again pushes only the rest", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  // GitHub refuses the second branch only (a hook of the bare repository), then stops refusing.
  const hook = path.join(layout.github, "hooks", "pre-receive");
  fs.writeFileSync(hook, "#!/bin/sh\nwhile read old new ref; do [ \"$ref\" = refs/heads/agent/T-1.2 ] && exit 1; done\nexit 0\n", { mode: 0o755 });
  const stop = plainContext({ rules: [ticket(), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2))], answers: [1] });
  await assert.rejects(ship(stop), (e: unknown) => e instanceof ForgeError && /Pushed: agent\/T-1\.1\. Not pushed: agent\/T-1\.2\./.test(e.message));
  assert.ok(!ran(stop, "create") && !shippedSent(stop), JSON.stringify(stop.calls));
  assert.notEqual(onGithub("agent/T-1.1"), null);
  assert.equal(onGithub("agent/T-1.2"), null);
  fs.rmSync(hook);
  const again = plainContext({ rules: [ticket(), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2))], answers: [1] });
  assert.equal(await ship(again), 0);
  assert.deepEqual(signQuestions(again).map(signed), [1]);
  assert.deepEqual(pushes(again), ["refs/heads/agent/T-1.2"]);
  assert.ok(again.out_lines.includes("agent/T-1.1: already on GitHub, nothing to sign or push"));
  assert.deepEqual(JSON.parse(shippedSent(again)!), [{ subtask: "T-1.1", url: url(1) }, { subtask: "T-1.2", url: url(2) }]);
});

test("a stop while opening the pull requests leaves every branch pushed, and a run again signs and pushes nothing", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  // Only the first pull request can be created: gh finds no URL for the second.
  const stop = plainContext({ rules: [ticket(), creates("main", "agent/T-1.1", url(1))], answers: [1] });
  await assert.rejects(ship(stop), (e: unknown) => e instanceof ForgeError && /pull requests: agent\/T-1\.1, still to open: agent\/T-1\.2/.test(e.message));
  assert.equal(pushes(stop).length, 2);
  assert.ok(!shippedSent(stop));
  const again = plainContext({ rules: [ticket(), prs("agent/T-1.1", [url(1), "OPEN"]), creates("agent/T-1.1", "agent/T-1.2", url(2))], answers: [1] });
  assert.equal(await ship(again), 0);
  assert.deepEqual(signQuestions(again), []);
  assert.ok(!ran(again, "cherry-pick") && pushes(again).length === 0, JSON.stringify(again.calls));
  assert.deepEqual(JSON.parse(shippedSent(again)!), [{ subtask: "T-1.1", url: url(1) }, { subtask: "T-1.2", url: url(2) }]);
});

test("a signing failure on the first branch leaves GitHub untouched: no push, no pull request", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  git(layout.clone, "config", "gpg.program", "/bin/false");
  const ctx = plainContext({ rules: [ticket()], answers: [1] });
  await fetched();
  await assert.rejects(cmdShip(ctx, "T-1", { cwd: layout.clone, sign: true }), (e: unknown) => e instanceof ForgeError);
  assert.deepEqual(pushes(ctx), []);
  assert.ok(!ran(ctx, "create") && !shippedSent(ctx));
  assert.equal(onGithub("agent/T-1.1"), null);
});

test("a ticket still in qa, or with a sub-task not done, is refused before anything is signed", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  for (const over of [{ status: "qa" }, { unfinished: ["T-1.2"] }]) {
    const ctx = plainContext({ rules: [ticket(over)], answers: [1] });
    await assert.rejects(ship(ctx), (e: unknown) => e instanceof ForgeError && / its stack still moves, nothing shipped$/.test(e.message));
    assert.ok(!ran(ctx, "cherry-pick") && !ran(ctx, "create") && !shippedSent(ctx), JSON.stringify(ctx.calls));
  }
  assert.equal(onGithub("agent/T-1.1"), null);
});

test("a first ship of a stack of two pushes A then B, opens B's PR against agent/A, links them, and marks the ticket shipped", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b1.txt", "b2.txt"]);
  const ctx = plainContext({ rules: [ticket(), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2))], answers: [1] });
  assert.equal(await ship(ctx), 0);
  assert.deepEqual(signQuestions(ctx).map(signed), [3]);
  assert.deepEqual(pushes(ctx), ["refs/heads/agent/T-1.1", "refs/heads/agent/T-1.2"]);
  const gh = (ref: string) => git(layout.github, "rev-parse", ref);
  assert.equal(gh("agent/T-1.1~1"), gh("main"));
  assert.equal(gh("agent/T-1.2~2"), gh("agent/T-1.1"));
  // The stack linked by its pull requests' URLs, never by branch names (the extension would push them).
  assert.ok(ctx.calls.some((c) => c.join(" ") === `gh stack link --base main ${url(1)} ${url(2)}`), JSON.stringify(ctx.calls));
  assert.deepEqual(JSON.parse(shippedSent(ctx)!), [{ subtask: "T-1.1", url: url(1) }, { subtask: "T-1.2", url: url(2) }]);
  // The pull request of a branch with several commits is titled by its sub-task, and says its place.
  const create = ctx.calls.find((c) => c.includes("create") && c.includes("agent/T-1.2"))!;
  assert.equal(create[create.indexOf("--title") + 1], "The list");
  assert.match(create[create.indexOf("--body") + 1], /\n\nTicket T-1, pull request 2 of 2, carrying 1 sub-task\.$/);
});

test("run again with nothing new, it signs nothing, opens nothing, and marks the ticket shipped again", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  assert.equal(await ship(plainContext({ rules: [ticket(), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2))], answers: [1] })), 0);
  const ctx = plainContext({ rules: [ticket({ status: "pr-review" }), prs("agent/T-1.1", [url(1), "OPEN"]), prs("agent/T-1.2", [url(2), "OPEN"])] });
  assert.equal(await ship(ctx), 0);
  assert.deepEqual(signQuestions(ctx), []);
  assert.ok(!ran(ctx, "cherry-pick") && !ran(ctx, "create") && pushes(ctx).length === 0, JSON.stringify(ctx.calls));
  assert.deepEqual(JSON.parse(shippedSent(ctx)!), [{ subtask: "T-1.1", url: url(1) }, { subtask: "T-1.2", url: url(2) }]);
});

test("a forge team shipped that fails leaves exit 1, the branch pushed", async () => {
  chain(["T-1.1", "a.txt"]);
  const ctx = plainContext({ rules: [ticket({ subtasks: [sub(1, "The API")] }), creates("main", "agent/T-1.1", url(1)),
    { match: "'forge-host' 'team' 'shipped' 'T-1'", code: 1, stderr: "T-1 is dev: only a reviewed ticket is shipped\n" }], answers: [1] });
  assert.equal(await ship(ctx), 1);
  assert.equal(git(layout.github, "rev-parse", "agent/T-1.1~1"), git(layout.github, "rev-parse", "main"));
});

test("without the gh-stack extension, the ship goes on without linking the pull requests", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  const ctx = plainContext({ rules: [ticket(), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2)),
    { match: "gh stack --help", code: 1 }], answers: [1] });
  assert.equal(await ship(ctx), 0);
  assert.ok(!ran(ctx, "link"));
  assert.ok(shippedSent(ctx));
});

test("a sub-task's text holding an escape sequence reaches gh without it", async () => {
  chain(["T-1.1", "a.txt", "b.txt"]);
  const ctx = plainContext({ rules: [ticket({ subtasks: [sub(1, "Paginate\u001b]0;pwned\u0007 the list")] }), creates("main", "agent/T-1.1", url(1))], answers: [1] });
  assert.equal(await ship(ctx), 0);
  const create = ctx.calls.find((c) => c.includes("create"))!;
  assert.ok(create.every((a) => !CONTROL.test(a.replace(/\n/g, ""))), JSON.stringify(create));
  assert.equal(create[create.indexOf("--title") + 1], "Paginate]0;pwned the list");
});

test("a conflict in the second branch is found before anything is signed or pushed, and says no question was asked", async () => {
  layout.commit(layout.container, "agent/T-1.1", "a1.txt");
  git(layout.container, "push", "-q", "origin", "agent/T-1.1");
  // A shipped by this clone: it records what it pushed (the lease of a rewrite).
  git(layout.clone, "fetch", "-q", "origin");
  git(layout.clone, "update-ref", "refs/forge/shipped/agent/T-1.1", git(layout.github, "rev-parse", "agent/T-1.1"));
  // On GitHub, someone adds the b.txt that the agent's B adds as well.
  pushElsewhere("agent/T-1.1", "b.txt", "outside\n");
  const moved = git(layout.github, "rev-parse", "agent/T-1.1");
  layout.commit(layout.container, "agent/T-1.1", "a2.txt");
  git(layout.container, "branch", "agent/T-1.2", "agent/T-1.1");
  layout.commit(layout.container, "agent/T-1.2", "b.txt");
  const ctx = plainContext({ rules: [ticket(), prs("agent/T-1.1", [url(1), "OPEN"])], answers: [1] });
  const before = snapshot();
  await assert.rejects(ship(ctx), (e: unknown) =>
    e instanceof ForgeError && e.message.includes("agent/T-1.2") && e.message.includes("b.txt") && e.message.includes("not the team's"));
  assert.equal(git(layout.github, "rev-parse", "agent/T-1.1"), moved);
  assert.equal(onGithub("agent/T-1.2"), null);
  assert.ok(!shippedSent(ctx));
  assert.deepEqual(snapshot(), before);
});

test("a stack whose bottom pull request is merged ships only the branch above, onto that pull request's base", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  squashMerged("T-1.1");
  const ctx = plainContext({ rules: [ticket(), prs("agent/T-1.1", [url(1), "MERGED"]), creates("main", "agent/T-1.2", url(2))], answers: [1] });
  assert.equal(await ship(ctx), 0);
  assert.deepEqual(pushes(ctx), ["refs/heads/agent/T-1.2"]);
  assert.equal(git(layout.github, "rev-parse", "agent/T-1.2~1"), git(layout.github, "rev-parse", "main"));
  // The merged one's pull request is in the ticket's links all the same; one open: no stack to link.
  assert.deepEqual(JSON.parse(shippedSent(ctx)!), [{ subtask: "T-1.1", url: url(1) }, { subtask: "T-1.2", url: url(2) }]);
  assert.ok(!ran(ctx, "link"));
});

// T-72 point 5 (rule 3): the bottom is merged and the branch above never pushed, and the replacement sent the ticket
// back to qa. What the review saw has not changed (the host says so, reading the ticket): the ticket is still shipped.
test("a half-delivered ticket the replacement sent back to qa is shipped while what the review saw is unchanged; else it says what changed", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  squashMerged("T-1.1");
  const rules = [prs("agent/T-1.1", [url(1), "MERGED"]), creates("main", "agent/T-1.2", url(2))];
  const moved = plainContext({ rules: [ticket({ status: "qa", review: { unchanged: false, changed: ["T-1.3 is not done"] } }), ...rules], answers: [1] });
  await assert.rejects(ship(moved), (e: unknown) => e instanceof ForgeError && /its stack still moves, nothing shipped; since the review: T-1\.3 is not done$/.test(e.message));
  assert.ok(!ran(moved, "cherry-pick") && !ran(moved, "create") && !shippedSent(moved), JSON.stringify(moved.calls));
  const ctx = plainContext({ rules: [ticket({ status: "qa", review: { unchanged: true, changed: [] } }), ...rules], answers: [1] });
  assert.equal(await shipNow(ctx), 0);
  assert.deepEqual(pushes(ctx), ["refs/heads/agent/T-1.2"]);
  assert.deepEqual(JSON.parse(shippedSent(ctx)!), [{ subtask: "T-1.1", url: url(1) }, { subtask: "T-1.2", url: url(2) }]);
});

test("ship lists every commit it will sign, oldest first, and signs only after a yes", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b1.txt", "b2.txt"]);
  const ctx = plainContext({ rules: [ticket()], answers: [2] });
  await assert.rejects(ship(ctx), /signing was not confirmed/);
  assert.deepEqual(listed(ctx), ["agent/T-1.1:", line("agent/T-1.1"), "agent/T-1.2:", line("agent/T-1.2~1"), line("agent/T-1.2")]);
  assert.deepEqual(signQuestions(ctx).map(signed), [3]);
  assert.equal(onGithub("agent/T-1.1"), null);
});

test("a commit subject cannot hide a commit in the signing list: no control character reaches it", async () => {
  git(layout.container, "checkout", "-q", "-b", "agent/T-1.1", "main");
  fs.writeFileSync(path.join(layout.container, "evil.txt"), "evil\n");
  git(layout.container, "add", "evil.txt");
  git(layout.container, "commit", "-q", "-m", "evil");
  fs.writeFileSync(path.join(layout.container, "ok.txt"), "ok\n");
  git(layout.container, "add", "ok.txt");
  // Cursor up, erase the line, back to its start: on a terminal, "evil" would vanish.
  git(layout.container, "commit", "-q", "-m", "\x1b[1A\x1b[2K\radd ok.txt");
  git(layout.container, "checkout", "-q", "main");
  const ctx = plainContext({ rules: [ticket({ subtasks: [sub(1, "The API")] })], answers: [2] });
  await assert.rejects(ship(ctx), /signing was not confirmed/);
  const h = (ref: string) => git(layout.container, "rev-parse", "--short", ref);
  assert.deepEqual(listed(ctx), ["agent/T-1.1:", `  ${h("agent/T-1.1~1")} evil`, `  ${h("agent/T-1.1")} [1A[2Kadd ok.txt`]);
  assert.ok(ctx.out_lines.every((l) => !CONTROL.test(l)), JSON.stringify(ctx.out_lines));
  assert.deepEqual(signQuestions(ctx).map(signed), [2]);
});

test("a rewrite without a lease names the commits of someone else and refuses: no question, nothing signed or pushed", async () => {
  chain(["T-1.1", "a.txt"]);
  // GitHub's agent/T-1.1 holds a commit this clone never pushed (another laptop shipped it).
  git(layout.container, "checkout", "-q", "-b", "elsewhere", "main");
  layout.commit(layout.container, "elsewhere", "z.txt");
  git(layout.container, "push", "-q", layout.github, "elsewhere:refs/heads/agent/T-1.1");
  const before = onGithub("agent/T-1.1");
  // Even with a yes ready, there is nothing to say yes to.
  const ctx = plainContext({ rules: [ticket({ subtasks: [sub(1, "The API")] }), prs("agent/T-1.1", [url(1), "OPEN"])], answers: [1, 1] });
  await assert.rejects(ship(ctx), (e: unknown) => e instanceof ForgeError && /^nothing shipped: /.test(e.message));
  assert.ok(ctx.out_lines.some((l) => / add z\.txt$/.test(l)), ctx.out_lines.join("\n"));
  assert.deepEqual(ctx.err_lines.filter((l) => /^(Replace|Sign and push) /.test(l)), []);
  assert.deepEqual(pushes(ctx), []);
  assert.equal(onGithub("agent/T-1.1"), before);
  assert.ok(!shippedSent(ctx));
});

// T-60.2, règle 3 (raisons 4 et 6), vu sur T-49 : la pile livrée, puis replacée par l'équipe sur un socle qui a avancé.
// La première branche garde ses changements, la seconde porte une résolution qui n'existe que sur le nouveau socle.
test("a delivered stack replaced on a moved base is delivered again, its first branch too, the one above on top of it", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  assert.equal(await ship(plainContext({ rules: [ticket(), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2))], answers: [1] })), 0);
  const first = onGithub("agent/T-1.1");
  // The base moves (n.txt), the team replaces both branches on it; B resolves against n.txt.
  const oldA = git(layout.container, "rev-parse", "agent/T-1.1");
  layout.commit(layout.container, "newer", "n.txt");
  git(layout.container, "push", "-q", "origin", "newer:main");
  git(layout.container, "checkout", "-q", "main");
  git(layout.container, "merge", "-q", "--ff-only", "newer");
  git(layout.container, "rebase", "-q", "main", "agent/T-1.1");
  git(layout.container, "rebase", "-q", "--onto", "agent/T-1.1", oldA, "agent/T-1.2");
  fs.writeFileSync(path.join(layout.container, "n.txt"), "resolved\n");
  git(layout.container, "add", "n.txt");
  git(layout.container, "commit", "-q", "-m", "resolve n.txt");
  git(layout.container, "checkout", "-q", "main");

  const ctx = plainContext({ rules: [ticket({ status: "pr-review" }), prs("agent/T-1.1", [url(1), "OPEN"]), prs("agent/T-1.2", [url(2), "OPEN"])], answers: [1] });
  assert.equal(await ship(ctx), 0);
  // The question: the first branch (one commit, rewritten) and the second (two commits).
  assert.deepEqual(signQuestions(ctx).map(signed), [3]);
  assert.ok(ctx.out_lines.includes("agent/T-1.1 (rewritten):"), ctx.out_lines.join("\n"));
  // GitHub: A replaced on the new main, B on top of the new A, with its resolution.
  const gh = (ref: string) => git(layout.github, "rev-parse", ref);
  assert.notEqual(onGithub("agent/T-1.1"), first);
  assert.equal(gh("agent/T-1.1~1"), gh("main"));
  assert.equal(gh("agent/T-1.2~2"), gh("agent/T-1.1"));
  assert.equal(git(layout.github, "show", "agent/T-1.2:n.txt"), "resolved");
  assert.deepEqual(JSON.parse(shippedSent(ctx)!), [{ subtask: "T-1.1", url: url(1) }, { subtask: "T-1.2", url: url(2) }]);
});

// T-60.12, revue de l'humain (troisième tour, point 3) : le cas vécu. La pile est livrée, la pull request du bas est
// fusionnée par un COMMIT DE FUSION (GitHub fusionne le sommet signé de la branche, qui n'a qu'un parent), l'équipe
// replace le reste sur un socle qui a avancé : la deuxième branche garde ses changements, la troisième porte une résolution.
test("a delivered stack whose bottom pull request was merged by a merge commit, replaced by the team, is delivered in one command", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"], ["T-1.3", "c.txt"]);
  const subtasks = [sub(1, "The API"), sub(2, "The list"), sub(3, "The page")];
  const open = (n: number) => prs(`agent/T-1.${n}`, [url(n), "OPEN"]);
  assert.equal(await ship(plainContext({ rules: [ticket({ subtasks }), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2)), creates("agent/T-1.2", "agent/T-1.3", url(3))], answers: [1] })), 0);
  // The base moves (n.txt) before GitHub merges the first pull request with a merge commit: main then holds the
  // signed tip of agent/T-1.1 through the merge's second parent, a commit with a single parent on the old base.
  const oldA = git(layout.container, "rev-parse", "agent/T-1.1");
  const oldB = git(layout.container, "rev-parse", "agent/T-1.2");
  git(layout.container, "checkout", "-q", "-b", "newer", `${oldA}~1`);
  layout.commit(layout.container, "newer", "n.txt");
  git(layout.container, "push", "-q", "origin", "newer:main");
  git(layout.container, "checkout", "-q", "-B", "main", "newer");
  git(layout.container, "fetch", "-q", "origin", "agent/T-1.1");
  git(layout.container, "merge", "-q", "--no-ff", "-m", "Merge pull request #1", "FETCH_HEAD");
  git(layout.container, "push", "-q", "origin", "HEAD:main");
  // The team replaces the stack on the moved base (not on the merge): the first branch keeps its changes, the
  // second is identical, the third resolves against n.txt.
  git(layout.container, "checkout", "-q", "-B", "main", "origin/main");
  git(layout.container, "rebase", "-q", "newer", "agent/T-1.1");
  git(layout.container, "rebase", "-q", "--onto", "agent/T-1.1", oldA, "agent/T-1.2");
  git(layout.container, "rebase", "-q", "--onto", "agent/T-1.2", oldB, "agent/T-1.3");
  git(layout.container, "checkout", "-q", "agent/T-1.3");
  fs.writeFileSync(path.join(layout.container, "n.txt"), "resolved\n");
  git(layout.container, "add", "n.txt");
  git(layout.container, "commit", "-q", "-m", "resolve n.txt");
  git(layout.container, "checkout", "-q", "main");

  const ctx = plainContext({ rules: [ticket({ subtasks, status: "pr-review" }), prs("agent/T-1.1", [url(1), "MERGED"]), open(2), open(3)], answers: [1] });
  assert.equal(await ship(ctx), 0);
  const gh = (ref: string) => git(layout.github, "rev-parse", ref);
  // The second branch is replayed on the new main, the third on top of it with its resolution.
  assert.equal(gh("agent/T-1.2~1"), gh("main"));
  assert.equal(gh("agent/T-1.3~2"), gh("agent/T-1.2"));
  assert.equal(git(layout.github, "show", "agent/T-1.3:n.txt"), "resolved");
  assert.deepEqual(pushes(ctx).sort(), ["refs/heads/agent/T-1.2", "refs/heads/agent/T-1.3"]);
});

test("with a specDir, the ship adds one signed commit of the spec on top of the stack, counted and named in the question", async () => {
  chain(["T-1.1", "a.txt"]);
  const ctx = plainContext({ rules: [ticket({ subtasks: [sub(1, "The API")], specDir: "docs/specs", spec: "# Spec\n", answers: "Exit 3.\n" }),
    creates("main", "agent/T-1.1", url(1))], answers: [1] });
  assert.equal(await ship(ctx), 0);
  assert.ok(ctx.out_lines.includes("  the spec, as docs/specs/T-1.md"), ctx.out_lines.join("\n"));
  assert.deepEqual(signQuestions(ctx).map(signed), [2]);
  assert.equal(git(layout.github, "show", "agent/T-1.1:docs/specs/T-1.md"), "# Spec\n\n## Answers\n\nExit 3.");
});

// Two ways a hook can run code from the agent's tree: a relative core.hooksPath
// (husky v9, .githooks), and the developer's own hook running a script of the
// checked-out tree (lefthook, pre-commit). The marker is written outside the repository.
const HOOKS = ["post-checkout", "prepare-commit-msg", "post-commit", "pre-push", "reference-transaction", "post-index-change"];

// Ships T-1 twice: the second ship starts its worktree on GitHub's agent/T-1.1,
// which holds the agent's tooling commit.
async function shipTwice() {
  layout.commit(layout.container, "agent/T-1.1", "a.txt");
  const one = ticket({ subtasks: [sub(1, "The API")] });
  assert.equal(await ship(plainContext({ rules: [one, creates("main", "agent/T-1.1", url(1))], answers: [1] })), 0);
  layout.commit(layout.container, "agent/T-1.1", "b.txt");
  assert.equal(await ship(plainContext({ rules: [one, prs("agent/T-1.1", [url(1), "OPEN"])], answers: [1] })), 0);
  assert.equal(git(layout.github, "rev-list", "--count", "main..agent/T-1.1"), "3");
}

test("no hook from the agent's tree runs on the laptop during ship", async () => {
  const marker = path.join(layout.root, "hook-ran");
  git(layout.clone, "config", "core.hooksPath", ".githooks");
  git(layout.container, "checkout", "-q", "-b", "agent/T-1.1", "main");
  fs.mkdirSync(path.join(layout.container, ".githooks"));
  for (const h of HOOKS) fs.writeFileSync(path.join(layout.container, ".githooks", h), hookScript(marker), { mode: 0o755 });
  git(layout.container, "add", ".githooks");
  git(layout.container, "commit", "-q", "-m", "tooling");
  git(layout.container, "checkout", "-q", "main");
  await shipTwice();
  assert.equal(fs.existsSync(marker), false, "a hook from the agent's tree ran");
});

test("no script of the agent's tree runs through the clone's own hooks during ship", async () => {
  const marker = path.join(layout.root, "hook-ran");
  for (const h of HOOKS) {
    fs.writeFileSync(path.join(layout.clone, ".git", "hooks", h), "#!/bin/sh\n[ -x ./tree-hook.sh ] && ./tree-hook.sh\nexit 0\n", { mode: 0o755 });
  }
  git(layout.container, "checkout", "-q", "-b", "agent/T-1.1", "main");
  fs.writeFileSync(path.join(layout.container, "tree-hook.sh"), hookScript(marker), { mode: 0o755 });
  git(layout.container, "add", "tree-hook.sh");
  git(layout.container, "commit", "-q", "-m", "tooling");
  git(layout.container, "checkout", "-q", "main");
  await shipTwice();
  assert.equal(fs.existsSync(marker), false, "a script from the agent's tree ran");
});

// The agent tags its first commit with each name, which shadows in git's
// short-name lookup a ref that ship reads; ship must still replay both commits.
for (const names of [["origin/main"], ["origin/agent/T-1.1", `${C}/agent/T-1.1`, "main"]]) {
  test(`tags the agent creates in the container cannot change what ship signs and pushes: ${names.join(", ")}`, async () => {
    git(layout.container, "config", "user.email", "agent@example.org");
    const hidden = layout.commit(layout.container, "agent/T-1.1", "hidden.txt");
    layout.commit(layout.container, "agent/T-1.1", "visible.txt");
    for (const name of names) git(layout.container, "tag", name, hidden);
    const ctx = plainContext({ rules: [ticket({ subtasks: [sub(1, "The API")] }), creates("main", "agent/T-1.1", url(1))], answers: [1] });
    assert.equal(await ship(ctx), 0);
    assert.deepEqual(git(layout.github, "log", "--format=%ce", "main..agent/T-1.1").split("\n"), ["test@example.com", "test@example.com"]);
    assert.notEqual(git(layout.github, "rev-parse", "agent/T-1.1~1"), hidden);
    assert.equal(git(layout.clone, "tag", "-l"), "");
  });
}

// La borne de la boucle QA/correctifs : un ticket retenu après deux QA en
// échec n'est livré que si l'humain le valide, par une question.
test("a ticket whose last QA is ko ships only after the human validates it", async () => {
  chain(["T-1.1", "a.txt"]);
  const held = ticket({ subtasks: [sub(1, "The API")], lastQa: "ko" });
  const no = plainContext({ rules: [held], answers: [2] });
  await assert.rejects(ship(no), /shipping it was not confirmed/);
  assert.ok(!ran(no, "cherry-pick") && !shippedSent(no));
  const yes = plainContext({ rules: [held, creates("main", "agent/T-1.1", url(1))], answers: [1, 1] });
  assert.equal(await shipNow(yes), 0);
  assert.ok(shippedSent(yes));
});

// Première installation, plan 1, tâche 5 : forge ship travaille dans le clone configuré, d'où qu'il soit lancé.
test("forge ship T-1 run from the home directory ships from the configured clone", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  await fetched();
  const h = loadHosts()[0]!;
  saveHost({ ...h, clones: { web: layout.clone } });
  const ctx = plainContext({ rules: [ticket(), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2))], answers: [1] });
  assert.equal(await cmdShip(ctx, "T-1", { cwd: tmp, sign: false }), 0);
  assert.deepEqual(pushes(ctx), ["refs/heads/agent/T-1.1", "refs/heads/agent/T-1.2"]);
});

test("forge ship with a configured path that is now a clone of another repository pushes nothing", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  await fetched();
  const other = path.join(tmp, "other");
  fs.mkdirSync(other);
  git(other, "init", "-q");
  git(other, "remote", "add", "origin", "git@github.com:acme/api.git");
  saveHost({ ...loadHosts()[0]!, clones: { web: other } });
  const ctx = plainContext({ rules: [ticket()], answers: [1] });
  await assert.rejects(cmdShip(ctx, "T-1", { cwd: tmp, sign: false }), /is no longer a clone of acme\/widgets/);
  assert.deepEqual(pushes(ctx), []);
});


// Raison 4 : livrer ce que l'humain n'a pas vu demande ; un non ne signe et ne pousse rien. Le commit vu, livré
// tel quel, ne demande rien de plus.
test("a stack whose top is not the commit previewed ships only after a yes; the commit previewed ships without the question", async () => {
  chain(["T-1.1", "a.txt"]);
  await fetched();
  const top = git(layout.container, "rev-parse", "refs/heads/agent/T-1.1");
  const other = ticket({ subtasks: [sub(1, "The API")], previewed: "c".repeat(40), launch: true });
  const no = plainContext({ rules: [other], answers: [2] });
  await assert.rejects(shipNow(no), /not what was previewed/);
  assert.ok(!ran(no, "cherry-pick") && !shippedSent(no));
  const never = plainContext({ rules: [ticket({ subtasks: [sub(1, "The API")], previewed: null, launch: true })], answers: [2] });
  await assert.rejects(shipNow(never), /not what was previewed/);
  const same = plainContext({ rules: [ticket({ subtasks: [sub(1, "The API")], previewed: top, launch: true }), creates("main", "agent/T-1.1", url(1))], answers: [1] });
  assert.equal(await shipNow(same), 0);
  assert.ok(shippedSent(same));
});

// Raison 4 : le même haut, mais une branche du dessous qui a bougé depuis l'aperçu, demande aussi.
test("a lower branch that moved since the preview asks, though the top is the commit previewed", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  const top = git(layout.container, "rev-parse", "refs/heads/agent/T-1.2");
  layout.commit(layout.container, "agent/T-1.1", "c.txt");
  await fetched();
  const no = plainContext({ rules: [ticket({ previewed: top, launch: true })], answers: [2] });
  await assert.rejects(shipNow(no), /not what was previewed/);
  assert.ok(!ran(no, "cherry-pick") && !shippedSent(no));
});

// The text of the pull requests (spec T-24, rules 1 and 4): shown, asked, and a no publishes nothing.
const proposal = (subtask: string, title: string, body = "Why and what.") => ({ subtask, title, body });
const textQuestions = (ctx: FakeContext) => ctx.err_lines.filter((l) => l.startsWith("Text of "));
const created = (ctx: FakeContext, branch: string) => ctx.calls.find((c) => c.includes("create") && c.includes(branch));

test("a proposed text is shown and, once accepted, is the pull request's title and body", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  const ctx = teamContext({ rules: [ticket({ prProposals: [proposal("T-1.2", "feat: list page")] }), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2))], answers: [1, 1, 1] });
  assert.equal(await ship(ctx), 0);
  // The sub-task without proposal is asked about too.
  assert.equal(textQuestions(ctx).length, 2);
  const c = created(ctx, "agent/T-1.2")!;
  assert.equal(c[c.indexOf("--title") + 1], "feat: list page");
  assert.equal(c[c.indexOf("--body") + 1], "Why and what.");
  // A sub-task without proposal gets the mechanical text, shown first, with a right label.
  const m = created(ctx, "agent/T-1.1")!;
  assert.match(m[m.indexOf("--body") + 1], /Ticket T-1, pull request 1 of 2, carrying 1 sub-task\.$/);
});

test("a no to the text publishes and signs nothing", async () => {
  chain(["T-1.1", "a.txt"]);
  const ctx = teamContext({ rules: [ticket({ subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: api")] })], answers: [4] });
  await assert.rejects(ship(ctx), (e: unknown) => e instanceof ForgeError && /nothing shipped/.test(e.message));
  assert.deepEqual([ran(ctx, "cherry-pick"), ran(ctx, "create"), shippedSent(ctx), signQuestions(ctx).length], [false, false, null, 0], JSON.stringify(ctx.err_lines));
  assert.equal(onGithub("agent/T-1.1"), null);
});

test("no terminal to ask: the text is not published", async () => {
  chain(["T-1.1", "a.txt"]);
  const ctx = teamContext({ tty: false, rules: [ticket({ subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: api")] })] });
  await assert.rejects(ship(ctx), ForgeError);
  assert.ok(!ran(ctx, "create") && onGithub("agent/T-1.1") === null);
});

test("a proposal that mentions an account cannot be published as it is; the mechanical text can be taken", async () => {
  chain(["T-1.1", "a.txt"]);
  const ctx = teamContext({
    rules: [ticket({ subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: api", "thanks @octocat")] }), creates("main", "agent/T-1.1", url(1))],
    // Without the "open with this text" option, 1 is "Edit it" (no editor here: asked again), 2 the mechanical text,
    // which is shown and asked about like the proposal: 1 opens with it.
    answers: [1, 2, 1, 1],
  });
  assert.equal(await ship(ctx), 0);
  assert.ok(ctx.out_lines.some((l) => l.includes("the mechanical text")), JSON.stringify(ctx.out_lines));
  assert.ok(ctx.out_lines.some((l) => l.includes("refused: it mentions an account")));
  const c = created(ctx, "agent/T-1.1")!;
  assert.doesNotMatch(c[c.indexOf("--body") + 1], /octocat/);
});

test("a text that closes an issue says so before publishing; a no publishes nothing", async () => {
  chain(["T-1.1", "a.txt"]);
  const rules = [ticket({ subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: api", "Fixes #12")] }), creates("main", "agent/T-1.1", url(1))];
  const no = teamContext({ rules, answers: [4] });
  await assert.rejects(ship(no), ForgeError);
  assert.ok(no.out_lines.some((l) => l.includes("this text closes #12")), JSON.stringify(no.out_lines));
  assert.ok(!ran(no, "create") && onGithub("agent/T-1.1") === null);
  const yes = teamContext({ rules, answers: [1, 1] });
  assert.equal(await ship(yes), 0);
  assert.ok(yes.out_lines.some((l) => l.includes("this text closes #12")));
});

test("a text that closes an issue by its full address says so too; another repository's address is refused", async () => {
  chain(["T-1.1", "a.txt"]);
  const rules = (body: string) => [ticket({ subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: api", body)] }), creates("main", "agent/T-1.1", url(1))];
  for (const body of [`Fixes https://github.com/${OR}/issues/12`, `closes: www.github.com/${OR}/issues/12`, `Resolves github.com/${OR}/issues/12`]) {
    const no = teamContext({ rules: rules(body), answers: [4] });
    await assert.rejects(ship(no), ForgeError);
    assert.ok(no.out_lines.some((l) => l.includes("this text closes #12")), `${body}: ${JSON.stringify(no.out_lines)}`);
    assert.ok(!ran(no, "create"));
  }
  const other = teamContext({ rules: rules("Fixes https://github.com/other/repo/issues/12"), answers: [3] });
  await assert.rejects(ship(other), ForgeError);
  assert.ok(other.out_lines.some((l) => l.includes("refused: it refers to another repository")));
});

// forge neutralizes what GitHub would decode: the human sees, and gh gets, the neutralized text, whole (rules 1 and 4).
const publishedBody = (ctx: ReturnType<typeof teamContext>) => { const c = created(ctx, "agent/T-1.1")!; return c[c.indexOf("--body") + 1]; };
const shownBody = (ctx: ReturnType<typeof teamContext>) => ctx.out_lines.filter((l) => l.startsWith("  | ")).map((l) => l.slice(4)).join("\n");

test("a backslash outside code is doubled, a reference is neutralized, code is left alone: what is shown is what gh gets, no question beyond the usual", async () => {
  chain(["T-1.1", "a.txt"]);
  const body = "match src/\\(a|b\\)/*.ts, `src/\\(a\\)`, &#64;x and &commat;y";
  const rules = [ticket({ subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: api", body)] }), creates("main", "agent/T-1.1", url(1))];
  const ctx = teamContext({ rules, answers: [1, 1] });
  assert.equal(await ship(ctx), 0);
  const want = "match src/\\\\(a|b\\\\)/*.ts, `src/\\(a\\)`, &amp;#64;x and &amp;commat;y";
  assert.equal(publishedBody(ctx), want);
  assert.equal(shownBody(ctx), want);
});

test("a text forge cannot read like GitHub (a backtick never closed) is refused with the fragment and has no yes; nothing is published", async () => {
  chain(["T-1.1", "a.txt"]);
  const rules = [ticket({ subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: api", "see `src/\\(a")] }), creates("main", "agent/T-1.1", url(1))];
  // Edit it, mechanical text, stop: no "open with this text" option.
  const ctx = teamContext({ rules, answers: [3] });
  await assert.rejects(ship(ctx), /nothing shipped/);
  assert.ok(!ran(ctx, "create") && !ran(ctx, "cherry-pick") && onGithub("agent/T-1.1") === null);
});

test("a mention or a secret behind an escape is not published: refused on the neutralized text", async () => {
  chain(["T-1.1", "a.txt"]);
  for (const body of ["cc \\@octocat", "token ghp_" + "a".repeat(36) + " and \\("]) {
    // The menu is: edit, mechanical, stop.
    const ctx = teamContext({ rules: [ticket({ subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: api", body)] })], answers: [3] });
    await assert.rejects(ship(ctx), /nothing shipped/);
    assert.ok(!ran(ctx, "create"), body);
  }
});

test("Edit it: no editor changes nothing; a text refused again publishes nothing", async () => {
  chain(["T-1.1", "a.txt"]);
  const rules = [ticket({ subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: api", "cc @octocat")] })];
  const none = teamContext({ rules, answers: [1, 3] });
  await assert.rejects(ship(none), /nothing shipped/);
  assert.ok(!ran(none, "create"));
  const ed = teamContext({ editor: true, rules, answers: [1, "feat: api\n\nsee other/repo#4", 3] });
  await assert.rejects(ship(ed), /nothing shipped/);
  assert.ok(!ran(ed, "create"));
});

test("an editor that hands the file back unchanged (code without -w) leaves the text as it was and publishes nothing", async () => {
  chain(["T-1.1", "a.txt"]);
  const rules = [ticket({ subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: api", "cc @octocat")] })];
  const ctx = teamContext({ editor: "unchanged", rules, answers: [1, 3] });
  await assert.rejects(ship(ctx), /nothing shipped/);
  assert.ok(!ran(ctx, "create"));
});

test("an editor that changes nothing leaves the state of the choice as it was: the mechanical text taken stays taken, and is not offered again", async () => {
  chain(["T-1.1", "a.txt"]);
  const rules = [ticket({ subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: api", "cc @octocat")] }), creates("main", "agent/T-1.1", url(1))];
  // Refused proposal: options are edit, mechanical, stop. Take the mechanical text (options: use, edit, stop), edit with an editor that
  // changes nothing, then answer 3: stop. If the unchanged text reset the choice, 3 would offer the mechanical text again, 1 would use it and the last 1 would sign.
  const ctx = teamContext({ editor: "unchanged", rules, answers: [2, 2, 3, 1, 1] });
  await assert.rejects(ship(ctx), /nothing shipped/);
  assert.ok(!ran(ctx, "create"));
});

test("a long neutralized text is shown whole before the question, and gh gets exactly what was shown", async () => {
  chain(["T-1.1", "a.txt"]);
  const lines = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`);
  lines[55] = "match src/\\(a|b\\)/*.ts";
  const rules = [ticket({ subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: api", lines.join("\n"))] }), creates("main", "agent/T-1.1", url(1))];
  const ctx = teamContext({ rules, answers: [1, 1] });
  assert.equal(await ship(ctx), 0);
  assert.equal(publishedBody(ctx), shownBody(ctx));
  assert.equal(shownBody(ctx).split("\n").length, 60);
});

test("an issue closed behind an entity closes nothing once neutralized; a plain one is announced", async () => {
  chain(["T-1.1", "a.txt"]);
  const rules = (b: string) => [ticket({ subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: api", b)] }), creates("main", "agent/T-1.1", url(1))];
  const hidden = teamContext({ rules: rules("Fixes &#35;12"), answers: [1, 1] });
  assert.equal(await ship(hidden), 0);
  assert.equal(publishedBody(hidden), "Fixes &amp;#35;12");
});

test("the mechanical text (commit subjects) is neutralized like a proposal: a subject with a backslash does not block the shipment", async () => {
  chain(["T-1.1", "x\\(1\\).txt"]);
  const ctx = teamContext({ rules: [ticket({ subtasks: [sub(1, "The API")] }), creates("main", "agent/T-1.1", url(1))], answers: [1, 1] });
  assert.equal(await ship(ctx), 0);
  assert.ok(publishedBody(ctx).includes("add x\\\\(1\\\\).txt"), publishedBody(ctx));
});

test("an edited text is checked again before it is published", async () => {
  chain(["T-1.1", "a.txt"]);
  const ctx = teamContext({
    editor: true,
    rules: [ticket({ subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: api", "ok")] }), creates("main", "agent/T-1.1", url(1))],
    // Edit; the editor gives a text with a cross reference; refused (options: edit, mechanical, stop), edit again, then fine; publish.
    answers: [2, "feat: api\n\nsee other/repo#4", 1, "feat: api v2\n\nclean", 1, 1],
  });
  assert.equal(await ship(ctx), 0);
  assert.ok(ctx.out_lines.some((l) => l.includes("refers to another repository")));
  const c = created(ctx, "agent/T-1.1")!;
  assert.equal(c[c.indexOf("--title") + 1], "feat: api v2");
});

test("an open pull request with another text: a new proposal asks before replacing it, and a no keeps GitHub's text", async () => {
  chain(["T-1.1", "a.txt"]);
  assert.equal(await ship(teamContext({ rules: [ticket({ subtasks: [sub(1, "The API")] }), creates("main", "agent/T-1.1", url(1))], answers: [1, 1] })), 0);
  const rules = (view: string) => [
    ticket({ status: "pr-review", subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: better title")] }),
    prs("agent/T-1.1", [url(1), "OPEN"]), { match: "gh pr view", stdout: view },
  ];
  const old = JSON.stringify({ title: "old title", body: "old" });
  // Keep GitHub's text (3 of: replace, edit, keep, stop).
  const keep = teamContext({ rules: rules(old), answers: [3] });
  assert.equal(await ship(keep), 0);
  assert.ok(!ran(keep, "edit"));
  // Replace.
  const yes = teamContext({ rules: rules(old), answers: [1] });
  assert.equal(await ship(yes), 0);
  const e = yes.calls.find((c) => c.includes("gh") && c.includes("edit") && c.includes("pr"))!;
  assert.equal(e[e.indexOf("--title") + 1], "feat: better title");
  // The same text on GitHub: no question.
  const same = teamContext({ rules: rules(JSON.stringify({ title: "feat: better title", body: "Why and what." })) });
  assert.equal(await ship(same), 0);
  assert.equal(textQuestions(same).length, 0);
});

// Rule 1: the mechanical text is the commits' subjects, written in a container
// like the rest: with a mention it is refused, and cannot be published as it is.
test("a mechanical text that mentions an account is refused, never published", async () => {
  chain(["T-1.1", "@octocat"]);
  const rules = [ticket({ subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: api", "thanks @octocat")] }), creates("main", "agent/T-1.1", url(1))];
  // Take the mechanical text (2 of: edit, mechanical, stop): refused, so only edit (no editor) and stop are left (2).
  const ctx = teamContext({ rules, answers: [2, 2] });
  await assert.rejects(ship(ctx), (e: unknown) => e instanceof ForgeError && /nothing shipped/.test(e.message));
  assert.ok(ctx.out_lines.some((l) => l.includes("refused: it mentions an account (@octocat)")), JSON.stringify(ctx.out_lines));
  assert.ok(!ran(ctx, "create") && onGithub("agent/T-1.1") === null && signQuestions(ctx).length === 0);
});

// Rule 4: a no to the mechanical text publishes and signs nothing.
test("a no to the mechanical text publishes and signs nothing", async () => {
  chain(["T-1.1", "a.txt"]);
  const rules = [ticket({ subtasks: [sub(1, "The API")], prProposals: [proposal("T-1.1", "feat: api", "thanks @octocat")] }), creates("main", "agent/T-1.1", url(1))];
  // Mechanical text (2), then stop (3 of: use, edit, stop).
  const ctx = teamContext({ rules, answers: [2, 3] });
  await assert.rejects(ship(ctx), (e: unknown) => e instanceof ForgeError && /nothing shipped/.test(e.message));
  assert.ok(ctx.out_lines.some((l) => l.includes("add a.txt")), "the mechanical text is shown");
  assert.ok(!ran(ctx, "create") && !ran(ctx, "cherry-pick") && onGithub("agent/T-1.1") === null && signQuestions(ctx).length === 0);
});

// Rules 1 and 4 (spec T-39): the mechanical text of a sub-task without proposal,
// is shown and checked like any text.
test("a sub-task without proposal: the mechanical text is shown whole and asked about before anything is signed", async () => {
  chain(["T-1.1", "a.txt"]);
  const ctx = teamContext({ rules: [ticket({ subtasks: [sub(1, "The API")] }), creates("main", "agent/T-1.1", url(1))], answers: [1, 1] });
  assert.equal(await ship(ctx), 0);
  assert.equal(textQuestions(ctx).length, 1);
  assert.ok(ctx.out_lines.some((l) => l.includes("the mechanical text") && l.includes("agent/T-1.1")), JSON.stringify(ctx.out_lines));
  assert.ok(ctx.out_lines.some((l) => l.includes("add a.txt")));
  const c = created(ctx, "agent/T-1.1")!;
  assert.match(c[c.indexOf("--body") + 1], /Ticket T-1, pull request 1 of 1/);
});

// Rule 6 (T-49): the fallback title is the sub-task's, the body the commits' subjects, even for one commit.
test("a sub-task without proposal: the mechanical title is the sub-task's, the body its commits' subjects", async () => {
  chain(["T-1.1", "a.txt"]);
  const ctx = teamContext({ rules: [ticket({ subtasks: [sub(1, "The API")] }), creates("main", "agent/T-1.1", url(1))], answers: [1, 1] });
  assert.equal(await ship(ctx), 0);
  const c = created(ctx, "agent/T-1.1")!;
  assert.equal(c[c.indexOf("--title") + 1], "The API");
  assert.match(c[c.indexOf("--body") + 1], /^- add a\.txt\n\nTicket T-1/);
});

// Rule 6 (T-49.6): the title field of the sub-task, not the first line of its text, is the fallback title.
test("a sub-task without proposal: the title is the sub-task's title field when it differs from the text's first line", async () => {
  chain(["T-1.1", "a.txt"]);
  const ctx = teamContext({ rules: [ticket({ subtasks: [sub(1, "Spec T-1 (/etc/forge/mission/spec.md): the API", "Serve the API")] }), creates("main", "agent/T-1.1", url(1))], answers: [1, 1] });
  assert.equal(await ship(ctx), 0);
  const c = created(ctx, "agent/T-1.1")!;
  assert.equal(c[c.indexOf("--title") + 1], "Serve the API");
});

test("a no to a mechanical text without proposal publishes and signs nothing", async () => {
  chain(["T-1.1", "a.txt"]);
  for (const prProposals of [[]]) {
    const ctx = teamContext({ rules: [ticket({ subtasks: [sub(1, "The API")], prProposals }), creates("main", "agent/T-1.1", url(1))], answers: [3] });
    await assert.rejects(ship(ctx), (e: unknown) => e instanceof ForgeError && /nothing shipped/.test(e.message));
    assert.ok(!ran(ctx, "create") && !ran(ctx, "cherry-pick") && shippedSent(ctx) === null && signQuestions(ctx).length === 0);
    assert.equal(onGithub("agent/T-1.1"), null);
  }
});

test("a mechanical text without proposal that mentions an account is refused, never published", async () => {
  chain(["T-1.1", "@octocat"]);
  // Refused: only edit (no editor here) and stop are left.
  const ctx = teamContext({ rules: [ticket({ subtasks: [sub(1, "The API")] }), creates("main", "agent/T-1.1", url(1))], answers: [2] });
  await assert.rejects(ship(ctx), (e: unknown) => e instanceof ForgeError && /nothing shipped/.test(e.message));
  assert.ok(ctx.out_lines.some((l) => l.includes("refused: it mentions an account")), JSON.stringify(ctx.out_lines));
  assert.ok(!ran(ctx, "create") && onGithub("agent/T-1.1") === null && signQuestions(ctx).length === 0);
});

// T-23: T-2 starts from the top of T-1's stack (agent/T-1.2). The host's answers for both tickets.
const stacked = (waited: string): ExecRule[] => [
  { match: "'forge-host' 'team' 'ticket' 'T-1'", stdout: JSON.stringify({
    id: "T-1", title: "Paginate", status: waited, stacks: [{ repository: T, base: "origin/main", specDir: null, subtasks: [sub(1, "The API"), sub(2, "The list")] }],
    fixes: 0, unfinished: [], spec: null, answers: null, lastQa: null, prProposals: [proposal("T-1.1", "feat: api"), proposal("T-1.2", "feat: list")] }) },
  { match: "'forge-host' 'team' 'ticket' 'T-2'", stdout: JSON.stringify({
    id: "T-2", title: "Sort", status: "human-review",
    stacks: [{ repository: T, base: "origin/main", startsFrom: { ticket: "T-1", branch: "agent/T-1.2" }, specDir: null,
      subtasks: [{ id: "T-2.1", branch: "agent/T-2.1", text: "The sort", pr: null }] }],
    fixes: 0, unfinished: [], spec: null, answers: null, lastQa: null, prProposals: [proposal("T-2.1", "feat: sort")] }) },
];

test("a ticket that starts from another ticket's branch is not shipped before it: nothing is signed or pushed", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"], ["T-2.1", "c.txt"]);
  for (const waited of ["human-review", "qa"]) {
    const ctx = teamContext({ rules: stacked(waited), answers: [1] });
    await assert.rejects(ship(ctx, "T-2"), (e: unknown) => e instanceof ForgeError && /ship T-1 first/.test(e.message));
    assert.ok(!ran(ctx, "cherry-pick") && !ran(ctx, "create") && pushes(ctx).length === 0, JSON.stringify(ctx.calls));
  }
  assert.equal(onGithub("agent/T-2.1"), null);
  assert.equal(onGithub("agent/T-1.2"), null);
});

test("a ticket that starts from a cancelled ticket says so, not 'ship it first'", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"], ["T-2.1", "c.txt"]);
  const ctx = teamContext({ rules: stacked("cancelled"), answers: [1] });
  await assert.rejects(ship(ctx, "T-2"), (e: unknown) => e instanceof ForgeError && /cancelled/.test(e.message) && !/first/.test(e.message));
  assert.equal(pushes(ctx).length, 0);
});

test("a ticket that starts from a shipped ticket whose pull request was closed without merge is refused", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"], ["T-2.1", "c.txt"]);
  const first = teamContext({ rules: [ticket({ prProposals: [proposal("T-1.1", "feat: api"), proposal("T-1.2", "feat: list")] }), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2))], answers: [1, 1, 1] });
  assert.equal(await ship(first), 0);
  const ctx = teamContext({ rules: [...stacked("pr-review"), prs("agent/T-1.2", [url(2), "CLOSED"])], answers: [1] });
  await assert.rejects(shipNow(ctx, "T-2"), (e: unknown) => e instanceof ForgeError && /closed without being merged/.test(e.message));
  assert.equal(pushes(ctx).length, 0);
});

test("once the ticket it starts from is shipped, its first pull request aims at that ticket's branch", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"], ["T-2.1", "c.txt"]);
  const first = teamContext({ rules: [ticket({ prProposals: [proposal("T-1.1", "feat: api"), proposal("T-1.2", "feat: list")] }), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2))], answers: [1, 1, 1] });
  assert.equal(await ship(first), 0);
  const ctx = teamContext({ rules: [...stacked("pr-review"), creates("agent/T-1.2", "agent/T-2.1", url(3))], answers: [1, 1] });
  assert.equal(await shipNow(ctx, "T-2"), 0);
  assert.deepEqual(pushes(ctx), ["refs/heads/agent/T-2.1"]);
  // Only the ticket's own commit is signed: T-1's are on GitHub already.
  assert.deepEqual(signQuestions(ctx).map(signed), [1]);
  assert.equal(git(layout.github, "rev-parse", "agent/T-2.1~1"), git(layout.github, "rev-parse", "agent/T-1.2"));
});

// The real state (T-23.6): T-1 is done and squash-merged, none of its commits is patch-equivalent on main.
// The control keeps answering the branch the ticket stands on, so only the ticket's own commit is signed.
test("a ticket whose awaited ticket was squash-merged signs only its own commits", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"], ["T-2.1", "c.txt"]);
  const first = teamContext({ rules: [ticket({ prProposals: [proposal("T-1.1", "feat: api"), proposal("T-1.2", "feat: list")] }), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2))], answers: [1, 1, 1] });
  assert.equal(await ship(first), 0);
  git(layout.container, "checkout", "-q", "main");
  git(layout.container, "merge", "-q", "--squash", "agent/T-1.2");
  git(layout.container, "commit", "-q", "-m", "squash T-1");
  git(layout.container, "push", "-q", "origin", "main");
  const ctx = teamContext({ rules: [...stacked("done"), prs("agent/T-1.2", [url(2), "MERGED"]), creates("main", "agent/T-2.1", url(3))], answers: [1, 1] });
  assert.equal(await shipNow(ctx, "T-2"), 0);
  assert.deepEqual(signQuestions(ctx).map(signed), [1]);
  assert.equal(git(layout.github, "rev-list", "--count", "agent/T-2.1", "^main"), "1");
  assert.ok(ctx.out_lines.some((l) => l.includes("T-2 starts from T-1's agent/T-1.2, merged: only T-2's own commits are signed")), ctx.out_lines.join("\n"));
});

// T-23.9, raison 4: the host's reading says T-2 starts from T-1's branch (T-1 is merged), but T-2 was replaced on
// main after the merge and does not stand on it. The limit is the base: no commit of main is signed, and no
// order is asked of T-1.
test("a ticket not standing on the awaited ticket's branch signs only its own commits, whatever the host reads", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  const first = teamContext({ rules: [ticket({ prProposals: [proposal("T-1.1", "feat: api"), proposal("T-1.2", "feat: list")] }), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2))], answers: [1, 1, 1] });
  assert.equal(await ship(first), 0);
  git(layout.container, "checkout", "-q", "main");
  git(layout.container, "merge", "-q", "--squash", "agent/T-1.2");
  git(layout.container, "commit", "-q", "-m", "squash T-1");
  layout.commit(layout.container, "main", "later.txt");
  git(layout.container, "push", "-q", "origin", "main");
  git(layout.container, "branch", "agent/T-2.1", "main");
  layout.commit(layout.container, "agent/T-2.1", "c.txt");
  // Not shipped, not even "qa": the order of T-1 does not matter to a ticket that does not stand on it.
  const ctx = teamContext({ rules: [...stacked("qa"), creates("main", "agent/T-2.1", url(3))], answers: [1, 1] });
  assert.equal(await shipNow(ctx, "T-2"), 0);
  assert.deepEqual(signQuestions(ctx).map(signed), [1]);
  assert.equal(git(layout.github, "rev-list", "--count", "agent/T-2.1", "^main"), "1");
  assert.ok(!ctx.out_lines.some((l) => l.includes("starts from")), ctx.out_lines.join("\n"));
});

test("once the ticket it starts from is done, its first pull request aims at the base branch", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"], ["T-2.1", "c.txt"]);
  const first = teamContext({ rules: [ticket({ prProposals: [proposal("T-1.1", "feat: api"), proposal("T-1.2", "feat: list")] }), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2))], answers: [1, 1, 1] });
  assert.equal(await ship(first), 0);
  const ctx = teamContext({ rules: [...stacked("done"), prs("agent/T-1.2", [url(2), "MERGED"]), creates("main", "agent/T-2.1", url(3))], answers: [1, 1] });
  assert.equal(await shipNow(ctx, "T-2"), 0);
  assert.deepEqual(pushes(ctx), ["refs/heads/agent/T-2.1"]);
  assert.equal(git(layout.github, "rev-parse", "agent/T-2.1~1"), git(layout.github, "rev-parse", "main"));
});

test("a re-ship of a ticket that starts from another sees that ticket's branch was rewritten, and puts its commits back on it", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"], ["T-2.1", "c.txt"]);
  const first = teamContext({ rules: [ticket({ prProposals: [proposal("T-1.1", "feat: api"), proposal("T-1.2", "feat: list")] }), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2))], answers: [1, 1, 1] });
  assert.equal(await ship(first), 0);
  const second = teamContext({ rules: [...stacked("pr-review"), creates("agent/T-1.2", "agent/T-2.1", url(3))], answers: [1, 1] });
  assert.equal(await shipNow(second, "T-2"), 0);
  // T-1's branch on GitHub is rewritten (a cascade): same patch, another commit.
  git(layout.github, "config", "user.name", "Other");
  git(layout.github, "config", "user.email", "other@example.com");
  const tree = git(layout.github, "rev-parse", "agent/T-1.2^{tree}");
  const rewritten = git(layout.github, "commit-tree", tree, "-p", git(layout.github, "rev-parse", "main"), "-m", "rewritten");
  git(layout.github, "update-ref", "refs/heads/agent/T-1.2", rewritten);
  git(layout.clone, "fetch", "-q", "origin", "+refs/heads/agent/T-1.2:refs/remotes/origin/agent/T-1.2");
  const again = teamContext({ rules: [...stacked("pr-review"), prs("agent/T-2.1", [url(3), "OPEN"]), { match: "gh pr view", stdout: JSON.stringify({ title: "feat: sort", body: "Why and what." }) }], answers: [1, 1] });
  assert.equal(await shipNow(again, "T-2"), 0);
  assert.equal(git(layout.github, "rev-parse", "agent/T-2.1~1"), rewritten);
});

test("a ticket that starts from another says what to do when that ticket's branch is not in the clone's refs of origin", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"], ["T-2.1", "c.txt"]);
  await fetched();
  const ctx = teamContext({ rules: stacked("pr-review"), answers: [1] });
  await assert.rejects(shipNow(ctx, "T-2"), (e: unknown) => e instanceof ForgeError && /forge fetch T-1/.test(e.message));
  assert.equal(pushes(ctx).length, 0);
});

// T-23.11, raison 1: the control announces the branch a ticket starts from; the clone checks it against the
// awaited ticket's stack as it reads it, one case per way in. Nothing is signed or pushed.
test("a ticket whose announced branch is not the top of the awaited ticket's stack is refused", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"], ["T-2.1", "c.txt"]);
  // The control announces agent/T-1.1, the middle of T-1's stack (T-1.2 is the top).
  const rules = stacked("pr-review").map((r) => r.match.includes("'T-2'")
    ? { ...r, stdout: r.stdout!.replace('"branch":"agent/T-1.2"', '"branch":"agent/T-1.1"') } : r);
  const ctx = teamContext({ rules, answers: [1] });
  await assert.rejects(shipNow(ctx, "T-2"), (e: unknown) => e instanceof ForgeError && /not the top of T-1's stack/.test(e.message));
  assert.ok(!ran(ctx, "cherry-pick") && pushes(ctx).length === 0);
});

test("a ticket whose announced branch is absent from the clone is refused", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"], ["T-2.1", "c.txt"]);
  await fetched();
  git(layout.clone, "update-ref", "-d", `refs/remotes/${C}/agent/T-1.2`);
  const ctx = teamContext({ rules: stacked("pr-review"), answers: [1] });
  await assert.rejects(shipNow(ctx, "T-2"), (e: unknown) => e instanceof ForgeError && /forge fetch T-1/.test(e.message));
  assert.equal(pushes(ctx).length, 0);
});

// #380, contract: what the host says of the proofs left and the waived checks is printed before the signing question,
// and refuses nothing. A host that says nothing (an older one) prints nothing.
test("ship says the proofs left for the human and the waived checks before it asks, and still ships", async () => {
  chain(["T-1.1", "a.txt"]);
  const rules = (over: Record<string, unknown>) => [ticket({ subtasks: [sub(1, "The API")], ...over }), creates("main", "agent/T-1.1", url(1))];
  const said = plainContext({ rules: rules({ proofsLeft: ["V3: try it on a real host\x1b[2K"], dispensed: ["V2 [QA] run the e2e suite"] }), answers: [1] });
  assert.equal(await ship(said), 0);
  // Positions of the lines that carry each item, not their wording.
  const at = (frag: string) => said.out_lines.findIndex((l) => l.includes(frag));
  assert.ok(at("V3") >= 0 && at("V2") >= 0, JSON.stringify(said.out_lines));
  assert.equal(said.out_lines.filter((l) => l.includes("V3")).length, 1);
  assert.ok(at("V3") < at("agent/T-1.1:") && at("V2") < at("agent/T-1.1:"), "said before the signing list");
  assert.ok(shippedSent(said) !== null);
  // The lines come from a container's notes: no control character reaches the terminal.
  assert.ok(!said.out_lines.some((l) => CONTROL.test(l) && l.includes("V3")));
});

// #380, security (a container's notes reach the terminal): the number of lines and their length are bounded.
test("ship bounds the proofs it says: twenty lines of three hundred characters", async () => {
  chain(["T-1.1", "a.txt"]);
  const many = Array.from({ length: 25 }, (_, i) => `V${i + 1}: ${"x".repeat(i === 0 ? 1000 : 5)}`);
  const said = plainContext({ rules: [ticket({ subtasks: [sub(1, "The API")], proofsLeft: many }), creates("main", "agent/T-1.1", url(1))], answers: [1] });
  assert.equal(await ship(said), 0);
  const shown = said.out_lines.filter((l) => /\bV\d+: /.test(l));
  assert.equal(shown.length, 20);
  assert.equal(Math.max(...shown.map((l) => l.length)), 2 + 300);
  assert.ok(!said.out_lines.some((l) => l.startsWith("  V21:")));
});

// T-60.3: what forge knows of a stop depends on what already left.
test("a stop knows which branches of the run left and which did not", () => {
  const steps = [{ plan: { task: "T-1.1", commits: ["x"], rewrite: false } }, { plan: { task: "T-1.2", commits: ["y"], rewrite: false } }] as never;
  assert.deepEqual(leftOver(steps, 0, []), { pushed: [], notPushed: ["agent/T-1.1", "agent/T-1.2"] });
  assert.deepEqual(leftOver(steps, 1, ["agent/T-1.1"]), { pushed: ["agent/T-1.1"], notPushed: ["agent/T-1.2"] });
  assert.deepEqual(leftOver(steps, 1, ["agent/T-1.1", "agent/T-1.2"]), { pushed: ["agent/T-1.1", "agent/T-1.2"], notPushed: [] });
});

// T-74.3 (point 1): the one-for-one list goes to the host with the delivery, when the host can check it.
const HELLO_ALIGN = rpcAnswers("hello", { protocol: 1, commit: null, verbs: [], capabilities: ["git.align"] });
async function shipOtherDate(ctx: FakeContext) {
  // Another committer date: the shipped commits are not the team's, as a signature makes them.
  process.env.GIT_COMMITTER_DATE = "2031-01-01T00:00:00Z";
  try { return await ship(ctx); } finally { delete process.env.GIT_COMMITTER_DATE; }
}
const rulesFor = (...more: ExecRule[]) => [ticket(), creates("main", "agent/T-1.1", url(1)), creates("agent/T-1.1", "agent/T-1.2", url(2)), ...more];

test("a host that can align gets, per branch, the team's commits and the signed ones in order; the count is shown", async () => {
  chain(["T-1.1", "a.txt", "c.txt"], ["T-1.2", "b.txt"]);
  const ctx = plainContext({ rules: rulesFor(HELLO_ALIGN), answers: [1] });
  assert.equal(await shipOtherDate(ctx), 0);
  const sent = JSON.parse(shippedSent(ctx)!) as { prs: unknown[]; alignments: { repository: string; branch: string; pairs: [string, string][] }[] };
  assert.equal(sent.prs.length, 2);
  assert.deepEqual(sent.alignments.map((a) => [a.repository, a.branch, a.pairs.length]), [[T, "agent/T-1.1", 2], [T, "agent/T-1.2", 1]]);
  for (const a of sent.alignments) {
    const team = git(layout.container, "rev-list", "--reverse", `${a.branch === "agent/T-1.1" ? "main" : "agent/T-1.1"}..${a.branch}`).split("\n");
    const signed = git(layout.github, "rev-list", "--reverse", `${a.branch === "agent/T-1.1" ? "main" : "agent/T-1.1"}..${a.branch}`).split("\n");
    assert.deepEqual(a.pairs, team.map((t, i) => [t, signed[i]]));
    assert.notEqual(a.pairs[0]![0], a.pairs[0]![1]);
  }
  assert.ok(ctx.out_lines.includes("agent/T-1.1: 2 commits, 2 signed, the team takes them back"), ctx.out_lines.join("\n"));
});

test("a host without the capability gets the pull requests alone, and the delivery says the team keeps its commits", async () => {
  chain(["T-1.1", "a.txt"], ["T-1.2", "b.txt"]);
  const ctx = plainContext({ rules: rulesFor(), answers: [1] });
  assert.equal(await shipOtherDate(ctx), 0);
  assert.ok(Array.isArray(JSON.parse(shippedSent(ctx)!)));
  assert.ok(ctx.out_lines.some((l) => l.includes("the team keeps its own commits")), ctx.out_lines.join("\n"));
});

// T-56, contract: what the host says of the lag and of the "nothing to do" reasons is printed before the signing question, bounded,
// and refuses nothing. A host that says nothing (an older one, or no lag known) prints nothing about it.
test("ship says that the stack is behind its base, by how many commits, and the reasons found since the last QA, and still ships", async () => {
  chain(["T-1.1", "a.txt"]);
  const rules = (over: Record<string, unknown>) => [ticket({ subtasks: [sub(1, "The API")], ...over }), creates("main", "agent/T-1.1", url(1))];
  const reasons = [{ tip: "abcdef012345", reason: "the renamed helper is not used by this ticket\x1b[2K" }];
  const said = plainContext({ rules: rules({ behind: 3, nothingToDo: reasons }), answers: [1] });
  assert.equal(await ship(said), 0);
  const at = (frag: string) => said.out_lines.findIndex((l) => l.includes(frag));
  assert.ok(at("3 commits") >= 0 && at("abcdef012345") >= 0, JSON.stringify(said.out_lines));
  assert.ok(at("3 commits") < at("agent/T-1.1:") && at("abcdef012345") < at("agent/T-1.1:"), "said before the signing list");
  assert.ok(shippedSent(said) !== null);
  assert.ok(!said.out_lines.some((l) => CONTROL.test(l) && l.includes("abcdef012345")));
  // A stack that is not behind and has no reason says nothing of the kind.
  const quiet = plainContext({ rules: rules({ behind: 0 }), answers: [1] });
  assert.equal(await ship(quiet), 0);
  assert.ok(!quiet.out_lines.some((l) => /behind|nothing to do/i.test(l)), JSON.stringify(quiet.out_lines));
  // A count that is not one (a host that says something else) is not said, and refuses nothing.
  const odd = plainContext({ rules: rules({ behind: "many" }), answers: [1] });
  assert.equal(await ship(odd), 0);
  assert.ok(!odd.out_lines.some((l) => /behind/i.test(l)));
});

test("ship bounds the reasons it says: twenty lines of three hundred characters", async () => {
  chain(["T-1.1", "a.txt"]);
  const many = Array.from({ length: 25 }, (_, i) => ({ tip: `tip${i + 1}`.padEnd(12, "0"), reason: "x".repeat(i === 0 ? 1000 : 5) }));
  const said = plainContext({ rules: [ticket({ subtasks: [sub(1, "The API")], nothingToDo: many }), creates("main", "agent/T-1.1", url(1))], answers: [1] });
  assert.equal(await ship(said), 0);
  const shown = said.out_lines.filter((l) => /^ {2}tip\d+0+: /.test(l));
  assert.equal(shown.length, 20);
  assert.ok(shown.every((l) => l.length <= 2 + 12 + 2 + 300));
});
