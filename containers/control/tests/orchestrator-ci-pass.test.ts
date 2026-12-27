// T-189 : un exécuteur qui fait un passage de CI n'est pas candidat à une mission. Règle 3 (le tour : qui est libre), règle 6 (le 26 décembre :
// six missions refusées sans code, six problèmes, alors que l'exécuteur 2 était libre). Aucune attente réelle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CI_STATE_CAPABILITY } from "../../../shared/src/container-api/ci-state.ts";
import { CI_BUSY_MS, type CiBusy } from "../src/orchestrator/ci-check.ts";
import type { Problem } from "../src/orchestrator/tick.ts";
import { FakeHost, memCursor, setup, status, turn } from "./orchestrator-tick-helpers.ts";

const refusalLines = (problems: Problem[]) => problems.filter((p) => /assign|mission-refused/.test(p.text + p.code));

test("the 26 December case, memory empty: the host marks the executor, the mission goes to the other one in the same turn, no problem is written", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  host.ciPass.set("a", "origin/main");
  host.hostCapabilities = [CI_STATE_CAPABILITY];
  const refusals = new Map<string, number>();
  const why = new Map<string, Problem>();
  const busy: CiBusy = new Map(); // un orchestrateur qui vient de redémarrer
  const r = await turn({ tickets, host, cursor: memCursor(), refusals, why, ciBusy: busy, now: () => 0 });
  assert.ok(!host.calls.some((c) => c.startsWith("assign a ")), "never offered to the executor that runs the CI");
  assert.ok(host.assigned.some((x) => x.to === "b" && x.mission.subtask === "T-2.1"), "given to the free one, in the same turn");
  assert.deepEqual(refusalLines(r.problems), []);
  assert.equal(refusals.size, 0);
  assert.equal(await status(tickets, "T-2.1"), "in-dev");
});

test("a refusal that arrives all the same (the first read of a restarted orchestrator carries no field) is the coded one: no problem, no delay, next executor", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  host.ciPass.set("a", "origin/main");
  host.hostCapabilities = [CI_STATE_CAPABILITY];
  const read = host.status.bind(host);
  host.status = async () => (await read()).map(({ ci: _ci, ...e }) => e); // la lecture sans le champ
  const refusals = new Map<string, number>();
  const r = await turn({ tickets, host, cursor: memCursor(), refusals, why: new Map(), ciBusy: new Map(), now: () => 0 });
  assert.ok(host.calls.includes("assign a T-2.1"), "offered, since nothing said otherwise");
  assert.ok(host.assigned.some((x) => x.to === "b" && x.mission.subtask === "T-2.1"));
  assert.deepEqual(refusalLines(r.problems), []);
  assert.equal(refusals.size, 0);
});

test("no other executor is free: the mission waits, nothing is offered, no problem, and it starts the turn after the pass ended", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  host.ciPass.set("a", "origin/main");
  host.hostCapabilities = [CI_STATE_CAPABILITY];
  const refusals = new Map<string, number>();
  const r = await turn({ tickets, host, cursor: memCursor(), refusals, why: new Map(), now: () => 0 });
  assert.equal(host.assigned.length, 0);
  assert.deepEqual(r.problems, []);
  assert.equal(refusals.size, 0);
  host.ciPass.clear();
  await turn({ tickets, host, cursor: memCursor(), refusals, why: new Map(), now: () => 1_000 });
  assert.ok(host.assigned.some((x) => x.to === "a" && x.mission.subtask === "T-2.1"));
});

test("an executor is kept no longer than the host says: with the capability the orchestrator's table is not read, without it the table still holds the executor", async () => {
  for (const announced of [true, false]) {
    const { tickets } = await setup();
    const host = new FakeHost(["a", "b"]);
    host.hostCapabilities = announced ? [CI_STATE_CAPABILITY] : [];
    // La table garde `a` encore 40 minutes, l'hôte ne dit aucun passage : fini depuis longtemps.
    const busy: CiBusy = new Map([["web agent/T-9.1", { executor: "a", until: CI_BUSY_MS - 5 * 60_000 }]]);
    await turn({ tickets, host, cursor: memCursor(), ciBusy: busy, now: () => 0 });
    assert.equal(host.assigned.some((x) => x.to === "a"), announced, announced ? "the host says it is free: it is offered" : "an older host: the table is the fallback");
  }
});
