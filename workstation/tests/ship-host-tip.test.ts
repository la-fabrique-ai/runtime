// T-182 : relivrer un ticket depuis un autre poste. L'hôte garde le dernier sommet signé que chaque livraison a poussé ;
// un poste sans trace locale (refs/forge/shipped/agent/<tâche>) le lui demande, et ne remplace ce que GitHub porte que si
// GitHub porte exactement ce sommet. Tout le reste garde le refus d'aujourd'hui. De vrais dépôts git (un par fichier),
// un ticket par test ; « le second poste » est ce clone une fois sa trace locale retirée.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ForgeError } from "../../shared/src/system/context.ts";
import { fetchAgents } from "../src/commands/git/fetch.ts";
import { cmdShip } from "../src/commands/git/ship.ts";
import { saveHost } from "../src/services/host/state.ts";
import type { ExecRule, FakeContext } from "../../tests/lib/fake-context.ts";
import { createLayout, git, hybridContext, type Layout } from "../../tests/lib/git-layout.ts";
import { rpcAnswers, rpcFails } from "../../tests/lib/fake-rpc.ts";

const T = "web";
const OR = "acme/widgets";
const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
let layout: Layout;

before(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-ship-tip-test-"));
  process.env.FORGE_HOME = tmp;
  saveHost({
    name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
    adminKey: "/keys/admin", exposure: "public", done: [],
  });
  layout = createLayout(T, OR);
});
after(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  fs.rmSync(tmp, { recursive: true, force: true });
  layout.cleanup();
});

const teamContext = (rules: ExecRule[], answers: number[]) => {
  const ctx = hybridContext({ answers, rules: [{ match: "'forge-host' 'team' 'for-repo'", stdout: "web\n" },
    { match: "'forge-host' 'team' 'task-base'", stdout: "" }, ...rules,
    { match: "'forge-host' 'team' 'repositories'", stdout: `${JSON.stringify({ version: 1, repositories: [{ name: "web", repo: OR, deployKey: false, base: "main" }] })}\n` }] });
  const pick = ctx.prompt.pick.bind(ctx.prompt);
  ctx.prompt.pick = (label, items, initial) =>
    label.startsWith("Text of ") ? (ctx.err_lines.push(`${label}> auto`), Promise.resolve(1)) : pick(label, items, initial);
  return ctx;
};
const url = (n: number, k = 1) => `https://github.com/${OR}/pull/${n}${k}`;
const branchOf = (n: number, k = 1) => `agent/T-${n}.${k}`;
const HELLO = (...capabilities: string[]) => rpcAnswers("hello", { protocol: 1, commit: null, verbs: [], capabilities });
const WITH_TIPS = HELLO("git.shipped-tip");
const ticketRule = (n: number, subs = 1): ExecRule => ({
  match: `'forge-host' 'team' 'ticket' 'T-${n}'`,
  stdout: JSON.stringify({
    id: `T-${n}`, title: "Paginate", status: "human-review",
    stacks: [{ repository: T, base: "origin/main", specDir: null, previewed: null,
      subtasks: Array.from({ length: subs }, (_, i) => ({ id: `T-${n}.${i + 1}`, branch: branchOf(n, i + 1), text: "A", pr: null })) }],
    fixes: 0, unfinished: [], spec: null, answers: null, lastQa: null,
  }),
});
const prRule = (branch: string, u: string): ExecRule => ({
  match: `gh pr list --repo ${OR} --head ${branch} --state`, stdout: JSON.stringify([{ url: u, state: "OPEN" }]),
});
const creates = (base: string, branch: string, u: string): ExecRule => ({
  match: `gh pr create --repo ${OR} --base ${base} --head ${branch} --title`,
  stdout: `Creating pull request for ${branch} into ${base} in ${OR}\n\n${u}\n`,
});
const hostTips = (tips: Record<string, string>): ExecRule => ({
  match: "'forge-host' 'team' 'shipped-tips'",
  stdout: `${JSON.stringify({ tips: Object.fromEntries(Object.entries(tips).map(([b, tip]) => [b, { tip, at: "2026-12-24T10:00:00.000Z" }])) })}\n`,
});
const hostSays = (ctx: FakeContext, what: string) => ctx.calls.some((c) => c.join(" ").includes(`'forge-host' 'team' '${what}'`));
const pushes = (ctx: FakeContext) => ctx.calls.filter((c) => c[0] === "git" && c.includes("push"));
const onGithub = (branch: string): string => git(layout.github, "rev-parse", `refs/heads/${branch}`);
const trace = (branch: string): string | null => {
  try { return git(layout.clone, "rev-parse", "-q", "--verify", `refs/forge/shipped/${branch}`); } catch { return null; }
};
const dropTrace = (branch: string) => { if (trace(branch) !== null) git(layout.clone, "update-ref", "-d", `refs/forge/shipped/${branch}`); };
// What the delivery told the host: the signed tips it sent (the host keeps exactly these).
const tipsSent = (ctx: FakeContext, n: number): Record<string, string> => {
  const i = ctx.calls.findIndex((c) => c.join(" ").includes(`'forge-host' 'team' 'shipped' 'T-${n}'`));
  const sent = JSON.parse(ctx.execOptions[i]!.input!) as { tips?: { branch: string; tip: string }[] };
  return Object.fromEntries((sent.tips ?? []).map((t) => [t.branch, t.tip]));
};

