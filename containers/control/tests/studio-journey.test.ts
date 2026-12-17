import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createJourneyReport, emptyState, journeyEvents, JourneyStore, prNumber, usageEvents, type JourneyBody,
} from "../src/studio/journey.ts";
import { VERDICT_AUTHOR, verdictText } from "../../../shared/src/ticket/verdicts.ts";
import type { Comment, Request, Run, Subtask, Ticket } from "../../../shared/src/ticket/model.ts";

const TOKEN = "jiroo_pat_test";
const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: "T-12", title: "Corriger le tri", description: "", status: "todo", priority: 2, repositories: [],
  updatedAt: "2026-12-08T16:00:00.000Z", gesture: null, createdBy: null, ...over,
});
const request = (over: Partial<Request> = {}): Request => ({
  id: "1", ticket: "T-12", subtask: "T-12.1", text: "Émilie avant Eva ?", recommended: null, answer: null,
  at: "2026-12-08T16:20:00.000Z", context: null, revision: 0, answeredAt: null, answeredBy: null, ...over,
});
const subtask = (over: Partial<Subtask> = {}): Subtask => ({
  id: "T-12.1", ticket: "T-12", repository: "demo", position: 1, rank: 1, status: "done", kind: "implementation",
  fixes: null, reason: null, branch: "agent/T-12.1", pr: null, title: "Le tri", text: "", ...over,
});
// The trip itself (steps, ways back, questions, pull requests), without what happens inside a step (V5).
const trip = (state: ReturnType<typeof emptyState>) => state.pending.filter((b) => ["step", "back", "question", "answer", "pr"].includes(b.type));
const kinds = (state: ReturnType<typeof emptyState>) => trip(state).map((b) => `${b.type}:${b.type === "step" ? b.step : b.externalId}`);

test("events: a ticket leaving todo is picked, then each status is its step, with a stable id", () => {
  let state = journeyEvents(ticket(), [], emptyState(), TOKEN);
  assert.deepEqual(state.pending, []);
  state = journeyEvents(ticket({ status: "spec" }), [], state, TOKEN);
  state = journeyEvents(ticket({ status: "dev", updatedAt: "2026-12-08T16:12:00.000Z" }), [], state, TOKEN);
  state = journeyEvents(ticket({ status: "dev", updatedAt: "2026-12-08T16:30:00.000Z" }), [], state, TOKEN);
  assert.deepEqual(kinds(state), ["step:depile", "step:plan", "step:code"]);
  const spec = Date.parse("2026-12-08T16:00:00.000Z"), dev = Date.parse("2026-12-08T16:12:00.000Z");
  assert.deepEqual(trip(state).map((b) => b.externalId), ["runtime/T-12/picked", `runtime/T-12/step-spec-${spec}`, `runtime/T-12/step-dev-${dev}`]);
  assert.deepEqual(trip(state)[2], { externalId: `runtime/T-12/step-dev-${dev}`, at: "2026-12-08T16:12:00.000Z", actor: { agent: "dev" }, type: "step", step: "code" });
});

test("events: back from qa or review to dev is a way back; a question, then its answer, without an actor", () => {
  let state = journeyEvents(ticket({ status: "qa" }), [], emptyState(), TOKEN);
  state = journeyEvents(ticket({ status: "dev", updatedAt: "2026-12-08T17:00:00.000Z" }), [request()], state, TOKEN);
  const back = `runtime/T-12/back-qa-${Date.parse("2026-12-08T17:00:00.000Z")}`;
  assert.deepEqual(kinds(state), ["step:depile", "step:tests", "question:runtime/T-12/request-1", `back:${back}`, "step:code"]);
  assert.deepEqual(trip(state)[3], {
    externalId: back, at: "2026-12-08T17:00:00.000Z", actor: { agent: "qa" }, type: "back", from: "tests", to: "code", reason: "La QA a trouvé des défauts.",
  });
  assert.deepEqual(trip(state)[2]!.actor, { agent: "dev" });
  const answered = journeyEvents(ticket({ status: "dev", updatedAt: "2026-12-08T17:00:00.000Z" }),
    [request({ answer: "Oui", answeredAt: "2026-12-08T16:34:00.000Z", revision: 1 })], state, TOKEN);
  const { effect, ...answer } = trip(answered).at(-1) as Extract<JourneyBody, { type: "answer" }>;
  assert.deepEqual(answer, {
    externalId: "runtime/T-12/answer-1", at: "2026-12-08T16:34:00.000Z", type: "answer", questionId: "runtime/T-12/request-1", text: "Oui",
  });
  // A developer's request answered gives its sub-task back: the effect names it; a Pilot's question has none.
  assert.ok(effect?.includes("T-12.1"));
  const pilot = journeyEvents(ticket({ status: "dev" }), [request({ subtask: null, answer: "Oui" })], emptyState(), TOKEN);
  assert.ok(!("effect" in pilot.pending.find((b) => b.type === "answer")!));
  // Nothing new on the next pass.
  assert.equal(journeyEvents(ticket({ status: "dev" }), [request({ answer: "Oui" })], answered, TOKEN).pending.length, answered.pending.length);
});

