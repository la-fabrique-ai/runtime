// `forge ticket <id> prs` sur la machine de l'humain (#240, lot 5, décisions 99
// et 100), avec un faux hôte (ssh scripté) et un faux gh.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdTicketPrs } from "../src/commands/ticket/prs.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { rpcAnswers, rpcFails } from "../../tests/lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-ticket-prs-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});
const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};

type Sub = { id: string; position: number; pr: string | null; status?: string; kind?: string };
const sub = (s: Sub) => ({
  id: s.id, repository: "web", position: s.position, rank: s.position, status: s.status ?? "done", kind: s.kind ?? "implementation",
  fixes: null, reason: null, branch: `agent/${s.id}`, pr: s.pr, text: "…",
});
const whole = (subtasks: Sub[], repository: string | null = "o/web") => `${JSON.stringify({
  ticket: { id: "T-1", title: "Cart", description: "…", status: "pr-review", priority: 1, repositories: [{ name: "web", base: "main" }] },
  held: false, lastQa: "ok", base: "current", baseBranch: "main", repository, briefs: [], subtasks: subtasks.map(sub),
  requests: [], comments: [], mission: { spec: null, answers: null, split: null }, actions: [],
})}\n`;
const hostSays = (data: string): ExecRule => rpcAnswers("ticket.read", JSON.parse(data));
const URL = (n: number, repo = "o/web") => `https://github.com/${repo}/pull/${n}`;

type Check = { name: string; status?: string; conclusion?: string | null; state?: string; isRequired?: boolean };
const run = (name: string, conclusion: string | null, isRequired?: boolean, status = conclusion === null ? "IN_PROGRESS" : "COMPLETED"): Check =>
  ({ name, status, conclusion, ...(isRequired === undefined ? {} : { isRequired }) });
type Pr = { state?: string; isDraft?: boolean; mergeable?: string; mergeStateStatus?: string; reviewDecision?: string | null; checks?: Check[] };
// What gh api graphql prints for one pull request.
const ghPr = (n: number, pr: Pr): ExecRule => ({
  match: `number=${n} `,
  stdout: JSON.stringify({ data: { repository: { pullRequest: {
    state: pr.state ?? "OPEN", isDraft: pr.isDraft ?? false, mergeable: pr.mergeable ?? "MERGEABLE",
    mergeStateStatus: pr.mergeStateStatus ?? "CLEAN", reviewDecision: pr.reviewDecision === undefined ? "APPROVED" : pr.reviewDecision,
    commits: { nodes: [{ commit: { statusCheckRollup: pr.checks === undefined ? null : { contexts: { nodes: pr.checks.map((c) =>
      c.state === undefined ? { __typename: "CheckRun", ...c } : { __typename: "StatusContext", context: c.name, state: c.state, ...(c.isRequired === undefined ? {} : { isRequired: c.isRequired }) }) } } } }] },
  } } } }),
});
const entries = (ctx: ReturnType<typeof fakeContext>) => JSON.parse(ctx.out_lines.at(-1)!) as { version: number; ticket: string; pullRequests: Record<string, unknown>[] };
const graphql = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.filter((c) => c[0] === "gh" && c[1] === "api");

