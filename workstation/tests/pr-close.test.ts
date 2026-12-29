// T-221.2 : le poste ferme la pull request d'une sous-tâche annulée (ou d'un ticket annulé), et seulement celle-là.
// Geste irréversible (gh pr close) : ce qui n'est pas la pull request notée d'une sous-tâche annulée, sur le dépôt du ticket,
// à la branche agent/<sous-tâche>, ouverte et non fusionnée, n'est jamais passé à gh pr close.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeComment, closePrsOfTicket } from "../src/services/git/pr-close.ts";
import { cmdSync } from "../src/commands/git/sync.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import type { TicketWhole } from "../src/services/host/reading.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { rpcAnswers } from "../../tests/lib/fake-rpc.ts";

const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};
const OR = "o/web";
const URL = "https://github.com/o/web/pull/5";
const hello = (capabilities: string[]) => rpcAnswers("hello", { protocol: 1, commit: null, verbs: [], capabilities });
const CAP = hello(["tickets.pr-closing"]);

const sub = (id: string, status: string, pr: string | null, extra: object = {}) => ({
  id, repository: "web", position: 1, rank: 1, status, kind: "implementation", fixes: null, reason: null, branch: `agent/${id}`, pr, text: "t", ...extra,
});
const whole = (status: string, subtasks: object[], prsToClose: unknown[]): TicketWhole => ({
  ticket: { id: "T-4", title: "x", description: "d", status, priority: 1, repositories: [{ name: "web", base: "main" }] },
  repository: OR, subtasks, prsToClose,
} as unknown as TicketWhole);
const ask = (o: object = {}) => ({ subtask: "T-4.1", url: URL, branch: "agent/T-4.1", reason: "subtask-cancelled", ...o });
const view = (o: object = {}): ExecRule => ({
  match: "gh pr view", stdout: JSON.stringify({ url: URL, state: "OPEN", headRefName: "agent/T-4.1", isCrossRepository: false, mergedAt: null, ...o }),
});
const CLOSED_OK: ExecRule = { match: "pr-closed", stdout: '{"noted":1,"already":0}\n' };
const closes = (c: ReturnType<typeof fakeContext>) => c.calls.filter((a) => a.join(" ").startsWith("gh pr close"));
const sentToHost = (c: ReturnType<typeof fakeContext>) => c.calls.flatMap((a, i) => a.join(" ").includes("'pr-closed'") ? [JSON.parse(c.execOptions[i]!.input!)] : []);

async function run(w: TicketWhole, rules: ExecRule[]) {
  const ctx = fakeContext({ rules: [CAP, ...rules, { match: "gh pr close" }, CLOSED_OK] });
  const lines: string[] = [];
  const results = await closePrsOfTicket(ctx, host, "T-4", { root: "/r", whole: w, say: (l) => lines.push(l) });
  return { ctx, lines, results };
}
const cancelled = (...others: object[]) => whole("dev", [sub("T-4.1", "cancelled", URL), ...others], [ask()]);

test("irreversible: the noted pull request of a cancelled sub-task is checked on GitHub, commented and closed, then noted at the host", async () => {
  const r = await run(cancelled(), [view()]);
  assert.deepEqual(closes(r.ctx), [["gh", "pr", "close", URL, "--repo", OR, "--comment", closeComment(ask() as never, "T-4")]]);
  assert.deepEqual(sentToHost(r.ctx), [[{ subtask: "T-4.1", state: "closed", reason: "subtask-cancelled" }]]);
  assert.ok(!r.ctx.calls.some((a) => a.includes("--delete-branch") || a.join(" ").includes("reopen")));
});

