import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJourneyReport, emptyState, journeyEvents, JourneyStore, prNumber } from "../src/studio/journey.ts";
import type { Request, Subtask, Ticket } from "../../../shared/src/ticket/model.ts";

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
const kinds = (state: ReturnType<typeof emptyState>) => state.pending.map((b) => `${b.type}:${"step" in b ? b.step : b.externalId}`);

test("events: a ticket leaving todo is picked, then each status is its step, with a stable id", () => {
  let state = journeyEvents(ticket(), [], emptyState(), TOKEN);
  assert.deepEqual(state.pending, []);
  state = journeyEvents(ticket({ status: "spec" }), [], state, TOKEN);
  state = journeyEvents(ticket({ status: "dev", updatedAt: "2026-12-08T16:12:00.000Z" }), [], state, TOKEN);
  state = journeyEvents(ticket({ status: "dev", updatedAt: "2026-12-08T16:30:00.000Z" }), [], state, TOKEN);
  assert.deepEqual(kinds(state), ["step:depile", "step:plan", "step:code"]);
  const spec = Date.parse("2026-12-08T16:00:00.000Z"), dev = Date.parse("2026-12-08T16:12:00.000Z");
  assert.deepEqual(state.pending.map((b) => b.externalId), ["runtime/T-12/picked", `runtime/T-12/step-spec-${spec}`, `runtime/T-12/step-dev-${dev}`]);
  assert.deepEqual(state.pending[2], { externalId: `runtime/T-12/step-dev-${dev}`, at: "2026-12-08T16:12:00.000Z", actor: { agent: "dev" }, type: "step", step: "code" });
});

test("events: back from qa or review to dev is a way back; a question, then its answer, without an actor", () => {
  let state = journeyEvents(ticket({ status: "qa" }), [], emptyState(), TOKEN);
  state = journeyEvents(ticket({ status: "dev", updatedAt: "2026-12-08T17:00:00.000Z" }), [request()], state, TOKEN);
  const back = `runtime/T-12/back-qa-${Date.parse("2026-12-08T17:00:00.000Z")}`;
  assert.deepEqual(kinds(state), ["step:depile", "step:tests", "question:runtime/T-12/request-1", `back:${back}`, "step:code"]);
  assert.deepEqual(state.pending[3], { externalId: back, at: "2026-12-08T17:00:00.000Z", actor: { agent: "qa" }, type: "back", from: "tests", to: "code" });
  assert.deepEqual(state.pending[2]!.actor, { agent: "dev" });
  const answered = journeyEvents(ticket({ status: "dev", updatedAt: "2026-12-08T17:00:00.000Z" }),
    [request({ answer: "Oui", answeredAt: "2026-12-08T16:34:00.000Z", revision: 1 })], state, TOKEN);
  assert.deepEqual(answered.pending.at(-1), { externalId: "runtime/T-12/answer-1", at: "2026-12-08T16:34:00.000Z", type: "answer", questionId: "runtime/T-12/request-1" });
  // Nothing new on the next pass.
  assert.equal(journeyEvents(ticket({ status: "dev" }), [request({ answer: "Oui" })], answered, TOKEN).pending.length, answered.pending.length);
});

test("events: each sub-task's pull request is declared once, by its address, when the ticket knows it", () => {
  let state = journeyEvents(ticket({ status: "dev" }), [], emptyState(), TOKEN, [subtask()]);
  assert.deepEqual(kinds(state), ["step:depile", "step:code"]);
  const url = "https://github.com/la-fabrique-ai/demo/pull/31";
  const review = ticket({ status: "pr-review", updatedAt: "2026-12-08T18:00:00.000Z" });
  state = journeyEvents(review, [], state, TOKEN, [subtask({ pr: url }), subtask({ id: "T-12.2", pr: "https://example.test/not-a-pr" })]);
  assert.deepEqual(state.pending.at(-1), {
    externalId: "runtime/T-12/pr-T-12.1", at: "2026-12-08T18:00:00.000Z", actor: { agent: "pilote" }, type: "pr", number: 31, url,
  });
  assert.equal(state.pending.filter((b) => b.type === "pr").length, 1);
  assert.equal(journeyEvents(review, [], state, TOKEN, [subtask({ pr: url })]).pending.length, state.pending.length);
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
  };
  const store = new JourneyStore(join(dir, "studio-journey"));
  const logs: string[] = [];
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  let reply: () => Response = () => new Response("{}", { status: 500 });
  const send = (async (url: URL, init: RequestInit) => {
    requests.push({ url: String(url), body: JSON.parse(String(init.body)) });
    return reply();
  }) as typeof fetch;
  const report = createJourneyReport(settings, db, store, send, (line) => logs.push(line));
  return { store, logs, requests, report, setReply: (r: () => Response) => { reply = r; }, setTicket: (t: Ticket) => { current = t; } };
}
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("report: the events go to the task's journey in order and leave the state once recorded", async (t) => {
  const f = fixture(t);
  f.setReply(json(201, { event: { id: "e" }, replayed: false }));
  assert.deepEqual((await f.report()).problems, []);
  assert.deepEqual(f.requests.map((r) => [r.url, r.body.externalId]), [
    ["https://studio.example/api/v1/items/PLAN-7/journey", "runtime/T-12/picked"],
    ["https://studio.example/api/v1/items/PLAN-7/journey", `runtime/T-12/step-spec-${Date.parse("2026-12-08T16:00:00.000Z")}`],
  ]);
  assert.deepEqual(f.store.read("T-12").pending, []);
  await f.report();
  assert.equal(f.requests.length, 2, "nothing new");
});

test("report: a server error keeps the ticket's events in order; a refusal drops one; a refused token pauses", async (t) => {
  const f = fixture(t);
  f.setReply(json(503, {}));
  const pass = await f.report();
  assert.match(pass.problems[0]!, /Studio journey: 1 waiting/);
  assert.equal(f.requests.length, 1, "the next event waits");
  assert.equal(f.store.read("T-12").pending.length, 2);
  // While sending waits, the ticket's changes are still captured.
  f.setTicket(ticket({ status: "dev", updatedAt: "2026-12-08T16:40:00.000Z" }));
  await f.report();
  assert.equal(f.requests.length, 1, "still waiting");
  assert.equal(f.store.read("T-12").pending.length, 3);

  const g = fixture(t);
  g.setReply(json(409, { type: "conflict" }));
  await g.report();
  assert.deepEqual(g.store.read("T-12").pending, []);
  assert.ok(g.logs.some((l) => /dropped, the Studio refused it \(HTTP 409\)/.test(l)));

  const h = fixture(t);
  h.setReply(json(401, {}));
  assert.match((await h.report()).problems[0]!, /Studio journey/);
  h.setTicket(ticket({ status: "dev", updatedAt: "2026-12-08T16:40:00.000Z" }));
  await h.report();
  assert.equal(h.requests.length, 1, "paused");
  assert.equal(h.store.read("T-12").pending.length, 3, "still captured");
});
