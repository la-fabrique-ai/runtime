// T-198.2 : relivrer depuis un second poste sans trace ni sommet de l'hôte (le cas de T-180) : les commits de GitHub sont
// reconnus pour siens par leur signature, la commande demande (défaut non), le push garde son bail. Et chaque push dit son
// sommet à l'hôte, même quand le geste « livré » est refusé. Tout le reste garde le refus d'aujourd'hui. De vrais dépôts git (un par fichier),
// un ticket par test ; « le second poste » est ce clone une fois sa trace locale retirée.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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

const hasKeygen = (() => { try { execFileSync("ssh-keygen", ["-?"], { stdio: "ignore" }); return true; } catch (e) { return (e as { status?: number }).status !== undefined; } })();
const skip = !hasKeygen && "ssh-keygen not available";
const T = "web";
const OR = "acme/widgets";
const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
let layout: Layout;

before(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-ship-own-test-"));
  process.env.FORGE_HOME = tmp;
  saveHost({
    name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
    adminKey: "/keys/admin", exposure: "public", done: [],
  });
  layout = createLayout(T, OR);
  if (hasKeygen) {
    for (const name of ["mine", "other"]) execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", path.join(tmp, name)]);
    git(layout.clone, "config", "gpg.format", "ssh");
    git(layout.clone, "config", "user.signingkey", path.join(tmp, "mine.pub"));
  }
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
const ON_PUSH = HELLO("git.shipped-tip", "git.shipped-tip-on-refusal");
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
    return await cmdShip(ctx, `T-${n}`, { cwd: layout.clone, sign: true });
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

// The delivery from the second machine: no trace, no tip of the host; the answers are the ones of the questions, in order
// (replace your own commits?, sign and push?).
const second = (n: number, answers: number[], extra: ExecRule[] = [], subs = 1, tty = true) => {
  const ctx = hybridContext({ answers, tty, rules: [{ match: "'forge-host' 'team' 'for-repo'", stdout: "web\n" },
    { match: "'forge-host' 'team' 'task-base'", stdout: "" }, ticketRule(n, subs),
    ...Array.from({ length: subs }, (_, i) => prRule(branchOf(n, i + 1), url(n, i + 1))), ...extra, HELLO(),
    { match: "'forge-host' 'team' 'repositories'", stdout: `${JSON.stringify({ version: 1, repositories: [{ name: "web", repo: OR, deployKey: false, base: "main" }] })}\n` }] });
  const pick = ctx.prompt.pick.bind(ctx.prompt);
  ctx.prompt.pick = (label, items, initial) =>
    label.startsWith("Text of ") ? (ctx.err_lines.push(`${label}> auto`), Promise.resolve(1)) : pick(label, items, initial);
  return ctx;
};
const asked = (ctx: FakeContext) => ctx.err_lines.filter((l) => l.startsWith("Replace "));
// What the proof ran: git's check of a signature, with the signers file of this machine's key.
const verified = (ctx: FakeContext) => ctx.calls.some((c) => c.some((a) => a.startsWith("gpg.ssh.allowedSignersFile=")));
const deliverSigned = async (n: number, subs = 1) => {
  team(n, subs);
  const ctx = teamContext([ticketRule(n, subs), WITH_TIPS, ...Array.from({ length: subs }, (_, i) =>
    creates(i === 0 ? "main" : branchOf(n, i), branchOf(n, i + 1), url(n, i + 1)))], [1]);
  assert.equal(await shipAt(ctx, n, "2031-01-01T00:00:00Z"), 0);
  return Object.fromEntries(Array.from({ length: subs }, (_, i) => [branchOf(n, i + 1), onGithub(branchOf(n, i + 1))]));
};
// The state of T-180: delivered from the first machine, replaced by the team since, and this clone has no trace.
async function t180(n: number, subs = 1) {
  const github = await deliverSigned(n, subs);
  amend(n, 1, subs);
  for (let k = 1; k <= subs; k++) dropTrace(branchOf(n, k));
  return github;
}

test("T-180 from a second machine: its own signed commits are proved, one question, yes: replaced under the lease it read", { skip }, async () => {
  const github = await t180(20);
  const ctx = second(20, [2, 1]);
  assert.equal(await shipAt(ctx, 20, "2032-01-01T00:00:00Z"), 0);
  assert.equal(asked(ctx).length, 1, ctx.err_lines.join("\n"));
  assert.ok(ctx.out_lines.some((l) => /yours \(a valid signature of this machine's key\)/.test(l)), ctx.out_lines.join("\n"));
  assert.notEqual(onGithub(branchOf(20)), github[branchOf(20)]);
  assert.ok(pushes(ctx).some((c) => c.includes(`--force-with-lease=refs/heads/${branchOf(20)}:${github[branchOf(20)]}`)), JSON.stringify(pushes(ctx)));
  assert.equal(trace(branchOf(20)), onGithub(branchOf(20)));
});

test("the question is no unless it is a yes: a no, or no terminal, signs and pushes nothing", { skip }, async () => {
  const github = await t180(21);
  const no = second(21, [1]);
  await assert.rejects(shipAt(no, 21, "2032-01-01T00:00:00Z"), (e: unknown) => e instanceof ForgeError && /^nothing shipped: /.test(e.message));
  assert.equal(asked(no).length, 1);
  assert.match(asked(no)[0]!, /\[no \| yes\] \(opens on 1\)/);
  const none = second(21, [2, 1], [], 1, false);
  await assert.rejects(shipAt(none, 21, "2032-01-01T00:00:00Z"), /nothing shipped/);
  for (const ctx of [no, none]) {
    assert.deepEqual(pushes(ctx), []);
    assert.ok(!ctx.calls.some((c) => c[0] === "git" && c.includes("worktree")), "nothing signed");
  }
  assert.equal(onGithub(branchOf(21)), github[branchOf(21)]);
});

test("a commit of GitHub that is not signed by this key among proved ones: the whole refusal, the commit named, nothing pushed", { skip }, async () => {
  await t180(22);
  const extra = pushElsewhere(branchOf(22), "z22.txt");
  const ctx = second(22, [2, 1]);
  await assert.rejects(shipAt(ctx, 22, "2032-01-01T00:00:00Z"), (e: unknown) => e instanceof ForgeError && /someone else/.test(e.message));
  assert.ok(ctx.out_lines.some((l) => / add z22\.txt$/.test(l)), ctx.out_lines.join("\n"));
  assert.ok(verified(ctx));
  assert.equal(asked(ctx).length, 0);
  assert.deepEqual(pushes(ctx), []);
  assert.equal(onGithub(branchOf(22)), extra);
});

test("commits signed by another key than this machine's: refused, nothing pushed", { skip }, async () => {
  const github = await t180(23);
  git(layout.clone, "config", "user.signingkey", path.join(tmp, "other.pub"));
  try {
    const ctx = second(23, [2, 1]);
    await assert.rejects(shipAt(ctx, 23, "2032-01-01T00:00:00Z"), /someone else/);
    assert.deepEqual(pushes(ctx), []);
  } finally { git(layout.clone, "config", "user.signingkey", path.join(tmp, "mine.pub")); }
  assert.equal(onGithub(branchOf(23)), github[branchOf(23)]);
});

test("a private key without its public key: refused with the reason, nothing pushed", { skip }, async () => {
  await t180(24);
  const lonely = path.join(tmp, "lonely");
  fs.copyFileSync(path.join(tmp, "mine"), lonely);
  git(layout.clone, "config", "user.signingkey", lonely);
  try {
    const ctx = second(24, [2, 1]);
    await assert.rejects(shipAt(ctx, 24, "2032-01-01T00:00:00Z"), /someone else/);
    assert.ok(ctx.out_lines.some((l) => /public key/.test(l)), ctx.out_lines.join("\n"));
    assert.deepEqual(pushes(ctx), []);
  } finally { git(layout.clone, "config", "user.signingkey", path.join(tmp, "mine.pub")); }
});

test("the local trace keeps the hand: the signature is not checked, no question", { skip }, async () => {
  const github = await deliverSigned(25);
  amend(25, 1);
  const ctx = second(25, [1]);
  assert.equal(await shipAt(ctx, 25, "2032-01-01T00:00:00Z"), 0);
  assert.ok(!verified(ctx));
  assert.equal(asked(ctx).length, 0);
  assert.ok(pushes(ctx).some((c) => c.includes(`--force-with-lease=refs/heads/${branchOf(25)}:${github[branchOf(25)]}`)));
});

test("the tip of the host keeps the hand: the signature is not checked, no question", { skip }, async () => {
  const github = await t180(26);
  const ctx = second(26, [1], [WITH_TIPS, hostTips(github)]);
  assert.equal(await shipAt(ctx, 26, "2032-01-01T00:00:00Z"), 0);
  assert.ok(!verified(ctx));
  assert.equal(asked(ctx).length, 0);
});

test("GitHub moves between the read and the push: the lease refuses, nothing is overwritten", { skip }, async () => {
  const github = await t180(27);
  const ctx = second(27, [2, 1]);
  const exec = ctx.exec.bind(ctx);
  let moved: string | null = null;
  ctx.exec = (argv, o) => {
    if (moved === null && argv[0] === "git" && argv.includes("push")) moved = pushElsewhere(branchOf(27), "z27.txt");
    return exec(argv, o);
  };
  await assert.rejects(shipAt(ctx, 27, "2032-01-01T00:00:00Z"), /moved since the last ship: nothing was overwritten/);
  assert.equal(onGithub(branchOf(27)), moved);
  assert.notEqual(moved, github[branchOf(27)]);
});

test("a push that the host's refusal of « shipped » follows: the tip was told at the push", { skip }, async () => {
  team(30);
  const ctx = teamContext([ticketRule(30), ON_PUSH, creates("main", branchOf(30), url(30)),
    { match: "'forge-host' 'team' 'shipped' 'T-30'", code: 1, stderr: "only a reviewed ticket is shipped" }], [1]);
  await shipAt(ctx, 30, "2031-01-01T00:00:00Z");
  const sent = ctx.calls.flatMap((c, i) => c.join(" ").includes("'team' 'shipped' 'T-30'") ? [JSON.parse(ctx.execOptions[i]!.input!) as { tips?: { branch: string; tip: string }[]; prs?: unknown }] : []);
  // The first call is the push's own: tips alone; the last is the end of the delivery.
  assert.deepEqual(sent[0], { tips: [{ branch: branchOf(30), tip: onGithub(branchOf(30)) }] });
  assert.equal(sent.length, 2);
});

test("a host without the capability is told nothing at the push; a host that fails does not stop the delivery", { skip }, async () => {
  team(31);
  const old = teamContext([ticketRule(31), WITH_TIPS, creates("main", branchOf(31), url(31))], [1]);
  assert.equal(await shipAt(old, 31, "2031-01-01T00:00:00Z"), 0);
  assert.equal(old.calls.filter((c) => c.join(" ").includes("'team' 'shipped' 'T-31'")).length, 1);
  team(32);
  const mute = teamContext([ticketRule(32), rpcFails("hello", 255, "ssh: connect failed"), creates("main", branchOf(32), url(32))], [1]);
  assert.equal(await shipAt(mute, 32, "2031-01-01T00:00:00Z"), 0);
  team(33);
  const failing = teamContext([ticketRule(33), ON_PUSH, creates("main", branchOf(33), url(33)),
    { match: "'forge-host' 'team' 'shipped' 'T-33'", code: 255, stderr: "ssh: connect failed" }], [1]);
  await shipAt(failing, 33, "2031-01-01T00:00:00Z");
  assert.equal(onGithub(branchOf(33)).length, 40);
  assert.ok(failing.err_lines.some((l) => /was not told that/.test(l)), failing.err_lines.join("\n"));
});

test("a push that fails in the middle of a stack: the host was told the branches already pushed", { skip }, async () => {
  team(34, 2);
  const ctx = teamContext([ticketRule(34, 2), ON_PUSH, creates("main", branchOf(34, 1), url(34, 1)), creates(branchOf(34, 1), branchOf(34, 2), url(34, 2))], [1]);
  const exec = ctx.exec.bind(ctx);
  ctx.exec = (argv, o) => argv[0] === "git" && argv.includes("push") && argv.some((a) => a.endsWith(`:refs/heads/${branchOf(34, 2)}`))
    ? Promise.resolve({ code: 1, stdout: "", stderr: "remote: boom" }) : exec(argv, o);
  await assert.rejects(shipAt(ctx, 34, "2031-01-01T00:00:00Z"), /git push failed/);
  const sent = ctx.calls.flatMap((c, i) => c.join(" ").includes("'team' 'shipped' 'T-34'") ? [JSON.parse(ctx.execOptions[i]!.input!) as { tips: { branch: string }[] }] : []);
  assert.deepEqual(sent.map((s) => s.tips.map((t) => t.branch)), [[branchOf(34, 1)]]);
});
