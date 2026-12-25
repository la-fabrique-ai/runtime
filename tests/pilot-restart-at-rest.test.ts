// T-167.1 : l'hôte relance le Pilote dont la note attend, seulement quand il est au repos, que rien n'attend et que l'humain ne lui a
// pas parlé depuis EXCHANGE_IDLE_MS ; jamais en coupant. Une machine à états (raison 3) ; horloge donnée, aucune attente réelle.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "./lib/fake-context.ts";
import { FakeIncus } from "./lib/fake-incus.ts";
import { EXCHANGE_IDLE_MS, restartPilotIfDue, tellPilot } from "../host/src/services/sessions/pilot.ts";
import { markPilotInstructionsStale, pilotInstructionsStale, pilotRestartReading, STALE_OVERDUE_MS } from "../host/src/services/sessions/pilot-stale.ts";
import { pilotRequest, type PilotRequestDeps } from "../host/src/services/sessions/pilot-request.ts";
import { noteTold, queueLine, queuedNotices, setRestarting } from "../host/src/services/sessions/pilot-queue.ts";

const saved = { x: process.env.XDG_DATA_HOME, h: process.env.FORGE_HOME };
let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-restart-rest-"));
  mkdirSync(join(home, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(home, ".config", "agent-forge", "claude-token"), "tok-pilot\n");
  process.env.XDG_DATA_HOME = home;
  process.env.FORGE_HOME = home;
});
afterEach(() => {
  for (const [k, v] of [["XDG_DATA_HOME", saved.x], ["FORGE_HOME", saved.h]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  setRestarting(false);
  rmSync(home, { recursive: true, force: true });
});

const NOW = Date.now();
const state = (s: string): ExecRule => ({ match: "-- hc get agent", stdout: `{"argv":["/usr/local/bin/forge-agent"],"state":"live","address":"t7","pid":21,"status":{"state":"${s}"}}` });
const spoke = (agoMs: number): ExecRule => ({ match: "human: t.messages", stdout: JSON.stringify({ current: true, human: new Date(NOW - agoMs).toISOString() }) });

function setup(rules: ExecRule[]) {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", "agent-control", { status: "Running" });
  const ctx = fakeContext({ incus: fake, rules: [
    ...rules,
    { match: "human: t.messages", stdout: JSON.stringify({ current: true, human: null }) },
    { match: "--input-type=module-typescript", stdout: JSON.stringify("00000000-0000-4000-8000-000000000001") },
    { match: " hc send --json", stdout: '{"turn":1}' },
  ] });
  const inner = ctx.exec;
  let started = false;
  ctx.exec = async (argv, opts) => {
    const line = argv.join(" ");
    if (line.includes("-- hc run ")) started = true;
    if (started && line.includes("-- hc get agent")) {
      ctx.calls.push(argv);
      return { code: 0, stdout: '{"argv":["/usr/local/bin/forge-agent"],"state":"live","address":"t7","pid":21,"status":{"state":"idle"}}', stderr: "" };
    }
    return inner(argv, opts);
  };
  return ctx;
}
const lines = (c: ReturnType<typeof fakeContext>) => c.calls.map((a) => a.join(" "));
const runs = (c: ReturnType<typeof fakeContext>) => lines(c).filter((l) => l.includes("-- hc run "));

test("at rest, nothing waiting, no recent exchange: the Pilot restarts, the note is gone and the start is noted", async () => {
  markPilotInstructionsStale(NOW - 60_000);
  const ctx = setup([state("idle"), spoke(EXCHANGE_IDLE_MS + 60_000)]);
  assert.equal(await restartPilotIfDue(ctx, () => NOW), "restarted");
  assert.equal(runs(ctx).length, 1);
  assert.equal(pilotInstructionsStale(), false);
  assert.ok(pilotRestartReading()?.last);
});

test("no note: the session is not even looked at", async () => {
  const ctx = setup([state("idle")]);
  assert.equal(await restartPilotIfDue(ctx, () => NOW), "none");
  assert.deepEqual(lines(ctx), []);
});

test("working, blocked, just told, a recent exchange or a doubt: nothing is cut and the note stays", async () => {
  markPilotInstructionsStale(NOW);
  for (const rules of [[state("working")], [state("blocked")], [state("idle"), spoke(60_000)],
    [state("idle"), { match: "human: t.messages", code: 1 } as ExecRule],
    [state("idle"), { match: "human: t.messages", stdout: JSON.stringify({ current: false, human: null }) } as ExecRule]]) {
    const ctx = setup(rules);
    assert.equal(await restartPilotIfDue(ctx, () => NOW), "waiting");
    assert.deepEqual(runs(ctx), []);
    assert.ok(!lines(ctx).some((l) => l.includes("-- hc kill ")));
  }
  const told = setup([state("idle")]);
  noteTold(NOW - 10_000);
  assert.equal(await restartPilotIfDue(told, () => NOW), "waiting", "a line typed a moment ago: the idle state lags");
  assert.equal(pilotInstructionsStale(), true);
});

test("the bound forces nothing: past it a working Pilot is still not restarted, the reading only says 'since'", async () => {
  markPilotInstructionsStale(NOW - STALE_OVERDUE_MS - 1);
  const ctx = setup([state("working")]);
  assert.equal(await restartPilotIfDue(ctx, () => NOW), "waiting");
  assert.deepEqual(runs(ctx), []);
  assert.ok(pilotRestartReading(NOW)?.pending?.since);
});

test("a line that arrives during the restart reaches the new session once", async () => {
  markPilotInstructionsStale(NOW);
  const ctx = setup([state("idle")]);
  const inner = ctx.exec;
  ctx.exec = async (argv, opts) => {
    if (argv.join(" ").includes("-- hc kill ")) assert.equal(await tellPilot(ctx, "[forge] mid-restart"), "told");
    return inner(argv, opts);
  };
  assert.equal(await restartPilotIfDue(ctx, () => NOW), "restarted");
  const sent = lines(ctx).filter((l) => l.includes(" hc send "));
  assert.equal(sent.length, 1);
  assert.ok(sent[0].endsWith("[forge] mid-restart"));
});

// Le passage de l'orchestrateur : le tick qui relance.
const deps = (ctx: ReturnType<typeof fakeContext>, restarts: number[]): PilotRequestDeps => ({
  now: () => NOW, start: async () => {}, tell: async () => "told",
  restart: async () => { restarts.push(1); return restartPilotIfDue(ctx, () => NOW); },
});
const DRAIN = { ticket: null, type: false, minRestMs: 0, resetStuck: false, drain: true };

test("the pass with no waiting ticket and no line in the queue restarts a Pilot that has a note; a pass without a note does nothing", async () => {
  const ctx = setup([state("idle")]);
  const restarts: number[] = [];
  await pilotRequest(ctx, DRAIN, deps(ctx, restarts));
  assert.deepEqual(restarts, [], "no note: nothing is asked of the session");
  markPilotInstructionsStale(NOW);
  await pilotRequest(ctx, DRAIN, deps(ctx, restarts));
  assert.equal(restarts.length, 1);
  assert.equal(pilotInstructionsStale(), false);
});

test("a ticket that waits for a deposit, or a line in the queue, goes before the restart: the Pilot is not restarted between two", async () => {
  markPilotInstructionsStale(NOW);
  const ctx = setup([state("idle")]);
  const restarts: number[] = [];
  // A deposit request waits: the orchestrator asks for the ticket, never for the drain.
  await pilotRequest(ctx, { ticket: "T-1", type: true, minRestMs: 0, resetStuck: false }, deps(ctx, restarts));
  assert.deepEqual(restarts, []);
  // A line waits: the pass types it and does not restart.
  assert.equal(queueLine("[forge] ticket T-2: the human acted"), "queued");
  await pilotRequest(ctx, DRAIN, deps(ctx, restarts));
  assert.deepEqual(restarts, []);
  assert.equal(pilotInstructionsStale(), true);
  assert.deepEqual(queuedNotices(), []);
  // The queue is empty now: the next pass restarts.
  await pilotRequest(ctx, DRAIN, deps(ctx, restarts));
  assert.equal(restarts.length, 1);
});
