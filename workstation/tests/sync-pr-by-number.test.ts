// T-239 : `forge sync` lit la pull request enregistrée PAR SON NUMÉRO (un appel par ticket) et l'envoie à l'hôte sous sa capacité ;
// sans la capacité, l'ancienne forme. GitHub est un faux, l'hôte est un faux, aucune attente.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdSync } from "../src/commands/git/sync.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { rpcAnswers } from "../../tests/lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-sync-number-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});

const line = (o: object) => `${JSON.stringify({ version: 1, ...o })}\n`;
const hostSays = (cmd: string, stdout: string): ExecRule => ({ match: `'forge-host' 'team' '${cmd}'`, stdout });
const HELLO = (capabilities: string[]) => rpcAnswers("hello", { protocol: 1, commit: null, verbs: [], capabilities });
const NEW = HELLO(["replace.pr-merged"]);
const counts = { ready: 0, inDev: 0, done: 2, cancelled: 0 };
const REPOSITORIES = hostSays("repositories", line({ repositories: [{ name: "web", repo: "o/web", deployKey: true }] }));
const LIST = rpcAnswers("tickets.list", {
  tickets: [{ id: "T-4", title: "Merge", status: "pr-review", priority: 1, waiting: 0, held: false, lastQa: "ok",
    prs: ["https://github.com/o/web/pull/11", "https://github.com/o/web/pull/12"], subtasks: counts, base: "current", baseBranch: "main", repository: "o/web" }],
  problems: [],
});
const sub = (n: number) => ({
  id: `T-4.${n}`, repository: "web", position: n, rank: n, status: "done", kind: "implementation", fixes: null, reason: null,
  branch: `agent/T-4.${n}`, pr: `https://github.com/o/web/pull/${10 + n}`, text: `s${n}`,
});
const whole = (comments: object[] = []) => rpcAnswers("ticket.read", {
  ticket: { id: "T-4", title: "Merge", description: "d", status: "pr-review", priority: 1, repositories: [{ name: "web", base: "main" }] },
  held: false, lastQa: "ok", briefs: [], subtasks: [sub(1), sub(2)], requests: [], comments,
  mission: { spec: null, answers: null, split: null }, actions: [],
});
const GH_OK: ExecRule[] = [{ match: "gh --version", stdout: "gh 2\n" }, { match: "gh auth status", stdout: "" }];
const MERGE = "a".repeat(40), TIP = "b".repeat(40);
type Pr = { number: number; state: string; baseRefName?: string; headRefOid?: string; isCrossRepository?: boolean; mergeCommit?: { oid: string } | null };
// What GitHub answers to the one query of the ticket: the pull requests the query names, by number.
const github = (prs: Pr[]): ExecRule => ({
  match: "gh api graphql", reply: (argv) => {
    const query = argv.find((a) => a.startsWith("query=")) ?? "";
    const repository: Record<string, unknown> = {};
    for (const p of prs) if (query.includes(`pullRequest(number: ${p.number})`)) repository[`p${p.number}`] = { baseRefName: "main", headRefOid: TIP, isCrossRepository: false, mergeCommit: null, ...p };
    return { stdout: JSON.stringify({ data: { repository } }) };
  },
});
const squashed = (n: number, more: Partial<Pr> = {}): Pr => ({ number: n, state: "MERGED", mergeCommit: { oid: MERGE }, ...more });
const sent = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.flatMap((c, i) => c.join(" ").includes("'pr-states' 'T-4'") ? [JSON.parse(ctx.execOptions[i]!.input!)] : []);
const graphql = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.filter((c) => c.join(" ").includes("gh api graphql"));
const rules = (...more: ExecRule[]): ExecRule[] => [REPOSITORIES, ...more, ...GH_OK];

test("a host that announces the capability: each recorded pull request is read by its number in one call, and sent with its merge commit", async () => {
  const ctx = fakeContext({ rules: rules(NEW, LIST, whole(), github([squashed(11), { number: 12, state: "OPEN" }]), hostSays("pr-states", '{"done":false}\n')) });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local" }), 0);
  assert.equal(graphql(ctx).length, 1);
  const query = graphql(ctx)[0]!.join(" ");
  assert.ok(query.includes("pullRequest(number: 11)") && query.includes("pullRequest(number: 12)"), query);
  assert.ok(!ctx.calls.some((c) => c.join(" ").includes("gh pr list")), "no read by the name of the branch");
  assert.deepEqual(sent(ctx), [{
    merged: ["T-4.1"], commits: { "T-4.1": [MERGE] },
    prs: { "T-4.1": { number: 11, repository: "o/web", base: "main", merge: MERGE, tip: TIP, sameRepo: true } },
  }]);
});

