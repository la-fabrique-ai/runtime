import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdFetch } from "../src/commands/git/fetch.ts";
import { cmdReview } from "../src/commands/git/review.ts";
import { ForgeError } from "../../shared/src/system/context.ts";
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

test("the first fetch adds the forge remote and fetches the tasks", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/login", "a.txt", "b.txt");
  layout.commit(layout.container, "agent/docs", "c.txt");
  const ctx = teamContext({ rules: [taskBase("docs\torigin/main\nlogin\torigin/main\n")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.equal(git(layout.clone, "config", `remote.${C}.url`), `forge-local:team-${T}`);
  assert.equal(git(layout.clone, "rev-parse", `refs/remotes/${C}/agent/login`), git(layout.container, "rev-parse", "agent/login"));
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
test("a project's sub-task branches, T-1.2 stacked on T-1.1, are fetched through the host's upload-pack", async () => {
  saveHost(host("forge-local"));
  git(layout.container, "branch", "agent/T-1.1", "main");
  layout.commit(layout.container, "agent/T-1.1", "a.txt");
  git(layout.container, "branch", "agent/T-1.2", "agent/T-1.1");
  layout.commit(layout.container, "agent/T-1.2", "b.txt", "c.txt");
  const ctx = teamContext({ rules: [taskBase("T-1.1\torigin/main\nT-1.2\tagent/T-1.1\n")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.equal(git(layout.clone, "config", `remote.${C}.uploadpack`), `forge-host team upload-pack ${T}`);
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
  // A remote added by hand lacks uploadpack and tagOpt: fixed.
  assert.equal(git(layout.clone, "config", `remote.${C}.uploadpack`), `forge-host team upload-pack ${T}`);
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
  const warned = ctx.err_lines.filter((l) => l.startsWith("WARNING"));
  assert.equal(warned.length, 4, warned.join("\n"));
  for (const name of [`${C}/agent/login`, "main", "origin/main", "refs/remotes/origin/agent/login"]) {
    assert.ok(warned.some((l) => l.includes(`tag ${name} `)), name);
  }
  assert.ok(!warned.some((l) => l.includes("v1.0")));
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
});

// U+009B is the 8-bit CSI: git accepts it in a ref name, a terminal reads it as an escape.
const CSI = "\u009b";

test("a task name with a C1 control is not listed raw", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/login", "a.txt");
  layout.commit(layout.container, `agent/evil${CSI}31m`, "b.txt");
  const ctx = teamContext({ rules: [taskBase("login\torigin/main\n")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.ok(listing(ctx).includes("agent/login  1 commit on origin/main"), listing(ctx).join("\n"));
  assert.ok(![...ctx.out_lines, ...ctx.err_lines].some((l) => l.includes(CSI)));
});

test("a tag with a C1 control is warned about without the control", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/login", "a.txt");
  git(layout.clone, "tag", `origin/x${CSI}31m`, git(layout.clone, "rev-parse", "HEAD"));
  const ctx = teamContext({ rules: [taskBase("login\torigin/main\n")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.ok(![...ctx.out_lines, ...ctx.err_lines].some((l) => l.includes(CSI)));
  assert.equal(ctx.err_lines.filter((l) => l.startsWith("WARNING") && l.includes("origin/x31m")).length, 1);
});

test("a host with no team for the repository is named, with the repository, before git is asked anything", async () => {
  saveHost(host("forge-local"));
  const ctx = hybridContext({ rules: [{ match: "'forge-host' 'team' 'for-repo'", code: 1 }] });
  await assert.rejects(cmdFetch(ctx, { cwd: layout.clone }), /has no repository acme\/widgets/);
  assert.ok(!ctx.calls.some((c) => c[0] === "git" && c.includes("fetch")));
});

test("a single-agent remote from before teams stays in the clone", async () => {
  saveHost(host("forge-local"));
  git(layout.clone, "remote", "add", "agent-acme-widgets", "forge-local:agent-acme-widgets");
  const ctx = teamContext({ rules: [taskBase("")] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone }), 0);
  assert.equal(git(layout.clone, "config", "remote.agent-acme-widgets.url"), "forge-local:agent-acme-widgets");
});

// ------------------------------------------------- forge fetch <ticket> (plan 3d, tâche 3)

// T-23.11: the awaited ticket T-2, whose stack the clone reads to check the branch announced for T-3.
const awaitedReply = { match: "'forge-host' 'team' 'ticket' 'T-2'", stdout: JSON.stringify({
  id: "T-2", title: "Sort", status: "pr-review", stacks: [{ repository: T, base: "origin/main", specDir: null,
    subtasks: [{ id: "T-2.1", branch: "agent/T-2.1", text: "The sort", pr: null }] }],
  fixes: 0, unfinished: [], spec: null, answers: null, lastQa: null }) };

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

// The ticket's stack counts its commits not shipped with its own git cherry, apart from the task listing.
test("forge fetch T-3 counts, per sub-task of the stack, the commits not shipped", async () => {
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
  assert.ok(listing(ctx).some((l) => l.includes("agent/T-3.2  3 commits on agent/T-3.1, 2 not shipped")), listing(ctx).join("\n"));
});

// The team's mirror is fetched before the ticket is read (its own branches,
// under forge-web/): the clone's branches, HEAD and working tree stay as they were.
test("forge fetch T-3 in a clone of another repository refuses and changes nothing of the clone", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/T-3.1", "a.txt");
  const local = () => [
    git(layout.clone, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads"),
    git(layout.clone, "rev-parse", "HEAD"),
    git(layout.clone, "status", "--porcelain"),
  ];
  const before = local();
  const other = { ...ticketReply(), stdout: ticketReply().stdout.replace(`"repository":"${T}"`, '"repository":"api"') };
  const ctx = teamContext({ rules: [taskBase(""), other] });
  // The fragment tells it from the stack's other refusal, "has no sub-task yet".
  await assert.rejects(cmdFetch(ctx, { cwd: layout.clone, ticket: "T-3" }),
    (e) => e instanceof ForgeError && /its stack is in/.test(e.message));
  assert.deepEqual(local(), before);
  assert.ok(!git(layout.clone, "for-each-ref", "--format=%(refname)").includes("api"));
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

// forge review (la-fabrique-ai/runtime#335, step 1): the stack fetched, then the user's own command, run in the ticket's
// clone on the range from its base to the top of its stack, with nothing added by forge. The "tool" here is sh, which
// writes what it received and where it ran.
test("forge review T-3 fetches the stack, then runs the user's review command on base and top, in the clone", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/T-3.1", "a.txt");
  git(layout.container, "checkout", "-q", "-b", "agent/T-3.2", "agent/T-3.1");
  writeFileSync(join(layout.container, "c.txt"), "c\n");
  git(layout.container, "add", "c.txt");
  git(layout.container, "commit", "-q", "-m", "c");
  git(layout.container, "checkout", "-q", "main");
  const seen = join(tmp, "seen.txt");
  mkdirSync(join(tmp, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(tmp, ".config", "agent-forge", "review.json"), JSON.stringify({
    command: ["sh", "-c", 'printf "%s\\n" "$PWD" "$@" > "$0"', seen, "{clone}", "--range={base}...{head}"],
  }));
  const ctx = teamContext({ rules: [taskBase(""), ticketReply()] });
  assert.equal(await cmdReview(ctx, "T-3", { cwd: layout.clone }), 0);
  const root = git(layout.clone, "rev-parse", "--show-toplevel").trim();
  assert.deepEqual(readFileSync(seen, "utf8").trim().split("\n"),
    [root, root, `--range=refs/remotes/origin/main...refs/remotes/${C}/agent/T-3.2`]);
});

test("forge review without a review command set fetches nothing and runs nothing", async () => {
  saveHost(host("forge-local"));
  const ctx = teamContext({ rules: [taskBase(""), ticketReply()] });
  await assert.rejects(cmdReview(ctx, "T-3", { cwd: layout.clone }), (e) => e instanceof ForgeError && /review\.json/.test(e.message));
  assert.equal(ctx.calls.length, 0, ctx.calls.map((c) => c.join(" ")).join("\n"));
});

// {tree} (#335): a tool that compares a folder with a reference gets the top of the stack checked out in a folder of
// its own; the human's clone does not move.
test("forge review with {tree} runs the tool in the top of the stack checked out apart from the clone, and gives it the base", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/T-3.1", "a.txt");
  git(layout.container, "checkout", "-q", "-b", "agent/T-3.2", "agent/T-3.1");
  writeFileSync(join(layout.container, "c.txt"), "c\n");
  git(layout.container, "add", "c.txt");
  git(layout.container, "commit", "-q", "-m", "c");
  git(layout.container, "checkout", "-q", "main");
  const seen = join(tmp, "seen.txt");
  mkdirSync(join(tmp, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(tmp, ".config", "agent-forge", "review.json"), JSON.stringify({
    command: ["sh", "-c", 'printf "%s\\n" "$1" "$(git -C "$1" rev-parse HEAD)" "$2" "$PWD" > "$0"', seen, "{tree}", "{base}"],
  }));
  const before = [git(layout.clone, "rev-parse", "HEAD"), git(layout.clone, "status", "--porcelain")];
  const ctx = teamContext({ rules: [taskBase(""), ticketReply()] });
  assert.equal(await cmdReview(ctx, "T-3", { cwd: layout.clone }), 0);
  const [tree, at, base, cwd] = readFileSync(seen, "utf8").trim().split("\n");
  const root = git(layout.clone, "rev-parse", "--show-toplevel").trim();
  assert.notEqual(tree, root);
  assert.equal(at, git(layout.clone, "rev-parse", `refs/remotes/${C}/agent/T-3.2`).trim());
  assert.equal(base, "refs/remotes/origin/main");
  assert.equal(realpathSync(cwd!), realpathSync(tree!));
  assert.deepEqual([git(layout.clone, "rev-parse", "HEAD"), git(layout.clone, "status", "--porcelain")], before);
});

// T-23 : un ticket qui part de la branche d'un autre se relit de son sommet, pas de la base.
test("forge fetch T-3 --json: a ticket that starts from another ticket's branch has that branch's top as its base", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/T-2.1", "a.txt");
  git(layout.container, "checkout", "-q", "-b", "agent/T-3.1", "agent/T-2.1");
  writeFileSync(join(layout.container, "c.txt"), "c\n");
  git(layout.container, "add", "c.txt");
  git(layout.container, "commit", "-q", "-m", "c");
  git(layout.container, "checkout", "-q", "main");
  const ctx = teamContext({ rules: [taskBase(""), awaitedReply, ticketReply({ stacks: [{ repository: T, base: "origin/main", specDir: null,
    startsFrom: { ticket: "T-2", branch: "agent/T-2.1" }, subtasks: [{ id: "T-3.1", branch: "agent/T-3.1", text: "The API", pr: null }] }] })] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone, ticket: "T-3", json: true }), 0);
  const sha = (ref: string) => git(layout.clone, "rev-parse", ref).trim();
  const read = JSON.parse(ctx.out_lines[0]!);
  assert.equal(read.baseSha, sha(`refs/remotes/${C}/agent/T-2.1`));
  assert.equal(read.headSha, sha(`refs/remotes/${C}/agent/T-3.1`));
});

// T-23 : forge review d'un ticket qui part de la branche d'un autre relit de cette branche au sommet du ticket.
test("forge review of a ticket that starts from another's branch reviews from that branch's top", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/T-2.1", "a.txt");
  git(layout.container, "checkout", "-q", "-b", "agent/T-3.1", "agent/T-2.1");
  writeFileSync(join(layout.container, "c.txt"), "c\n");
  git(layout.container, "add", "c.txt");
  git(layout.container, "commit", "-q", "-m", "c");
  git(layout.container, "checkout", "-q", "main");
  const seen = join(tmp, "seen.txt");
  mkdirSync(join(tmp, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(tmp, ".config", "agent-forge", "review.json"), JSON.stringify({
    command: ["sh", "-c", 'printf "%s\\n" "$@" > "$0"', seen, "--range={base}...{head}"],
  }));
  const ctx = teamContext({ rules: [taskBase(""), awaitedReply, ticketReply({ stacks: [{ repository: T, base: "origin/main", specDir: null,
    startsFrom: { ticket: "T-2", branch: "agent/T-2.1" }, subtasks: [{ id: "T-3.1", branch: "agent/T-3.1", text: "The API", pr: null }] }] })] });
  assert.equal(await cmdReview(ctx, "T-3", { cwd: layout.clone }), 0);
  assert.equal(readFileSync(seen, "utf8").trim(), `--range=refs/remotes/${C}/agent/T-2.1...refs/remotes/${C}/agent/T-3.1`);
  assert.ok(!ctx.calls.some((c) => c.join(" ").includes("refs/remotes/origin/main")), "the base branch of the repository is not fetched");
});

// T-23.11, raison 1: a read does not take the announced branch on trust; it falls back to the base and says so.
test("forge fetch T-3: an announced branch that is not the top of the awaited ticket's stack reads from the base", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/T-2.1", "a.txt");
  git(layout.container, "checkout", "-q", "-b", "agent/T-3.1", "agent/T-2.1");
  layout.commit(layout.container, "agent/T-3.1", "c.txt");
  git(layout.container, "checkout", "-q", "main");
  const moved = { ...awaitedReply, stdout: awaitedReply.stdout.replace('"branch":"agent/T-2.1"', '"branch":"agent/T-2.2"') };
  const ctx = teamContext({ rules: [taskBase(""), moved, ticketReply({ stacks: [{ repository: T, base: "origin/main", specDir: null,
    startsFrom: { ticket: "T-2", branch: "agent/T-2.1" }, subtasks: [{ id: "T-3.1", branch: "agent/T-3.1", text: "The API", pr: null }] }] })] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone, ticket: "T-3", json: true }), 0);
  assert.equal(JSON.parse(ctx.out_lines[0]!).baseSha, git(layout.clone, "rev-parse", "refs/remotes/origin/main").trim());
  assert.ok(ctx.err_lines.some((l) => /not the top of T-2's stack/.test(l)), ctx.err_lines.join("\n"));
});

test("forge fetch T-3: an announced branch absent from the clone reads from the base", async () => {
  saveHost(host("forge-local"));
  layout.commit(layout.container, "agent/T-2.1", "a.txt");
  git(layout.container, "checkout", "-q", "-b", "agent/T-3.1", "agent/T-2.1");
  layout.commit(layout.container, "agent/T-3.1", "c.txt");
  git(layout.container, "checkout", "-q", "main");
  // The awaited ticket's top is agent/T-2.2, announced and read alike, but the team mirror has no such branch.
  const top = awaitedReply.stdout.replace('"branch":"agent/T-2.1"', '"branch":"agent/T-2.2"');
  const ctx = teamContext({ rules: [taskBase(""), { ...awaitedReply, stdout: top }, ticketReply({ stacks: [{ repository: T, base: "origin/main", specDir: null,
    startsFrom: { ticket: "T-2", branch: "agent/T-2.2" }, subtasks: [{ id: "T-3.1", branch: "agent/T-3.1", text: "The API", pr: null }] }] })] });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone, ticket: "T-3", json: true }), 0);
  assert.equal(JSON.parse(ctx.out_lines[0]!).baseSha, git(layout.clone, "rev-parse", "refs/remotes/origin/main").trim());
  assert.ok(ctx.err_lines.some((l) => /forge fetch T-2/.test(l)), ctx.err_lines.join("\n"));
});