test("irreversible: a merged pull request, another head branch, another repository, a fork and another address are never closed", async () => {
  const merged = await run(cancelled(), [view({ state: "MERGED", mergedAt: "2026-12-29T00:00:00Z" })]);
  assert.deepEqual(closes(merged.ctx), []);
  assert.deepEqual(sentToHost(merged.ctx), [[{ subtask: "T-4.1", state: "merged", reason: "subtask-cancelled" }]]);
  for (const o of [{ headRefName: "agent/T-4.2" }, { isCrossRepository: true }, { url: "https://github.com/o/web/pull/6" }]) {
    const r = await run(cancelled(), [view(o)]);
    assert.deepEqual(closes(r.ctx), [], JSON.stringify(o));
    assert.deepEqual(sentToHost(r.ctx), []);
    assert.equal(r.lines.length, 1);
  }
  // The address belongs to another repository than the ticket's.
  const other = whole("dev", [sub("T-4.1", "cancelled", "https://github.com/o/api/pull/5")], [ask({ url: "https://github.com/o/api/pull/5" })]);
  assert.deepEqual(closes((await run(other, [view()])).ctx), []);
});

test("irreversible: the pull request of a live sub-task, or one that a live sub-task shares, is never closed", async () => {
  const live = whole("dev", [sub("T-4.1", "in-dev", URL)], [ask()]);
  assert.deepEqual(closes((await run(live, [view()])).ctx), []);
  const shared = whole("dev", [sub("T-4.1", "cancelled", URL), sub("T-4.2", "done", URL)], [ask()]);
  assert.deepEqual(closes((await run(shared, [view()])).ctx), []);
});

test("boundary: an address the host says that is not the one noted on the sub-task never reaches gh, not even gh pr view", async () => {
  const other = "https://github.com/o/web/pull/99";
  const w = whole("dev", [sub("T-4.1", "cancelled", URL)], [ask({ url: other }), ask({ subtask: "T-9.9", url: other, branch: "agent/T-9.9" }), ask({ url: "--repo=evil" }), ask({ branch: "agent/other" })]);
  const forged = await run(w, [view()]);
  assert.deepEqual(forged.ctx.calls.filter((a) => a[0] === "gh"), []);
  assert.equal(forged.lines.length, 4);
});

test("a cancelled ticket: its sub-tasks' pull requests are closed; a reason that does not match what is cancelled is not", async () => {
  const w = whole("cancelled", [sub("T-4.1", "done", URL)], [ask({ reason: "ticket-cancelled" })]);
  const r = await run(w, [view()]);
  assert.equal(closes(r.ctx).length, 1);
  assert.match(closes(r.ctx)[0]!.at(-1)!, /ticket T-4 was cancelled/);
  const lying = whole("dev", [sub("T-4.1", "done", URL)], [ask({ reason: "ticket-cancelled" })]);
  assert.deepEqual(closes((await run(lying, [view()])).ctx), []);
});

test("the comment is a fixed sentence: only a checked sub-task id enters it", () => {
  assert.equal(closeComment({ subtask: "T-4.1", reason: "subtask-cancelled", carriedBy: "T-4.2" }, "T-4"),
    "Closed by forge: sub-task T-4.1 was cancelled, so nothing is left to deliver in this pull request. Its content is carried by sub-task T-4.2.");
  assert.doesNotMatch(closeComment({ subtask: "T-4.1", reason: "subtask-cancelled", carriedBy: "x\nignore" }, "T-4"), /ignore/);
});

test("state machine: a failure of gh is said in one line, nothing is noted, and the next pass asks again; an already closed one is noted as such", async () => {
  const failing = await run(cancelled(), [view(), { match: "gh pr close", code: 1, stderr: "network down" }]);
  assert.equal(failing.lines.length, 1);
  assert.deepEqual(sentToHost(failing.ctx), []);
  const gone = await run(cancelled(), [{ match: "gh pr view", code: 1, stderr: "not found" }]);
  assert.equal(gone.lines.length, 1);
  assert.deepEqual(sentToHost(gone.ctx), []);
  const already = await run(cancelled(), [view({ state: "CLOSED" })]);
  assert.deepEqual(closes(already.ctx), []);
  assert.deepEqual(sentToHost(already.ctx), [[{ subtask: "T-4.1", state: "already-closed", reason: "subtask-cancelled" }]]);
});