test("one pull request of each state, in the order of the stack; a cancelled sub-task and one without a pull request are left out", async () => {
  const ctx = fakeContext({ rules: [
    hostSays(whole([
      { id: "T-1.3", position: 3, pr: URL(42) }, { id: "T-1.1", position: 1, pr: URL(40) }, { id: "T-1.2", position: 2, pr: URL(41) },
      { id: "T-1.4", position: 4, pr: URL(43), status: "cancelled" }, { id: "T-1.5", position: 5, pr: null },
    ])),
    ghPr(40, { state: "MERGED", checks: [run("cli", "SUCCESS", true)] }),
    ghPr(41, { isDraft: true, mergeStateStatus: "DRAFT", reviewDecision: null }),
    ghPr(42, { state: "CLOSED", reviewDecision: "CHANGES_REQUESTED" }),
  ] });
  assert.equal(await cmdTicketPrs(ctx, "T-1", { host: "forge-local", json: true }), 0);
  const v = entries(ctx);
  assert.deepEqual([v.version, v.ticket], [1, "T-1"]);
  assert.deepEqual(v.pullRequests, [
    { subtask: "T-1.1", url: URL(40), state: "merged", draft: false, ci: "passing", checks: [{ name: "cli", state: "passing", required: true }], review: "approved", merge: null, error: null },
    { subtask: "T-1.2", url: URL(41), state: "open", draft: true, ci: "none", checks: [], review: "none", merge: "blocked", error: null },
    { subtask: "T-1.3", url: URL(42), state: "closed", draft: false, ci: "none", checks: [], review: "changes-requested", merge: null, error: null },
  ]);
  // gh receives the repository and the number, never the URL read on the host.
  const call = graphql(ctx)[0]!;
  assert.ok(call.includes("owner=o") && call.includes("name=web") && call.includes("number=40"), call.join(" "));
  // No argument is a URL, nor a field whose value is one.
  assert.ok(!call.some((a) => a.startsWith("https://") || /^[a-z]+=https:\/\//.test(a)), call.join(" "));
  // Of a check, its name and its state: the query asks for no text of it.
  assert.doesNotMatch(call.join(" "), /\b(summary|title|text|description|detailsUrl|targetUrl|annotations)\b/);
  // Decision 100: one call to the host, the ticket read, before gh is asked anything.
  const order = ctx.calls.map((c) => (c[0] === "gh" && c[1] === "api" ? "gh" : c.join(" ").includes("'forge-host' 'rpc'") ? "host" : "other")).filter((k) => k !== "other");
  assert.deepEqual(order, ["host", "gh", "gh", "gh"]);
});

test("ci in four words; a check's name is filtered and cut; the text lists the checks that fail or have not ended", async () => {
  const long = `\u001b[2J${"x".repeat(150)}`;
  const ctx = fakeContext({ rules: [
    hostSays(whole([1, 2, 3, 4].map((i) => ({ id: `T-1.${i}`, position: i, pr: URL(39 + i) })))),
    ghPr(40, {}),
    ghPr(41, { checks: [run("cli", "SUCCESS", true), run("docs", "SKIPPED", false), { name: "ci/legacy", state: "SUCCESS" }] }),
    ghPr(42, { checks: [run("cli", "SUCCESS", true), run("CodeQL", null, false)] }),
    ghPr(43, { mergeStateStatus: "BLOCKED", reviewDecision: "REVIEW_REQUIRED", checks: [run(long, "FAILURE", true), run("CodeQL", null, false)] }),
  ] });
  assert.equal(await cmdTicketPrs(ctx, "T-1", { host: "forge-local", json: true }), 0);
  const prs = entries(ctx).pullRequests;
  assert.deepEqual(prs.map((x) => x.ci), ["none", "passing", "pending", "failing"]);
  assert.deepEqual(prs[1]!.checks, [
    { name: "cli", state: "passing", required: true }, { name: "docs", state: "skipped", required: false }, { name: "ci/legacy", state: "passing", required: null },
  ]);
  const name = (prs[3]!.checks as { name: string }[])[0]!.name;
  assert.equal([...name].length, 100);
  assert.ok(!name.includes("\u001b"), JSON.stringify(name));

  const text = fakeContext({ rules: [hostSays(whole([{ id: "T-1.4", position: 4, pr: URL(43) }])),
    ghPr(43, { mergeStateStatus: "BLOCKED", reviewDecision: "REVIEW_REQUIRED", checks: [run("cli", "FAILURE", true), run("CodeQL", null, false), run("lint", "SUCCESS", true)] })] });
  assert.equal(await cmdTicketPrs(text, "T-1", { host: "forge-local" }), 0);
  const out = text.out_lines.join("\n");
  assert.match(out, /T-1\.4\s+open\s+failing\s+required\s+blocked\s+https:\/\/github\.com\/o\/web\/pull\/43/);
  assert.match(out, /\n\s+cli: failing \(required\)/);
  assert.match(out, /\n\s+CodeQL: pending/);
  assert.doesNotMatch(out, /lint/);
});

test("merge says ready, blocked, conflicts, behind or unknown for an open pull request", async () => {
  const ctx = fakeContext({ rules: [
    hostSays(whole([1, 2, 3, 4, 5].map((i) => ({ id: `T-1.${i}`, position: i, pr: URL(39 + i) })))),
    ghPr(40, { mergeStateStatus: "CLEAN" }),
    ghPr(41, { mergeStateStatus: "BLOCKED", reviewDecision: "REVIEW_REQUIRED" }),
    ghPr(42, { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" }),
    ghPr(43, { mergeStateStatus: "BEHIND" }),
    ghPr(44, { mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" }),
  ] });
  assert.equal(await cmdTicketPrs(ctx, "T-1", { host: "forge-local", json: true }), 0);
  const prs = entries(ctx).pullRequests;
  assert.deepEqual(prs.map((x) => x.merge), ["ready", "blocked", "conflicts", "behind", "unknown"]);
  assert.equal(prs[1]!.review, "required");
});

test("a URL of another repository is refused before gh sees it; a pull request gh cannot read keeps its entry", async () => {
  const ctx = fakeContext({ rules: [
    hostSays(whole([
      { id: "T-1.1", position: 1, pr: URL(40, "evil/web") }, { id: "T-1.2", position: 2, pr: `${URL(41)}?x=1` },
      { id: "T-1.3", position: 3, pr: URL(42) }, { id: "T-1.4", position: 4, pr: URL(43) },
    ])),
    { match: "number=42 ", code: 1, stderr: "GraphQL: Could not resolve to a PullRequest with the number of 42.\nmore\n" },
    ghPr(43, {}),
  ] });
  assert.equal(await cmdTicketPrs(ctx, "T-1", { host: "forge-local", json: true }), 0);
  const prs = entries(ctx).pullRequests;
  const nulls = { state: null, draft: null, ci: null, checks: null, review: null, merge: null };
  assert.deepEqual(prs[0], { subtask: "T-1.1", url: URL(40, "evil/web"), ...nulls, error: "not a pull request of o/web" });
  assert.deepEqual(prs[1], { subtask: "T-1.2", url: `${URL(41)}?x=1`, ...nulls, error: "not a pull request of o/web" });
  assert.deepEqual(prs[2], { subtask: "T-1.3", url: URL(42), ...nulls, error: "GraphQL: Could not resolve to a PullRequest with the number of 42." });
  assert.equal(prs[3]!.state, "open");
  assert.deepEqual(graphql(ctx).map((c) => c.find((a) => a.startsWith("number="))), ["number=42", "number=43"]);
});

test("gh logged out: the command fails before any call, with forge sync's sentence", async () => {
  const ctx = fakeContext({ rules: [
    { match: "gh auth status", code: 1, stderr: "You are not logged into any GitHub hosts. To log in, run: gh auth login\n" },
    hostSays(whole([{ id: "T-1.1", position: 1, pr: URL(40) }])),
  ] });
  await assert.rejects(cmdTicketPrs(ctx, "T-1", { host: "forge-local", json: true }), /gh auth status failed: .*\(logged out\? run gh auth login\)/);
  assert.equal(ctx.calls.filter((c) => c.join(" ").includes("'forge-host' 'rpc'") || c[1] === "api").length, 0);
});
