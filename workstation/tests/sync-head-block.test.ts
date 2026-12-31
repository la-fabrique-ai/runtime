import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdSync } from "../src/commands/git/sync.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { syncNotesPath } from "../src/services/git/sync-notes.ts";
import { titleWithPlace } from "../src/services/git/pr-stack.ts";
import { HEAD_MARK_BEGIN, HEAD_MARK_END } from "../../shared/src/safe-text/pr-stack-head.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { rpcAnswers } from "../../tests/lib/fake-rpc.ts";

// T-245.3: `forge sync` keeps the head block and the place of the titles up to date. GitHub is a fake (a table of pull requests that
// `gh pr edit` changes); nothing waits. Boundaries (rule 1): only the block and the place are written, only in pull requests forge
// opened for the ticket, a merged or closed one is never reopened; and (rule 3) nothing is read or edited when nothing changed.
const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-sync-head-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});

const U = (n: number, repo = "o/web") => `https://github.com/${repo}/pull/${n}`;
const stale = (human: string) => `${HEAD_MARK_BEGIN}\nold\n${HEAD_MARK_END}\n\n${human}`;
type Gh = { state: "OPEN" | "CLOSED" | "MERGED"; title: string; body: string };
// The world: the sub-tasks of the ticket (id n, recorded address) and GitHub's pull requests by number.
type World = { subs: { n: number; pr: string | null }[]; gh: Map<number, Gh> };
const standard = (): World => ({
  subs: [{ n: 1, pr: U(11) }, { n: 2, pr: U(12) }],
  gh: new Map<number, Gh>([
    [11, { state: "OPEN", title: "feat: Merge - first (1/2)", body: stale("human one") }],
    [12, { state: "OPEN", title: "feat: Merge - second (2/2)", body: stale("human two") }],
  ]),
});

const line = (o: object) => `${JSON.stringify({ version: 1, ...o })}\n`;
const hostSays = (cmd: string, stdout: string): ExecRule => ({ match: `'forge-host' 'team' '${cmd}'`, stdout });
const counts = { ready: 0, inDev: 0, done: 2, cancelled: 0 };
const GH_OK: ExecRule[] = [{ match: "gh --version", stdout: "gh 2\n" }, { match: "gh auth status", stdout: "" }];
const REPOSITORIES = hostSays("repositories", line({ repositories: [{ name: "web", repo: "o/web", deployKey: true }] }));