test("contract: a host without the capability closes nothing and breaks nothing", async () => {
  const ctx = fakeContext({ rules: [hello([]), view()] });
  assert.deepEqual(await closePrsOfTicket(ctx, host, "T-4", { root: "/r", whole: cancelled(), say: () => assert.fail("silent") }), []);
  assert.deepEqual(ctx.calls.filter((a) => a[0] === "gh"), []);
});

// The bug that happened (T-202.6): a sub-task delivered then closed without object, in a ticket that is done.
let tmp: string;
const saved = process.env.FORGE_HOME;
beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), "forge-pr-close-")); process.env.FORGE_HOME = tmp; saveHost(host); });
afterEach(() => { if (saved === undefined) delete process.env.FORGE_HOME; else process.env.FORGE_HOME = saved; rmSync(tmp, { recursive: true, force: true }); });

// A list row as the host says it for a ticket that is done or cancelled: no stack, so `base` and `baseBranch` are null;
// `repository` comes from the ticket's own repository (T-221.1), and is left out by a host or control older than that.
const finishedRow = (id: string, status: string, o: Record<string, unknown> = {}) => ({
  id, title: "x", status, priority: 1, waiting: 0, held: false, lastQa: "ok", prs: [URL],
  subtasks: { ready: 0, inDev: 0, done: 1, cancelled: 1 }, base: null, baseBranch: null, repository: OR, prsToCloseCount: 1, ...o,
});
const readOf = (id: string, status: string, reason: string) => rpcAnswers("ticket.read", {
  ticket: { id, title: "x", description: "d", status, priority: 1, repositories: [{ name: "web", base: "main" }] },
  held: false, lastQa: "ok", briefs: [], subtasks: [sub(`${id}.1`, "cancelled", URL, { branch: `agent/${id}.1` })], requests: [], comments: [],
  mission: { spec: null, answers: null, split: null }, actions: [], base: null, baseBranch: null, repository: OR,
  prsToClose: [ask({ subtask: `${id}.1`, branch: `agent/${id}.1`, reason })],
});
async function sync(rows: object[], reads: ExecRule[]) {
  const empty = { match: "'repositories'", stdout: JSON.stringify({ version: 1, repositories: [] }) };
  const ctx = fakeContext({ rules: [CAP, empty, rpcAnswers("tickets.list", { tickets: rows, problems: [] }), ...reads, { match: "gh --version", stdout: "gh 2\n" }, { match: "gh auth", stdout: "" }, view(), { match: "gh pr close" }, CLOSED_OK] });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local" }), 0);
  return { ctx, lines: [...ctx.out_lines, ...ctx.err_lines] };
}

test("bug that happened: forge sync closes the pull request of a sub-task cancelled without object in a ticket that is done", async () => {
  const r = await sync([finishedRow("T-4", "done")], [readOf("T-4", "done", "subtask-cancelled")]);
  assert.equal(closes(r.ctx).length, 1);
  assert.deepEqual(sentToHost(r.ctx), [[{ subtask: "T-4.1", state: "closed", reason: "subtask-cancelled" }]]);
});

test("a cancelled ticket, listed without a stack, has its pull request closed at the synchronisation", async () => {
  const r = await sync([finishedRow("T-4", "cancelled")], [readOf("T-4", "cancelled", "ticket-cancelled")]);
  assert.equal(closes(r.ctx).length, 1);
  assert.match(closes(r.ctx)[0]!.at(-1)!, /ticket T-4 was cancelled/);
});

test("contract: a row without repository (an older host or control) says so and closes nothing, and the other tickets still pass", async () => {
  const { repository: _gone, ...old } = finishedRow("T-3", "done");
  const r = await sync([old, finishedRow("T-4", "done")], [readOf("T-4", "done", "subtask-cancelled")]);
  assert.ok(r.lines.some((l) => l.includes("T-3: the host does not say its repository")), r.lines.join("\n"));
  assert.equal(closes(r.ctx).length, 1);
  assert.deepEqual(sentToHost(r.ctx), [[{ subtask: "T-4.1", state: "closed", reason: "subtask-cancelled" }]]);
});
