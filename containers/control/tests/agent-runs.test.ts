import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentRunBody, AgentRunQueue, captureAgentRuns, createAgentRunReport } from "../src/studio/agent-runs.ts";
import type { Run } from "../../../shared/src/ticket/model.ts";
import type { SessionUsage } from "../../../shared/src/container-api/missions.ts";

const SESSION = "0f8e2c1a-1b2c-4d3e-8f90-123456789abc";
const run = (over: Partial<Run> = {}): Run => ({
  id: "3", ticket: "T-12", subtask: "T-12.1", executor: "agent-executor-1", kind: "dev",
  startedAt: "2026-12-09T10:00:00.000Z", endedAt: "2026-12-09T10:30:00.000Z", outcome: "done", ...over,
});
const tokens = (model: string, requests: number, n: number) =>
  ({ model, requests, inputTokens: n, outputTokens: n, cacheReadInputTokens: n, cacheCreationInputTokens: n });
const usage: SessionUsage = { sessionId: SESSION, models: [tokens("claude-sonnet-5-5", 10, 100), tokens("claude-haiku-5-5", 2, 5)] };

test("a run's body: the busiest model, every model's tokens summed, no cost, a stable id", () => {
  assert.deepEqual(agentRunBody("T-12", run(), usage, false), {
    externalId: `runtime/T-12/run-3/${SESSION}`, agent: "dev", model: "claude-sonnet-5-5", sessionId: SESSION,
    startedAt: "2026-12-09T10:00:00.000Z", endedAt: "2026-12-09T10:30:00.000Z", outcome: "completed",
    usage: { modelRequests: 12, inputTokens: 105, outputTokens: 105, cacheReadInputTokens: 105, cacheCreationInputTokens: 105 },
  });
});

test("roles and outcomes: rebase is dev, qa is qa; asked and released are interrupted, a lost session failed", () => {
  const of = (over: Partial<Run>, lost = false) => agentRunBody("T-12", run(over), usage, lost)!;
  assert.equal(of({ kind: "rebase" }).agent, "dev");
  assert.equal(of({ kind: "qa" }).agent, "qa");
  assert.equal(of({ outcome: "asked" }).outcome, "interrupted");
  assert.equal(of({ outcome: "released" }).outcome, "interrupted");
  assert.equal(of({ outcome: "released" }, true).outcome, "failed");
  // An end before the start (clocks) never reaches the Studio.
  assert.equal(of({ endedAt: "2026-12-09T09:00:00.000Z" }).endedAt, "2026-12-09T10:00:00.000Z");
  assert.equal(agentRunBody("T-12", run({ endedAt: null, outcome: null }), usage, false), null);
  assert.equal(agentRunBody("T-12", run(), { sessionId: SESSION, models: [] }, false), null);
});

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "forge-agent-runs-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const credential = join(dir, ".token");
  writeFileSync(credential, "jiroo_pat_test", { mode: 0o600 });
  const settings = { origin: "https://studio.example", backlog: "PLAN", epic: "PLAN-2", repository: "demo", credential };
  const db = { studioTargets: () => [{ ticket: "T-12", source: { origin: settings.origin, id: SESSION, backlog: "PLAN", key: "PLAN-7" } }] };
  const queue = new AgentRunQueue(join(dir, "studio-agent-runs"));
  const requests: { url: string; init: RequestInit }[] = [];
  let reply: () => Response = () => new Response("{}", { status: 500 });
  const send = (async (url: URL, init: RequestInit) => {
    requests.push({ url: String(url), init });
    return reply();
  }) as typeof fetch;
  const report = createAgentRunReport(settings, db, queue, send, () => {});
  return { queue, requests, report, setReply: (r: () => Response) => { reply = r; } };
}
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("capture: a closed run of a Studio ticket is queued with its session's usage; a failure is only logged", async (t) => {
  const { queue } = fixture(t);
  const asked: string[] = [];
  const host = { usage: async (executor: string, since: string) => { asked.push(`${executor} ${since}`); return usage; } };
  await captureAgentRuns(host, queue, [{ run: run(), lost: false }, { run: run({ ticket: "T-99", id: "1" }), lost: false }],
    (ticket) => ticket === "T-12", () => {});
  assert.deepEqual(asked, ["agent-executor-1 2026-12-09T10:00:00.000Z"]);
  assert.deepEqual(queue.list().map((p) => [p.name, p.body.externalId]), [["T-12-run-3.json", `runtime/T-12/run-3/${SESSION}`]]);
  const broken = { usage: async () => { throw new Error("hôte, usage : délai dépassé"); } };
  await captureAgentRuns(broken, queue, [{ run: run({ id: "4" }), lost: false }], () => true, () => {});
  assert.equal(queue.list().length, 1);
});