test("a squashed pull request is closed with the new host's answer, and nothing of GitHub but numbers and ids leaves the machine", async () => {
  const ctx = fakeContext({ rules: rules(NEW, LIST, whole(), github([squashed(11), squashed(12)]), hostSays("pr-states", '{"done":true}\n')) });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local", json: true }), 0);
  assert.deepEqual(JSON.parse(ctx.out_lines[0]!).tickets, [{ id: "T-4", merged: 2, total: 2, done: true }]);
  const text = JSON.stringify(sent(ctx));
  assert.ok(!/gh[ps]_|token|Authorization/i.test(text), text);
});

test("a sub-task the ticket already says merged on the pull request is not read again", async () => {
  const note = (id: string, text: string) => ({ id, ticket: "T-4", author: "orchestrator", kind: "note", subtask: null, at: "2026-12-30T10:00:00Z", text, gesture: null, by: null });
  const ctx = fakeContext({ rules: rules(NEW, LIST, whole([note("c1", "[forge pr] merged: T-4.1\nproof pr")]), github([squashed(11), squashed(12)]), hostSays("pr-states", '{"done":true}\n')) });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local" }), 0);
  const query = graphql(ctx)[0]!.join(" ");
  assert.ok(!query.includes("number: 11") && query.includes("number: 12"), query);
  assert.deepEqual(sent(ctx).map((s) => s.merged), [["T-4.2"]]);
});

test("a pull request from a fork is read and said, and never sent", async () => {
  const ctx = fakeContext({ rules: rules(NEW, LIST, whole(), github([squashed(11, { isCrossRepository: true }), { number: 12, state: "OPEN" }]), hostSays("pr-states", '{"done":false}\n')) });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local" }), 0);
  assert.deepEqual(sent(ctx), []);
  assert.match(ctx.out_lines.join("\n"), /T-4\.1: its pull request comes from a fork/);
});

test("a host without the capability gets the old form, read by the name of the branch, with no read by number", async () => {
  const oid = "d".repeat(40);
  const ctx = fakeContext({ rules: rules(HELLO([]), LIST, whole(),
    { match: "--head agent/T-4.1 --state", stdout: JSON.stringify([{ url: "https://github.com/o/web/pull/11", state: "MERGED", baseRefName: "main", mergeCommit: { oid } }]) },
    { match: "--head agent/T-4.2 --state", stdout: "[]" }, hostSays("pr-states", '{"done":false}\n')) });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local" }), 0);
  assert.equal(graphql(ctx).length, 0);
  assert.deepEqual(sent(ctx), [{ merged: ["T-4.1"], commits: { "T-4.1": [oid] } }]);
});

test("the host's reasons are said sub-task by sub-task, and the work left on the team branch is named with its commits", async () => {
  const ids = ["1".repeat(12), "2".repeat(12)];
  const ctx = fakeContext({ rules: rules(NEW, LIST, whole(), github([squashed(11), squashed(12)]),
    hostSays("pr-states", JSON.stringify({ done: false, unproven: ["T-4.2"], why: { "T-4.2": "its merge commit is not yet in origin/main" }, leftover: { "T-4.1": { count: 2, ids } } }) + "\n")) });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local", json: true }), 0);
  const said = ctx.err_lines.join("\n");
  assert.match(said, /T-4\.1: merged, but 2 commits of the team \(1{12} 2{12}\) are not in the pull request: the ticket stays open/);
  assert.match(said, /T-4\.2: GitHub says agent\/T-4\.2 is merged, but the host does not prove it: its merge commit is not yet in origin\/main.*forge sync again.*forge ticket T-4 merged/);
});

test("a recorded link that differs from the ticket's repository in case only is read, and sent with the link's own spelling", async () => {
  const cased = rpcAnswers("ticket.read", {
    ticket: { id: "T-4", title: "Merge", description: "d", status: "pr-review", priority: 1, repositories: [{ name: "web", base: "main" }] },
    held: false, lastQa: "ok", briefs: [], subtasks: [{ ...sub(1), pr: "https://github.com/O/Web/pull/11" }, sub(2)], requests: [], comments: [],
    mission: { spec: null, answers: null, split: null }, actions: [],
  });
  const ctx = fakeContext({ rules: rules(NEW, LIST, cased, github([squashed(11), { number: 12, state: "OPEN" }]), hostSays("pr-states", '{"done":false}\n')) });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local" }), 0);
  assert.equal(sent(ctx)[0]!.prs["T-4.1"].repository, "O/Web");
});