test("events: each sub-task's pull request is declared once, by its address, when the ticket knows it", () => {
  let state = journeyEvents(ticket({ status: "dev" }), [], emptyState(), TOKEN, [subtask()]);
  assert.deepEqual(kinds(state), ["step:depile", "step:code"]);
  const url = "https://github.com/la-fabrique-ai/demo/pull/31";
  const review = ticket({ status: "pr-review", updatedAt: "2026-12-08T18:00:00.000Z" });
  state = journeyEvents(review, [], state, TOKEN, [subtask({ pr: url }), subtask({ id: "T-12.2", pr: "https://example.test/not-a-pr" })]);
  assert.deepEqual(trip(state).at(-1), {
    externalId: "runtime/T-12/pr-T-12.1", at: "2026-12-08T18:00:00.000Z", actor: { agent: "pilote" }, type: "pr", number: 31, url,
  });
  assert.equal(state.pending.filter((b) => b.type === "pr").length, 1);
  const both = [subtask({ pr: url }), subtask({ id: "T-12.2", pr: "https://example.test/not-a-pr" })];
  assert.equal(journeyEvents(review, [], state, TOKEN, both).pending.length, state.pending.length);
  // A ticket already done when first seen declares none.
  assert.deepEqual(journeyEvents(ticket({ status: "done" }), [], emptyState(), TOKEN, [subtask({ pr: url })]).pending, []);
  // A ticket known done before the pull requests (an older state) keeps them unsent.
  const older = { ...emptyState(), status: "done" as const, picked: true };
  const kept = journeyEvents(ticket({ status: "done" }), [], older, TOKEN, [subtask({ pr: url })]);
  assert.deepEqual([kept.pending, kept.prs], [[], ["T-12.1"]]);
});

test("prNumber: a GitHub pull request or a GitLab merge request", () => {
  assert.equal(prNumber("https://github.com/o/r/pull/31"), 31);
  assert.equal(prNumber("https://gitlab.example/o/r/-/merge_requests/7#note"), 7);
  assert.equal(prNumber("https://github.com/o/r/pull/0"), null);
  assert.equal(prNumber("https://github.com/o/r/issues/31"), null);
});

test("events: a lost state never reuses an id for another step", () => {
  const before = journeyEvents(ticket({ status: "spec" }), [], emptyState(), TOKEN);
  const after = journeyEvents(ticket({ status: "qa", updatedAt: "2026-12-08T18:00:00.000Z" }), [], emptyState(), TOKEN);
  const ids = new Set(before.pending.filter((b) => b.type === "step" && b.step !== "depile").map((b) => b.externalId));
  assert.ok(after.pending.filter((b) => b.type === "step" && b.step !== "depile").every((b) => !ids.has(b.externalId)));
});

test("events: a secret in a question is withheld; a ticket already done when first seen has no trip", () => {
  const state = journeyEvents(ticket({ status: "dev" }), [request({ text: `token: ${TOKEN}` })], emptyState(), TOKEN);
  const question = state.pending.find((b) => b.type === "question")!;
  assert.ok("text" in question && !question.text.includes(TOKEN));
  const done = journeyEvents(ticket({ status: "done" }), [request({ answer: "Oui" })], emptyState(), TOKEN);
  assert.deepEqual(done.pending, []);
  assert.deepEqual(journeyEvents(ticket({ status: "done" }), [request({ answer: "Oui" })], done, TOKEN).pending, []);
});

