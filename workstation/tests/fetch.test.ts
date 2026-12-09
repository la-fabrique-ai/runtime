import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdFetch } from "../src/commands/git/fetch.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import type { ExecRule, FakeContext } from "../../tests/lib/fake-context.ts";
import { createLayout, git, hybridContext, type Layout } from "../../tests/lib/git-layout.ts";

// The host answers `forge team for-repo` with the team the layout stands for.
const teamContext = (opts: NonNullable<Parameters<typeof hybridContext>[0]> = {}) =>
  hybridContext({ ...opts, rules: [{ match: "'forge-host' 'team' 'for-repo'", stdout: "web\n" }, ...(opts.rules ?? []), { match: "'forge-host' 'team' 'repositories'", stdout: `${JSON.stringify({ version: 1, repositories: [{ name: "web", repo: "acme/widgets", deployKey: false, base: "main" }] })}\n` }] });

const T = "web";
// The clone's remote for the team.
const C = "forge-web";
const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
let layout: Layout;

beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-fetch-"));
  process.env.FORGE_HOME = tmp;
  layout = createLayout(T);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
  layout.cleanup();
});

const host = (name: string): LaptopHost => ({
  name, kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
});

const taskBase = (stdout: string) => ({ match: `'forge-host' 'team' 'task-base' '${T}'`, stdout });
// The task listing, without the lines about the remote and the fetches.
const listing = (ctx: FakeContext) => ctx.out_lines.filter((l) => !l.endsWith("…") && !/^(Added|Fixed) remote /.test(l));
const warning = (name: string) =>
  `WARNING: tag ${name} hides the branch ${name} in git commands: delete it (git tag -d ${name}) unless you made it`;