// The team's branches of T-n: one commit each, stacked.
function team(n: number, subs = 1) {
  let below = "main";
  for (let k = 1; k <= subs; k++) {
    git(layout.container, "branch", branchOf(n, k), below);
    layout.commit(layout.container, branchOf(n, k), `t${n}-${k}.txt`);
    below = branchOf(n, k);
  }
}
// The team replaces a branch (its commit has another content) and what stands on it.
function amend(n: number, k: number, subs = 1) {
  const old = git(layout.container, "rev-parse", branchOf(n, k));
  git(layout.container, "checkout", "-q", branchOf(n, k));
  fs.appendFileSync(path.join(layout.container, `t${n}-${k}.txt`), "changed by the team\n");
  git(layout.container, "commit", "-q", "-a", "--amend", "--no-edit");
  for (let j = k + 1; j <= subs; j++) {
    git(layout.container, "rebase", "-q", "--onto", branchOf(n, j - 1), old, branchOf(n, j));
  }
  git(layout.container, "checkout", "-q", "main");
}
// Someone else pushes a commit on GitHub's branch.
function pushElsewhere(branch: string, file: string): string {
  git(layout.container, "fetch", "-q", layout.github, `refs/heads/${branch}`);
  git(layout.container, "checkout", "-q", "-b", `else-${file}`, "FETCH_HEAD");
  layout.commit(layout.container, `else-${file}`, file);
  git(layout.container, "push", "-q", layout.github, `else-${file}:refs/heads/${branch}`);
  git(layout.container, "checkout", "-q", "main");
  return git(layout.github, "rev-parse", `refs/heads/${branch}`);
}
// Another committer date: the signed commits are not the team's, as a signature makes them.
const shipAt = async (ctx: FakeContext, n: number, date: string) => {
  process.env.GIT_COMMITTER_DATE = date;
  try {
    await fetchAgents(teamContext([], []), { cwd: layout.clone });
    return await cmdShip(ctx, `T-${n}`, { cwd: layout.clone, sign: false });
  } finally { delete process.env.GIT_COMMITTER_DATE; }
};
// The first delivery of T-n, from this clone (the first machine); returns what GitHub holds and what the host was told.
async function deliver(n: number, subs = 1) {
  team(n, subs);
  const rules = [ticketRule(n, subs), WITH_TIPS, ...Array.from({ length: subs }, (_, i) =>
    creates(i === 0 ? "main" : branchOf(n, i), branchOf(n, i + 1), url(n, i + 1)))];
  const ctx = teamContext(rules, [1]);
  assert.equal(await shipAt(ctx, n, "2031-01-01T00:00:00Z"), 0);
  return { github: Object.fromEntries(Array.from({ length: subs }, (_, i) => [branchOf(n, i + 1), onGithub(branchOf(n, i + 1))])), told: tipsSent(ctx, n) };
}
// The second delivery, after the team replaced the branches: the open pull requests are found, one question.
const again = (n: number, extra: ExecRule[], subs = 1) => teamContext([ticketRule(n, subs), ...Array.from({ length: subs }, (_, i) => prRule(branchOf(n, i + 1), url(n, i + 1))), ...extra], [1, 1]);