test("report: 201 records the run and empties the queue; the body goes to the task's route with the token", async (t) => {
  const f = fixture(t);
  f.queue.add("T-12", agentRunBody("T-12", run(), usage, false)!, "3");
  f.setReply(json(201, { agentRun: { id: "r1" }, replayed: false }));
  const pass = await f.report();
  assert.deepEqual(pass.problems, []);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0]!.url, "https://studio.example/api/v1/items/PLAN-7/agent-runs");
  assert.equal(f.requests[0]!.init.method, "POST");
  assert.equal((f.requests[0]!.init.headers as Record<string, string>).authorization, "Bearer jiroo_pat_test");
  const body = JSON.parse(String(f.requests[0]!.init.body));
  assert.equal(body.externalId, `runtime/T-12/run-3/${SESSION}`);
  assert.ok(!("cost" in body));
  assert.deepEqual(f.queue.list(), []);
});

test("report: a replay (200, replayed) is a success too", async (t) => {
  const f = fixture(t);
  f.queue.add("T-12", agentRunBody("T-12", run(), usage, false)!, "3");
  f.setReply(json(200, { agentRun: { id: "r1" }, replayed: true }));
  assert.deepEqual((await f.report()).problems, []);
  assert.deepEqual(f.queue.list(), []);
});

test("report: an error never throws; a server error keeps the run for later, a refusal drops it", async (t) => {
  const f = fixture(t);
  f.queue.add("T-12", agentRunBody("T-12", run(), usage, false)!, "3");
  f.setReply(json(503, {}));
  const pass = await f.report();
  assert.equal(pass.problems.length, 1);
  assert.match(pass.problems[0]!, /Studio agent runs: 1 waiting/);
  assert.equal(f.queue.list().length, 1);
  // The same id comes back later, unchanged: the route answers replayed if it got it.
  f.setReply(() => { throw new TypeError("fetch failed"); });
  await f.report();
  assert.equal(f.queue.list().length, 1);
  f.queue.add("T-12", agentRunBody("T-12", run({ id: "5" }), usage, false)!, "5");
  f.setReply(json(409, { type: "conflict" }));
  await f.report();
  assert.deepEqual(f.queue.list().map((p) => p.name), ["T-12-run-3.json"]);
});

test("report: a 404 (renamed backlog) keeps the run and sends it once the config is right", async (t) => {
  const f = fixture(t);
  f.queue.add("T-12", agentRunBody("T-12", run(), usage, false)!, "3");
  f.setReply(json(404, {}));
  assert.match((await f.report()).problems[0]!, /forge connect studio/);
  assert.equal(f.queue.list().length, 1);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * 3_600_000 });
  f.setReply(json(201, { agentRun: { id: "r" }, replayed: false }));
  assert.deepEqual((await f.report()).problems, []);
  assert.equal(f.queue.list().length, 0);
});

test("report: a refused token pauses the reports without losing them", async (t) => {
  const f = fixture(t);
  f.queue.add("T-12", agentRunBody("T-12", run(), usage, false)!, "3");
  f.setReply(json(401, {}));
  const pass = await f.report();
  assert.match(pass.problems[0]!, /token refused/);
  assert.equal(f.requests.length, 1);
  await f.report();
  assert.equal(f.requests.length, 1, "paused");
  assert.equal(readdirSync(f.queue.dir).length, 1);
});