function fixture(t: TestContext, status: Ticket["status"] = "spec") {
  const dir = mkdtempSync(join(tmpdir(), "forge-journey-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const credential = join(dir, ".token");
  writeFileSync(credential, TOKEN, { mode: 0o600 });
  const settings = { origin: "https://studio.example", backlog: "PLAN", epic: "PLAN-2", repository: "demo", credential };
  let current = ticket({ status });
  const db = {
    studioTargets: () => [{ ticket: "T-12", source: { origin: settings.origin, id: "0f8e2c1a-1b2c-4d3e-8f90-123456789abc", backlog: "PLAN", key: "PLAN-7" } }],
    getTicket: async () => current,
    listRequests: async () => [] as Request[],
    listSubtasks: async () => [] as Subtask[],
    listComments: async () => ({ comments: [] as Comment[], cursor: null }),
    listRuns: async () => [] as Run[],
  };
  const store = new JourneyStore(join(dir, "studio-journey"));
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  let reply: () => Response = () => new Response("{}", { status: 500 });
  const send = (async (url: URL, init: RequestInit) => {
    requests.push({ url: String(url), body: JSON.parse(String(init.body)) });
    return reply();
  }) as typeof fetch;
  const report = createJourneyReport(settings, db, store, send, () => {});
  return { store, requests, report, setReply: (r: () => Response) => { reply = r; }, setTicket: (t: Ticket) => { current = t; } };
}
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("report: the events go to the task's journey in order and leave the state once recorded", async (t) => {
  const f = fixture(t);
  f.setReply(json(201, { event: { id: "e" }, replayed: false }));
  assert.deepEqual((await f.report()).problems, []);
  assert.deepEqual(f.requests.map((r) => [r.url, r.body.externalId, r.body.type]), [
    ["https://studio.example/api/v1/items/PLAN-7/journey", "runtime/T-12/picked", "step"],
    ["https://studio.example/api/v1/items/PLAN-7/journey", `runtime/T-12/step-spec-${Date.parse("2026-12-08T16:00:00.000Z")}`, "step"],
    ["https://studio.example/api/v1/items/PLAN-7/journey", f.requests[2]!.body.externalId, "status"],
  ]);
  assert.deepEqual(f.store.read("T-12").pending, []);
  await f.report();
  assert.equal(f.requests.length, 3, "nothing new");
});

test("report: a server error keeps the ticket's events in order; a refusal drops one; a refused token pauses", async (t) => {
  const f = fixture(t);
  f.setReply(json(503, {}));
  const pass = await f.report();
  assert.match(pass.problems[0]!, /Studio journey: 1 waiting/);
  assert.equal(f.requests.length, 1, "the next event waits");
  assert.equal(f.store.read("T-12").pending.length, 3);
  // While sending waits, the ticket's changes are still captured (its step and status).
  f.setTicket(ticket({ status: "dev", updatedAt: "2026-12-08T16:40:00.000Z" }));
  await f.report();
  assert.equal(f.requests.length, 1, "still waiting");
  assert.equal(f.store.read("T-12").pending.length, 5);

  const g = fixture(t);
  g.setReply(json(409, { type: "conflict" }));
  await g.report();
  assert.deepEqual(g.store.read("T-12").pending, []);

  const h = fixture(t);
  h.setReply(json(401, {}));
  assert.match((await h.report()).problems[0]!, /Studio journey/);
  h.setTicket(ticket({ status: "dev", updatedAt: "2026-12-08T16:40:00.000Z" }));
  await h.report();
  assert.equal(h.requests.length, 1, "paused");
  assert.equal(h.store.read("T-12").pending.length, 5, "still captured");
});

test("report: a 404 (renamed backlog) drops nothing and the events go once the config is right", async (t) => {
  const f = fixture(t);
  f.setReply(json(404, {}));
  const pass = await f.report();
  assert.match(pass.problems[0]!, /forge connect studio/);
  assert.equal(f.store.read("T-12").pending.length, 3, "kept, in order");
  assert.equal(f.requests.length, 1);
  // The retry wait is the only thing between the kept events and the Studio: it passes by itself.
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * 3_600_000 });
  f.setReply(json(201, { event: { id: "e" }, replayed: false }));
  assert.deepEqual((await f.report()).problems, []);
  assert.deepEqual(f.store.read("T-12").pending, []);
  assert.equal(f.requests.length, 4);
});

// ---------------------------------------------------------------- V5: what happens inside a step

const run = (over: Partial<Run> = {}): Run => ({
  id: "1", ticket: "T-12", subtask: "T-12.1", executor: "agent-executor-1", kind: "dev",
  startedAt: "2026-12-08T16:10:00.000Z", endedAt: null, outcome: null, ...over,
});
const verdict = (over: Partial<Comment> = {}): Comment => ({
  id: "000004", ticket: "T-12", author: VERDICT_AUTHOR, kind: "note", subtask: "T-12.2", at: "2026-12-08T17:00:00.000Z", gesture: null, by: null,
  text: verdictText(7, { verdict: "ko", ran: ["pnpm test"], defects: [{ subtask: "T-12.1", text: "Eva passe avant Émilie" }] }, "fixes", 2, "T-12.2", ["T-12.3"]),
  ...over,
});
const of = <T extends JourneyBody["type"]>(state: ReturnType<typeof emptyState>, type: T) =>
  state.pending.filter((b): b is Extract<JourneyBody, { type: T }> => b.type === type);