test("the first fetch adds the forge remote, says so, and lists the tasks", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/login", "a.txt", "b.txt");
  layout.commit(layout.container, "agent/docs", "c.txt");
  const ctx = teamContext({ rules: [taskBase("docs\torigin/main\nlogin\torigin/main\n")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.equal(git(layout.clone, "config", `remote.${C}.url`), `forge-local:team-${T}`);
  assert.deepEqual(ctx.out_lines, [
    `Added remote ${C} (the agents' mirror of ${T} on forge-local) to this clone.`,
    `Fetching ${C}…`,
    "Fetching origin…",
    "agent/docs  1 commit on origin/main",
    "agent/login  2 commits on origin/main",
  ]);
  // Fetched again, the remote is as it should be: nothing to say about it.
  const again = teamContext({ rules: [taskBase("docs\torigin/main\nlogin\torigin/main\n")] });
  assert.equal(await cmdFetch(again, { cwd: layout.clone }), 0);
  assert.equal(again.out_lines[0], `Fetching ${C}…`);
});

test("a task with a shipped commit and a new one says 1 not shipped", async () => {
  saveHost(host("forge-local"));
  const first = layout.commit(layout.container, "agent/login", "a.txt");
  layout.commit(layout.container, "agent/login", "b.txt");
  // The first commit reached GitHub as origin/agent/login.
  git(layout.container, "push", "-q", layout.github, `${first}:refs/heads/agent/login`);
  const ctx = teamContext({ rules: [taskBase("login\torigin/main\n")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.deepEqual(listing(ctx), ["agent/login  2 commits on origin/main, 1 not shipped"]);
});

test("a single-branch clone still gets GitHub's agent branches", async () => {
  saveHost(host("forge-local"));
  git(layout.clone, "config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/main");
  const first = layout.commit(layout.container, "agent/login", "a.txt");
  layout.commit(layout.container, "agent/login", "b.txt");
  git(layout.container, "push", "-q", layout.github, `${first}:refs/heads/agent/login`);
  const ctx = teamContext({ rules: [taskBase("login\torigin/main\n")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.equal(git(layout.clone, "rev-parse", "refs/remotes/origin/agent/login"), first);
  assert.deepEqual(listing(ctx), ["agent/login  2 commits on origin/main, 1 not shipped"]);
  // Deleted on GitHub (merged, say), it is pruned like any other.
  git(layout.github, "update-ref", "-d", "refs/heads/agent/login");
  assert.equal(await cmdFetch(teamContext({ rules: [taskBase("login\torigin/main\n")] }), { cwd: layout.clone }), 0);
  assert.throws(() => git(layout.clone, "rev-parse", "-q", "--verify", "refs/remotes/origin/agent/login"));
  assert.equal(git(layout.clone, "config", "--get-all", "remote.origin.fetch"), "+refs/heads/main:refs/remotes/origin/main");
});

test("a task without a recorded base is assumed to start from main", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/login", "a.txt");
  const ctx = teamContext({ rules: [taskBase("")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.deepEqual(listing(ctx), ["agent/login  1 commit on main (assumed)"]);
});

test("a tag or SHA base is listed as ship reads it: main, assumed", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/login", "a.txt");
  layout.commit(layout.container, "agent/docs", "b.txt");
  const ctx = teamContext({ rules: [taskBase("docs\t0123abcd\nlogin\tv1.0\n")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.deepEqual(listing(ctx), [
    "agent/docs  1 commit on main (assumed, started from 0123abcd)",
    "agent/login  1 commit on main (assumed, started from v1.0)",
  ]);
});

test("without origin/main, a task with no recorded base reads as main's base gone", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/login", "a.txt");
  git(layout.clone, "update-ref", "-d", "refs/remotes/origin/main");
  git(layout.clone, "config", "remote.origin.fetch", "+refs/heads/agent/*:refs/remotes/origin/agent/*");
  const ctx = teamContext({ rules: [taskBase("")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.deepEqual(listing(ctx), ["agent/login  base main (assumed) is gone"]);
});

test("a base that is another agent branch counts against that branch", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/first", "a.txt");
  git(layout.container, "branch", "agent/second", "agent/first");
  layout.commit(layout.container, "agent/second", "b.txt");
  const ctx = teamContext({ rules: [taskBase("second\tagent/first\n")] });
  await cmdFetch(ctx, { cwd: layout.clone });
  assert.deepEqual(listing(ctx), [
    "agent/first  1 commit on main (assumed)",
    "agent/second  1 commit on agent/first",
  ]);
});

// Un projet (forge à tickets) : `for-repo` répond le nom du dépôt, `task-base`
// les sous-tâches de ses branches agent/T-<n>.<m>, empilées ou non.
test("a project's sub-task branches, T-1.2 stacked on T-1.1, list with their bases", async () => {
  saveHost(host("forge-local"));
  git(layout.container, "branch", "agent/T-1.1", "main");
  layout.commit(layout.container, "agent/T-1.1", "a.txt");
  git(layout.container, "branch", "agent/T-1.2", "agent/T-1.1");
  layout.commit(layout.container, "agent/T-1.2", "b.txt", "c.txt");
  const ctx = teamContext({ rules: [taskBase("T-1.1\torigin/main\nT-1.2\tagent/T-1.1\n")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.equal(git(layout.clone, "config", `remote.${C}.uploadpack`), `forge-host team upload-pack ${T}`);
  assert.deepEqual(listing(ctx), [
    "agent/T-1.1  1 commit on origin/main",
    "agent/T-1.2  2 commits on agent/T-1.1",
  ]);
});

test("the host of the clone's forge remote is used without asking", async () => {
  saveHost(host("forge-a"));
  saveHost(host("forge-b"));
  git(layout.clone, "remote", "add", C, `forge-b:team-${T}`);
  layout.commit(layout.container, "agent/login", "a.txt");
  const ctx = teamContext({ rules: [taskBase("login\torigin/main\n")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.ok(!ctx.err_lines.some((l) => l.startsWith("Host>")), "no host question");
  const ssh = ctx.calls.find((c) => c[0] === "ssh");
  assert.ok(ssh?.includes("forge-b"));
  // A remote added by hand lacks uploadpack and tagOpt: fixed, and said.
  assert.equal(ctx.out_lines[0], `Fixed remote ${C} (the agents' mirror of ${T} on forge-b) in this clone.`);
  assert.equal(listing(ctx).length, 1);
});

test("a base that no longer exists is reported and the other tasks still list", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/login", "a.txt");
  layout.commit(layout.container, "agent/docs", "b.txt");
  const ctx = teamContext({ rules: [taskBase("docs\torigin/main\nlogin\torigin/gone-branch\n")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.deepEqual(listing(ctx), [
    "agent/docs  1 commit on origin/main",
    "agent/login  base origin/gone-branch is gone",
  ]);
});

test("--host wins over the clone's remote, which is repointed", async () => {
  saveHost(host("forge-a"));
  saveHost(host("forge-b"));
  git(layout.clone, "remote", "add", C, `forge-a:team-${T}`);
  const ctx = teamContext({ rules: [taskBase("")] });
  assert.equal(await cmdFetch(ctx, { host: "forge-b", cwd: layout.clone }), 0);
  assert.equal(git(layout.clone, "config", `remote.${C}.url`), `forge-b:team-${T}`);
  assert.ok(ctx.calls.find((c) => c[0] === "ssh")?.includes("forge-b"));
  assert.ok(ctx.out_lines.includes(`Fixed remote ${C} (the agents' mirror of ${T} on forge-b) in this clone.`));
});

test("a remote host that hosts.json does not list falls back to the only host", async () => {
  saveHost(host("forge-b"));
  git(layout.clone, "remote", "add", C, `forge-old:team-${T}`);
  const ctx = teamContext({ rules: [taskBase("")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.ok(!ctx.err_lines.some((l) => l.startsWith("Host>")), "no host question");
  assert.equal(git(layout.clone, "config", `remote.${C}.url`), `forge-b:team-${T}`);
});

test("the container's tags stay out of the clone", async () => {
  saveHost(host("forge-local"));
  const sha = layout.commit(layout.container, "agent/login", "a.txt");
  for (const name of ["origin/main", "v9"]) git(layout.container, "tag", name, sha);
  const ctx = teamContext({ rules: [taskBase("login\torigin/main\n")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.equal(git(layout.clone, "tag", "-l"), "");
  assert.equal(git(layout.clone, "config", `remote.${C}.tagOpt`), "--no-tags");
  assert.deepEqual(listing(ctx), ["agent/login  1 commit on origin/main"]);
});

test("tags of the clone that hide the refs fetch reads are warned about, and change nothing", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/login", "a.txt");
  // Brought by a fetch from before forge set tagOpt, say.
  const seed = git(layout.clone, "rev-parse", "HEAD");
  // refs/remotes/…: a full name stands in for its ref wherever that ref is missing.
  for (const name of ["origin/main", `${C}/agent/login`, "main", "v1.0", "refs/remotes/origin/agent/login"]) {
    git(layout.clone, "tag", name, seed);
  }
  const ctx = teamContext({ rules: [taskBase("login\torigin/main\n")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.deepEqual(ctx.err_lines.filter((l) => l.startsWith("WARNING")),
    [warning(`${C}/agent/login`), warning("main"), warning("origin/main"), warning("refs/remotes/origin/agent/login")]);
  assert.deepEqual(listing(ctx), ["agent/login  1 commit on origin/main"]);
});

test("with the developer's fetch.pruneTags, no container tag arrives and the clone's own tags stay", async () => {
  saveHost(host("forge-local"));
  // A usual pair in a developer's ~/.gitconfig.
  git(layout.clone, "config", "fetch.prune", "true");
  git(layout.clone, "config", "fetch.pruneTags", "true");
  git(layout.clone, "tag", "dev-own-tag", "HEAD");
  const sha = layout.commit(layout.container, "agent/login", "a.txt");
  for (const name of ["origin/main", "main", "v9"]) git(layout.container, "tag", name, sha);
  const ctx = teamContext({ rules: [taskBase("login\torigin/main\n")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.equal(git(layout.clone, "tag", "-l"), "dev-own-tag");
  assert.equal(git(layout.clone, "config", `remote.${C}.pruneTags`), "false");
  assert.deepEqual(listing(ctx), ["agent/login  1 commit on origin/main"]);
});

test("a container without agent branches says so", async () => {
  saveHost(host("forge-local"));
  const ctx = teamContext({ rules: [taskBase("")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.deepEqual(listing(ctx), ["no agent branches yet"]);
});

// U+009B is the 8-bit CSI: git accepts it in a ref name, a terminal reads it as an escape.
const CSI = "\u009b";

test("a task name with a C1 control is not listed raw: it is reported once, filtered", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/login", "a.txt");
  layout.commit(layout.container, `agent/evil${CSI}31m`, "b.txt");
  const ctx = teamContext({ rules: [taskBase("login\torigin/main\n")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.deepEqual(listing(ctx), [
    "skipped an agent branch whose task name is not [A-Za-z0-9._-]: agent/evil31m",
    "agent/login  1 commit on origin/main",
  ]);
  assert.ok(![...ctx.out_lines, ...ctx.err_lines].some((l) => l.includes(CSI)));
});

test("a tag with a C1 control is warned about without the control", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/login", "a.txt");
  git(layout.clone, "tag", `origin/x${CSI}31m`, git(layout.clone, "rev-parse", "HEAD"));
  const ctx = teamContext({ rules: [taskBase("login\torigin/main\n")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.ok(![...ctx.out_lines, ...ctx.err_lines].some((l) => l.includes(CSI)));
  assert.deepEqual(ctx.err_lines.filter((l) => l.startsWith("WARNING")),
    ["WARNING: tag origin/x31m hides the branch origin/x31m in git commands: delete it with git tag -d, unless you made it (its name holds control characters)"]);
});

test("a host with no team for the repository is named, with the repository, before git is asked anything", async () => {
  saveHost(host("forge-local"));
  const ctx = hybridContext({ rules: [{ match: "'forge-host' 'team' 'for-repo'", code: 1 }] });
  await assert.rejects(cmdFetch(ctx, { cwd: layout.clone }), /forge-local has no repository acme\/widgets: its project does not declare it/);
  assert.ok(!ctx.calls.some((c) => c[0] === "git" && c.includes("fetch")));
});

test("a single-agent remote from before teams stays in the clone and is said", async () => {
  saveHost(host("forge-local"));
  git(layout.clone, "remote", "add", "agent-acme-widgets", "forge-local:agent-acme-widgets");
  const ctx = teamContext({ rules: [taskBase("")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.ok(ctx.out_lines.includes("Remote agent-acme-widgets is a single-agent remote, no longer fetched: left in place."));
  assert.equal(git(layout.clone, "config", "remote.agent-acme-widgets.url"), "forge-local:agent-acme-widgets");
});

// ------------------------------------------------- forge fetch <ticket> (plan 3d, tâche 3)

const ticketReply = (over: Record<string, unknown> = {}) => ({
  match: "'forge-host' 'team' 'ticket' 'T-3'",
  stdout: JSON.stringify({
    id: "T-3", title: "Paginate", status: "human-review",
    stacks: [{ repository: T, base: "origin/main", specDir: null, subtasks: [
      { id: "T-3.1", branch: "agent/T-3.1", text: "The API", pr: null },
      { id: "T-3.2", branch: "agent/T-3.2", text: "The list", pr: null },
    ] }],
    fixes: 0, unfinished: [], spec: null, answers: null, lastQa: null, ...over,
  }),
});

test("forge fetch T-3 prints the ticket's stack, bottom first, and the command that reads it whole", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/T-3.1", "a.txt", "b.txt");
  git(layout.container, "checkout", "-q", "-b", "agent/T-3.2", "agent/T-3.1");
  for (const f of ["c.txt", "d.txt", "e.txt"]) {
    writeFileSync(join(layout.container, f), `${f}\n`);
    git(layout.container, "add", f);
    git(layout.container, "commit", "-q", "-m", f);
  }
  git(layout.container, "checkout", "-q", "main");
  // agent/T-3.2's first commit reached GitHub.
  git(layout.container, "push", "-q", layout.github, "agent/T-3.2~2:refs/heads/agent/T-3.2");
  const ctx = teamContext({ rules: [taskBase(""), ticketReply()] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone, ticket: "T-3" }), 0);
  assert.deepEqual(listing(ctx), [
    "T-3  human-review  Paginate",
    "  agent/T-3.1  2 commits on origin/main",
    "  agent/T-3.2  3 commits on agent/T-3.1, 2 not shipped",
    `Review it: git log -p refs/remotes/origin/main..refs/remotes/${C}/agent/T-3.2`,
  ]);
});

test("forge fetch T-3: a sub-task not done is said, a branch missing from the team mirror too", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/T-3.1", "a.txt");
  const ctx = teamContext({ rules: [taskBase(""), ticketReply({ unfinished: ["T-3.2"] })] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone, ticket: "T-3" }), 0);
  assert.ok(listing(ctx).includes("  agent/T-3.2  not in the team mirror"), listing(ctx).join("\n"));
  assert.ok(listing(ctx).includes("T-3 is still moving: T-3.2 not done"), listing(ctx).join("\n"));
});

test("forge fetch T-3 in a clone of another repository refuses, naming the ticket's", async () => {
  saveHost(host("forge-local"));
  const other = { ...ticketReply(), stdout: ticketReply().stdout.replace(`"repository":"${T}"`, '"repository":"api"') };
  const ctx = teamContext({ rules: [taskBase(""), other] });
  await assert.rejects(cmdFetch(ctx, { cwd: layout.clone, ticket: "T-3" }), /T-3 has no sub-task in web: its stack is in api/);
});

// #240, lot 2 : --json, une ligne après un succès : le clone et les deux commits
// de la pile, pour ne livrer qu'une révision relue ; le reste sur stderr.
test("forge fetch T-3 --json: one line with the clone, the base's commit and the top's; progress on stderr", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/T-3.1", "a.txt");
  git(layout.container, "checkout", "-q", "-b", "agent/T-3.2", "agent/T-3.1");
  writeFileSync(join(layout.container, "c.txt"), "c\n");
  git(layout.container, "add", "c.txt");
  git(layout.container, "commit", "-q", "-m", "c");
  git(layout.container, "checkout", "-q", "main");
  const ctx = teamContext({ rules: [taskBase(""), ticketReply()] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone, ticket: "T-3", json: true }), 0);
  assert.equal(ctx.out_lines.length, 1, ctx.out_lines.join("\n"));
  const sha = (ref: string) => git(layout.clone, "rev-parse", ref).trim();
  assert.deepEqual(JSON.parse(ctx.out_lines[0]!), {
    version: 1, ticket: "T-3", clonePath: git(layout.clone, "rev-parse", "--show-toplevel").trim(),
    baseSha: sha("refs/remotes/origin/main"), headSha: sha(`refs/remotes/${C}/agent/T-3.2`), unfinished: [],
  });
  // The top of the stack missing from the team mirror: no head to offer.
  const gone = teamContext({ rules: [taskBase(""), ticketReply({ stacks: [{ repository: T, base: "origin/main", specDir: null, subtasks: [
    { id: "T-3.1", branch: "agent/T-3.1", text: "The API", pr: null }, { id: "T-3.9", branch: "agent/T-3.9", text: "x", pr: null }] }],
    unfinished: ["T-3.9"] })] });
  assert.equal(await cmdFetch(gone, { cwd: layout.clone, ticket: "T-3", json: true }), 0);
  assert.deepEqual(JSON.parse(gone.out_lines.at(-1)!).headSha, null);
  assert.deepEqual(JSON.parse(gone.out_lines.at(-1)!).unfinished, ["T-3.9"]);
});