function rules(w: World, extra: ExecRule[] = []): ExecRule[] {
  const list = rpcAnswers("tickets.list", { tickets: [{ id: "T-4", title: "Merge", status: "pr-review", priority: 1, waiting: 0, held: false, lastQa: "ok",
    prs: w.subs.flatMap((s) => (s.pr === null ? [] : [s.pr])), subtasks: counts, base: "current", baseBranch: "main", repository: "o/web" }], problems: [] });
  const sub = (s: World["subs"][number]) => ({ id: `T-4.${s.n}`, repository: "web", position: s.n, rank: s.n, status: "done", kind: "implementation", fixes: null,
    reason: null, branch: `agent/T-4.${s.n}`, pr: s.pr, text: `s${s.n}` });
  const whole = rpcAnswers("ticket.read", { ticket: { id: "T-4", title: "Merge", description: "d", status: "pr-review", priority: 1, repositories: [{ name: "web", base: "main" }] },
    held: false, lastQa: "ok", briefs: [], subtasks: w.subs.map(sub), requests: [], comments: [], mission: { spec: null, answers: null, split: null }, actions: [] });
  const stack = hostSays("ticket", JSON.stringify({ id: "T-4", title: "Merge", status: "pr-review", fixes: 0, unfinished: [], spec: null, answers: null, lastQa: "ok",
    stacks: [{ repository: "web", base: "origin/main", specDir: null, subtasks: w.subs.map((s) => ({ id: `T-4.${s.n}`, branch: `agent/T-4.${s.n}`, text: `s${s.n}`, title: `feat: step ${s.n}`, pr: s.pr })) }] }));
  const graphql: ExecRule = { match: "gh api graphql", reply: (argv) => {
    const query = argv.find((a) => a.startsWith("query=")) ?? "";
    const repository: Record<string, unknown> = {};
    for (const [n, g] of w.gh) {
      if (query.includes(`pullRequest(number: ${n})`)) repository[`p${n}`] = { number: n, state: g.state, baseRefName: "main", headRefOid: "b".repeat(40), isCrossRepository: false, mergeCommit: g.state === "MERGED" ? { oid: "a".repeat(40) } : null };
    }
    return { stdout: JSON.stringify({ data: { repository } }) };
  } };
  const view: ExecRule = { match: "gh pr view", reply: (argv) => {
    const url = argv[3]!;
    const n = Number(url.split("/").at(-1));
    const g = w.gh.get(n);
    const i = w.subs.findIndex((s) => s.pr === url);
    if (g === undefined || i < 0) return { code: 1, stderr: "no such pull request" };
    return { stdout: JSON.stringify({ url, state: g.state, headRefName: `agent/T-4.${w.subs[i]!.n}`, isCrossRepository: false, mergedAt: g.state === "MERGED" ? "2026-12-30T00:00:00Z" : null, title: g.title, body: g.body }) };
  } };
  const edit: ExecRule = { match: "gh pr edit", reply: (argv) => {
    const g = w.gh.get(Number(argv[3]!.split("/").at(-1)))!;
    const at = (flag: string) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1]! : undefined);
    g.body = at("--body") ?? g.body;
    g.title = at("--title") ?? g.title;
    return { stdout: "" };
  } };
  return [REPOSITORIES, rpcAnswers("hello", { protocol: 1, commit: null, verbs: [], capabilities: ["replace.pr-merged"] }), list, whole, stack, graphql, view, edit,
    hostSays("pr-states", '{"done":false}\n'), ...extra, ...GH_OK];
}
const pass = async (w: World, extra: ExecRule[] = []) => {
  const ctx = fakeContext({ rules: rules(w, extra) });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local" }), 0);
  return ctx;
};
const calls = (ctx: ReturnType<typeof fakeContext>, what: string) => ctx.calls.filter((c) => c.join(" ").includes(what));
const humanOf = (g: Gh): string => g.body.slice(g.body.indexOf(HEAD_MARK_END) + HEAD_MARK_END.length);

test("a pull request merged: the block of each is rewritten between its marks, the rest of the text is kept, nothing is reopened", async () => {
  const w = standard();
  w.gh.get(11)!.state = "MERGED";
  const ctx = await pass(w);
  for (const [n, human] of [[11, "\n\nhuman one"], [12, "\n\nhuman two"]] as const) {
    const g = w.gh.get(n)!;
    assert.ok(g.body.startsWith(HEAD_MARK_BEGIN) && humanOf(g) === human, g.body);
    assert.ok(g.body.includes("merged"));
  }
  assert.equal(calls(ctx, "gh pr edit").length, 2);
  assert.ok(!ctx.calls.some((c) => c.includes("reopen") || c.join(" ").includes("--state")), "never reopened");
  assert.ok(!calls(ctx, "gh pr edit").some((c) => c.includes("--title")), "the places are right, no title is written");
});

test("nothing changed since the last write: the next pass reads and edits no pull request; the print file is private", async () => {
  const w = standard();
  w.gh.get(11)!.state = "MERGED";
  await pass(w);
  const again = await pass(w);
  assert.equal(calls(again, "gh pr view").length, 0);
  assert.equal(calls(again, "gh pr edit").length, 0);
  assert.equal(statSync(syncNotesPath("forge-local")).mode & 0o777, 0o600);
  // A closure changes the list: one more write for each, once.
  w.gh.get(12)!.state = "CLOSED";
  const third = await pass(w);
  assert.equal(calls(third, "gh pr edit").length, 2);
  assert.equal(calls(await pass(w), "gh pr edit").length, 0);
});