test("V5: the plan is the stack's sub-tasks; a work row of Code follows each sub-task's state, once per change", () => {
  const stack = (s1: Subtask["status"], s2: Subtask["status"]) => [
    subtask({ status: s1, title: "Le tri" }), subtask({ id: "T-12.2", position: 2, rank: 2, status: s2, title: "L'affichage" }),
  ];
  const dev = ticket({ status: "dev", updatedAt: "2026-12-08T16:05:00.000Z" });
  let state = journeyEvents(dev, [], emptyState(), TOKEN, stack("ready", "ready"));
  assert.deepEqual(of(state, "plan").map((b) => b.tasks), [["Le tri", "L'affichage"]]);
  assert.deepEqual(of(state, "work").map((b) => [b.step, b.rowId, b.state]), [["code", "subtask:T-12.1", "todo"], ["code", "subtask:T-12.2", "todo"]]);
  // The step's summary names what is left to do; the plan's, the ticket; none for a step it knows nothing of.
  assert.ok(of(state, "step").some((b) => b.step === "code" && b.summary?.includes("Le tri")));
  const plan = journeyEvents(ticket({ status: "spec" }), [], emptyState(), TOKEN);
  assert.deepEqual(of(plan, "step").map((b) => [b.step, b.summary]), [["depile", undefined], ["plan", "Corriger le tri"]]);
  assert.ok(of(journeyEvents(ticket({ status: "qa" }), [], emptyState(), TOKEN), "step").every((b) => !("summary" in b)));

  // T-12.1 picked up: its row runs, at the run's start; nothing else moves.
  const before = state.pending.length;
  state = journeyEvents(dev, [], state, TOKEN, stack("in-dev", "ready"), { runs: [run()] });
  const running = state.pending.slice(before).filter((b) => b.type === "work");
  assert.deepEqual(running.map((b) => [b.rowId, b.state, b.at]), [["subtask:T-12.1", "running", "2026-12-08T16:10:00.000Z"]]);
  assert.equal(state.pending.slice(before).filter((b) => b.type === "status").length, 1, "the status follows the open run");
  // The same pass again: nothing new.
  assert.equal(journeyEvents(dev, [], state, TOKEN, stack("in-dev", "ready"), { runs: [run()] }).pending.length, state.pending.length);

  // Done at the run's end; a cancelled sub-task leaves the plan, which becomes a new plan.
  const closed = run({ endedAt: "2026-12-08T16:30:00.000Z", outcome: "done" });
  state = journeyEvents(dev, [], state, TOKEN, stack("done", "cancelled"), { runs: [closed] });
  assert.deepEqual(of(state, "work").at(-1)!.state, "done");
  assert.equal(of(state, "work").at(-1)!.at, "2026-12-08T16:30:00.000Z");
  assert.deepEqual(of(state, "plan").map((b) => b.tasks), [["Le tri", "L'affichage"], ["Le tri"]]);
  assert.equal(new Set(state.pending.map((b) => b.externalId)).size, state.pending.length, "every id is its own event");
});

test("V5: a QA's commands and defects are rows of Tests; a fix is declared once done; the way back says why", () => {
  const qa = ticket({ status: "qa", updatedAt: "2026-12-08T16:50:00.000Z" });
  let state = journeyEvents(qa, [], emptyState(), TOKEN, [subtask()]);
  const fix = subtask({ id: "T-12.3", kind: "fix", fixes: "T-12.1", status: "ready", title: null, text: "Eva passe avant Émilie" });
  const back = ticket({ status: "dev", updatedAt: "2026-12-08T17:00:00.000Z" });
  state = journeyEvents(back, [], state, TOKEN, [subtask(), fix], { comments: [verdict()] });
  const rows = of(state, "work").filter((b) => b.step === "tests");
  assert.deepEqual(rows.map((b) => b.rowId), ["qa-7-ran-1", "qa-7-defect-1", "qa-7-verdict"]);
  assert.ok(rows.every((b) => b.actor?.agent === "qa" && b.state === "done" && b.at === "2026-12-08T17:00:00.000Z"));
  assert.ok(of(state, "back")[0]!.reason?.includes("1"), "the way back counts the QA's defects");
  assert.deepEqual(of(state, "fix"), [], "a fix not yet done");
  // The verdict read again is not declared twice; the fix done is declared once, at its run's end.
  const done = run({ id: "3", subtask: "T-12.3", endedAt: "2026-12-08T17:20:00.000Z", outcome: "done" });
  state = journeyEvents(back, [], state, TOKEN, [subtask(), { ...fix, status: "done" }], { comments: [verdict()], runs: [done] });
  assert.equal(of(state, "work").filter((b) => b.step === "tests").length, 3);
  assert.deepEqual(of(state, "fix").map((b) => [b.externalId, b.step, b.at, "reviewId" in b, "testName" in b]),
    [["runtime/T-12/fix-T-12.3", "code", "2026-12-08T17:20:00.000Z", false, false]]);
  assert.equal(journeyEvents(back, [], state, TOKEN, [subtask(), { ...fix, status: "done" }], { comments: [verdict()], runs: [done] }).pending.length,
    state.pending.length);
});