test("the delivery tells the host the signed tip it pushed for each branch, when the host can keep it", async () => {
  const { github, told } = await deliver(1);
  assert.deepEqual(told, github);
  assert.equal(trace(branchOf(1)), github[branchOf(1)]);
});

test("T-158 from a second machine: no local trace, the host's tip is what GitHub holds: delivered again under that lease, the local trace written", async () => {
  const { github, told } = await deliver(2);
  amend(2, 1);
  dropTrace(branchOf(2));
  const ctx = again(2, [WITH_TIPS, hostTips(told)]);
  assert.equal(await shipAt(ctx, 2, "2032-01-01T00:00:00Z"), 0);
  assert.notEqual(onGithub(branchOf(2)), github[branchOf(2)]);
  assert.ok(pushes(ctx).some((c) => c.includes(`--force-with-lease=refs/heads/${branchOf(2)}:${github[branchOf(2)]}`)), JSON.stringify(pushes(ctx)));
  assert.equal(trace(branchOf(2)), onGithub(branchOf(2)));
  // The host is told the new tip: the next machine can do the same.
  assert.deepEqual(tipsSent(ctx, 2), { [branchOf(2)]: onGithub(branchOf(2)) });
});

test("no local trace and a tip of the host that is not GitHub's: refused with the commits named, nothing pushed", async () => {
  const { github, told } = await deliver(3);
  const extra = pushElsewhere(branchOf(3), "z3.txt");
  amend(3, 1);
  dropTrace(branchOf(3));
  const ctx = again(3, [WITH_TIPS, hostTips(told)]);
  await assert.rejects(shipAt(ctx, 3, "2032-01-01T00:00:00Z"), (e: unknown) => e instanceof ForgeError && /^nothing shipped: /.test(e.message));
  assert.ok(ctx.out_lines.some((l) => / add z3\.txt$/.test(l)), ctx.out_lines.join("\n"));
  assert.deepEqual(pushes(ctx), []);
  assert.equal(onGithub(branchOf(3)), extra);
  assert.notEqual(extra, github[branchOf(3)]);
  // Another tip than what GitHub holds: not a proof either.
  const other = again(3, [WITH_TIPS, hostTips({ [branchOf(3)]: git(layout.container, "rev-parse", "main") })]);
  await assert.rejects(shipAt(other, 3, "2032-01-01T00:00:00Z"), /nothing shipped/);
  assert.deepEqual(pushes(other), []);
});

test("a host without the capability, or that does not answer hello: the refusal of before, and it is not asked", async () => {
  const { told } = await deliver(4);
  amend(4, 1);
  dropTrace(branchOf(4));
  const before = onGithub(branchOf(4));
  for (const hello of [HELLO(), HELLO("git.align"), rpcFails("hello", 255, "ssh: connect failed")]) {
    const ctx = again(4, [hello, hostTips(told)]);
    await assert.rejects(shipAt(ctx, 4, "2032-01-01T00:00:00Z"), (e: unknown) => e instanceof ForgeError && /^nothing shipped: /.test(e.message));
    assert.ok(!hostSays(ctx, "shipped-tips"));
    assert.deepEqual(pushes(ctx), []);
    assert.equal(onGithub(branchOf(4)), before);
  }
});