test("a sub-task added: the place of the title of an open pull request follows, a title the human changed or a merged one is left alone", async () => {
  const w = standard();
  await pass(w);
  w.subs.push({ n: 3, pr: U(13) });
  w.gh.set(13, { state: "OPEN", title: "feat: Merge - third (3/3)", body: stale("human three") });
  w.gh.get(12)!.title = "my own title (2/2)";
  w.gh.get(11)!.state = "MERGED";
  const ctx = await pass(w);
  assert.equal(w.gh.get(11)!.title, "feat: Merge - first (1/2)", "merged: not retitled");
  assert.equal(w.gh.get(12)!.title, "my own title (2/2)", "changed by the human: not touched");
  assert.equal(calls(ctx, "gh pr edit").flatMap((c) => c.filter((a) => a === "--title")).length, 0);
  assert.ok(w.gh.get(12)!.body.includes(U(13)), "the new pull request is in the list");
  // The title of the form forge assembles gets its new place, and only it.
  w.gh.get(13)!.title = "feat: Merge - third (3/4)";
  w.gh.get(12)!.state = "MERGED";
  await pass(w);
  assert.equal(w.gh.get(13)!.title, "feat: Merge - third (3/3)");
  assert.equal(titleWithPlace("feat: Merge - second (2/2)", "Merge", 2, 3), "feat: Merge - second (2/3)");
  assert.equal(titleWithPlace("Merge (1/2)", "Merge", 1, 3), "Merge (1/3)");
  for (const not of ["feat(x): Merge - a (1/2)", "feat: Other - a (1/2)", "feat: Merge2 (1/2)", "feat: Merge - a", " feat: Merge - a (1/2)", "feat: Merge - a (1/3)"]) {
    assert.equal(titleWithPlace(not, "Merge", 1, 3), null, not);
  }
});

test("marks removed on GitHub: the text is not modified, forge says it once", async () => {
  const w = standard();
  w.gh.get(12)!.body = "plain human text";
  w.gh.get(11)!.state = "MERGED";
  const ctx = await pass(w);
  assert.equal(w.gh.get(12)!.body, "plain human text");
  assert.ok(ctx.out_lines.some((l) => l.includes("T-4.2") && l.includes("no marks")), ctx.out_lines.join("\n"));
  const again = await pass(w);
  assert.ok(!again.out_lines.some((l) => l.includes("no marks")), "said once");
});

test("a pull request not recorded, or of another repository, makes no edit at all", async () => {
  for (const pr of [null, U(12, "o/other")]) {
    const w = standard();
    w.subs[1]!.pr = pr;
    w.gh.get(11)!.state = "MERGED";
    const ctx = await pass(w);
    assert.equal(calls(ctx, "gh pr edit").length, 0);
    assert.equal(calls(ctx, "gh pr view").length, 0);
  }
});

test("a quota of GitHub reached is said, the pass goes on, and the next pass tries again", async () => {
  const w = standard();
  w.gh.get(11)!.state = "MERGED";
  const quota: ExecRule = { match: "gh pr view", code: 1, stderr: "API rate limit exceeded for user" };
  const ctx = fakeContext({ rules: [quota, ...rules(w)] });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local" }), 0);
  assert.ok(ctx.out_lines.some((l) => l.includes("quota")), ctx.out_lines.join("\n"));
  assert.equal(calls(ctx, "gh pr edit").length, 0);
  assert.equal(calls(await pass(w), "gh pr edit").length, 2);
});

test("a ticket that never had several pull requests gets no block, and no pull request is read", async () => {
  const single = standard();
  single.subs.pop();
  const ctx = await pass(single);
  assert.equal(calls(ctx, "gh pr view").length + calls(ctx, "gh pr edit").length, 0);
});

test("a ticket whose stack fell to one pull request keeps its block up to date", async () => {
  const w = standard();
  await pass(w);
  w.subs.pop();
  w.gh.get(11)!.state = "MERGED";
  const ctx = await pass(w);
  assert.equal(calls(ctx, "gh pr edit").length, 1);
  assert.ok(w.gh.get(11)!.body.startsWith(HEAD_MARK_BEGIN));
});