test("V5: a secret in an answer, a defect or a fix is withheld; a ticket closed before V5 declares none of it", () => {
  const leak = `token: ${TOKEN}`;
  const state = journeyEvents(ticket({ status: "dev" }), [request({ answer: leak, answeredAt: "2026-12-08T16:30:00.000Z" })], emptyState(), TOKEN,
    [subtask({ id: "T-12.3", kind: "fix", status: "done", text: leak })],
    { comments: [verdict({ text: verdictText(7, { verdict: "ko", ran: [leak], defects: [{ subtask: null, text: leak }] }, "fixes", 1) })] });
  assert.ok(!JSON.stringify(state.pending).includes(TOKEN));
  // An older state (before V5) of a ticket already done: its plan, rows, verdicts and fixes are kept unsent.
  const older = { ...emptyState(), status: "done" as const, picked: true } as ReturnType<typeof emptyState>;
  const kept = journeyEvents(ticket({ status: "done" }), [], older, TOKEN, [subtask()], { comments: [verdict()] });
  assert.deepEqual(kept.pending, []);
  assert.deepEqual([kept.plan !== null, Object.keys(kept.work), kept.qa], [true, ["subtask:T-12.1"], [7]]);
});

test("usageEvents: a closed run's session as deltas under the Studio's cap, on the run's step, summing to the session", () => {
  const usage = { sessionId: "5d1c0e8e-2f3a-4b5c-8d9e-0f1a2b3c4d5e", models: [
    { model: "claude-opus-5-5", requests: 40, inputTokens: 1200, outputTokens: 2_500_001, cacheReadInputTokens: 3_000_000, cacheCreationInputTokens: 7 },
    { model: "claude-haiku-5-5", requests: 2, inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
  ] };
  const qa = usageEvents("T-12", run({ kind: "qa", endedAt: "2026-12-08T17:00:00.000Z", outcome: "done" }), usage) as Extract<JourneyBody, { type: "usage" }>[];
  assert.ok(qa.every((b) => b.step === "tests" && b.at === "2026-12-08T17:00:00.000Z"));
  for (const field of ["inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens"] as const) {
    assert.ok(qa.every((b) => b[field] <= 1_000_000), field);
    for (const m of usage.models) assert.equal(qa.filter((b) => b.model === m.model).reduce((n, b) => n + b[field], 0), m[field], `${m.model} ${field}`);
  }
  assert.ok(qa.every((b) => !("costMinor" in b) && !("currency" in b)), "no cost: the price is unknown");
  assert.equal(new Set(qa.map((b) => b.externalId)).size, qa.length);
  assert.ok(qa.every((b) => b.externalId.length <= 200));
  assert.deepEqual(usageEvents("T-12", run({ kind: "rebase", endedAt: "2026-12-08T17:00:00.000Z", outcome: "done" }), usage).map((b) => "step" in b && b.step)[0], "code");
  assert.deepEqual(usageEvents("T-12", run(), usage), [], "an open run has nothing to declare");
});

test("report: the usage a closed run left goes with the ticket's events, once", async (t) => {
  const f = fixture(t);
  f.setReply(json(201, { event: { id: "e" }, replayed: false }));
  const usage = { sessionId: "5d1c0e8e-2f3a-4b5c-8d9e-0f1a2b3c4d5e", models: [
    { model: "claude-opus-5-5", requests: 1, inputTokens: 5, outputTokens: 6, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
  ] };
  f.store.addUsage("T-12", "4", usageEvents("T-12", run({ id: "4", endedAt: "2026-12-08T16:20:00.000Z", outcome: "done" }), usage));
  await f.report();
  assert.deepEqual(f.requests.filter((r) => r.body.type === "usage").map((r) => [r.body.step, r.body.inputTokens, r.body.outputTokens]), [["code", 5, 6]]);
  const sent = f.requests.length;
  await f.report();
  assert.equal(f.requests.length, sent, "taken once");
});