test("a host that cannot answer the read, or answers something that is not a tip: the refusal of before, never a proof", async () => {
  const { told } = await deliver(5);
  amend(5, 1);
  dropTrace(branchOf(5));
  const before = onGithub(branchOf(5));
  const b = branchOf(5);
  const tip = told[b]!;
  const entry = (v: unknown) => JSON.stringify({ tips: { [b]: v } });
  const answers: ExecRule[] = [
    { match: "'forge-host' 'team' 'shipped-tips'", code: 1, stderr: "forge-host: unknown command" },
    { match: "'forge-host' 'team' 'shipped-tips'", stdout: "not json" },
    { match: "'forge-host' 'team' 'shipped-tips'", stdout: JSON.stringify({ tips: { [b]: tip } }) },
    { match: "'forge-host' 'team' 'shipped-tips'", stdout: entry({ tip: tip.toUpperCase(), at: "x" }) },
    { match: "'forge-host' 'team' 'shipped-tips'", stdout: entry({ tip: tip.slice(0, 12), at: "x" }) },
    { match: "'forge-host' 'team' 'shipped-tips'", stdout: entry({ tip: `${tip}\n--force`, at: "x" }) },
    { match: "'forge-host' 'team' 'shipped-tips'", stdout: entry({ tip: [tip], at: "x" }) },
    { match: "'forge-host' 'team' 'shipped-tips'", stdout: JSON.stringify({ tips: { [b]: { tip, at: "x" } }, run: "id" }) },
    // A branch that was not asked about, with a value that is GitHub's: still no proof for the one asked.
    { match: "'forge-host' 'team' 'shipped-tips'", stdout: JSON.stringify({ tips: { [b]: { tip, at: "x" }, "agent/T-99.1": { tip, at: "x" } } }) },
    { match: "'forge-host' 'team' 'shipped-tips'", stdout: JSON.stringify({ tips: { main: { tip, at: "x" } } }) },
    { match: "'forge-host' 'team' 'shipped-tips'", stdout: JSON.stringify([{ branch: b, tip }]) },
  ];
  for (const answer of answers) {
    const ctx = again(5, [WITH_TIPS, answer]);
    await assert.rejects(shipAt(ctx, 5, "2032-01-01T00:00:00Z"), /nothing shipped/, answer.stdout);
    assert.deepEqual(pushes(ctx), [], answer.stdout);
    assert.equal(onGithub(b), before);
  }
});

test("a local trace keeps the hand over the host: its lease is used, and the host is not asked", async () => {
  const { github } = await deliver(6);
  amend(6, 1);
  // The host says something else; this clone's own trace is what GitHub holds.
  const ctx = again(6, [WITH_TIPS, hostTips({ [branchOf(6)]: "f".repeat(40) })]);
  assert.equal(await shipAt(ctx, 6, "2032-01-01T00:00:00Z"), 0);
  assert.ok(!hostSays(ctx, "shipped-tips"));
  assert.ok(pushes(ctx).some((c) => c.includes(`--force-with-lease=refs/heads/${branchOf(6)}:${github[branchOf(6)]}`)));
});

test("a stale local trace is not replaced by the host's word: GitHub holds a commit more, so it is refused", async () => {
  await deliver(7);
  const extra = pushElsewhere(branchOf(7), "z7.txt");
  amend(7, 1);
  const ctx = again(7, [WITH_TIPS, hostTips({ [branchOf(7)]: extra })]);
  await assert.rejects(shipAt(ctx, 7, "2032-01-01T00:00:00Z"), /nothing shipped/);
  assert.ok(!hostSays(ctx, "shipped-tips"));
  assert.deepEqual(pushes(ctx), []);
  assert.equal(onGithub(branchOf(7)), extra);
});

test("a stack is judged branch by branch: the host knows the bottom only, nothing is pushed; it knows both, both are replaced", async () => {
  const { github, told } = await deliver(8, 2);
  amend(8, 1, 2);
  for (const k of [1, 2]) dropTrace(branchOf(8, k));
  const partial = again(8, [WITH_TIPS, hostTips({ [branchOf(8, 1)]: told[branchOf(8, 1)]! })], 2);
  await assert.rejects(shipAt(partial, 8, "2032-01-01T00:00:00Z"), /nothing shipped/);
  assert.deepEqual(pushes(partial), []);
  assert.deepEqual([onGithub(branchOf(8, 1)), onGithub(branchOf(8, 2))], [github[branchOf(8, 1)], github[branchOf(8, 2)]]);
  const whole = again(8, [WITH_TIPS, hostTips(told)], 2);
  assert.equal(await shipAt(whole, 8, "2032-01-01T00:00:00Z"), 0);
  for (const k of [1, 2]) assert.notEqual(onGithub(branchOf(8, k)), github[branchOf(8, k)]);
  assert.equal(git(layout.github, "rev-parse", `${branchOf(8, 2)}~1`), onGithub(branchOf(8, 1)));
});
