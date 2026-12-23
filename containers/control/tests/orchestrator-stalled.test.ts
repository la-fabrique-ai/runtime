// T-138.3 : une session figée est arrêtée par l'opération d'arrêt puis relancée une fois ; la deuxième fois le ticket est
// « à vous » ; un arrêt qui ne garde pas le travail libère quand même l'exécuteur (règle 3). Seul l'état structuré de la session compte.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readLost } from "../src/orchestrator/lost.ts";
import { STALLED_SESSION_MS, type Problem } from "../src/orchestrator/tick.ts";
import { FakeHost, inQa, memCursor, setup, turn } from "./orchestrator-tick-helpers.ts";

const lost = (r: { problems: Problem[] }) => r.problems.filter((p) => p.code === "mission-lost-twice");
const given = (host: FakeHost) => host.assigned.filter((x) => x.mission.subtask === "T-2.1").length;

test("a stalled session is stopped then given again once; the second time the ticket is yours", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  const working = new Map<string, number>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, working, now: () => t });
  await go();
  assert.equal(given(host), 1);
  t = 1_000;
  await go();
  t += STALLED_SESSION_MS - 1;
  await go();
  assert.deepEqual(host.calls.filter((c) => c.startsWith("stop")), [], "not before the threshold");
  t += 1;
  await go();
  assert.deepEqual(host.calls.filter((c) => c.startsWith("stop")), ["stop a"]);
  // Les tours pendant que l'hôte finit ne redemandent pas l'arrêt et ne comptent pas une panne de plus.
  t += 60_000;
  await go();
  assert.equal(host.calls.filter((c) => c.startsWith("stop")).length, 1);
  assert.deepEqual((await readLost(tickets, "T-2")).map((l) => [l.kind, l.executor]), [["stalled", "a"]]);
  // L'hôte a fini : la sous-tâche repart.
  host.stopped("a", "interim", false);
  const r = await go();
  assert.equal(lost(r).length, 0);
  assert.equal(given(host), 2, "given again");
  // Figée une deuxième fois.
  host.executors[0].session = "working";
  t += 1_000;
  await go();
  t += STALLED_SESSION_MS;
  const r2 = await go();
  assert.equal(host.calls.filter((c) => c.startsWith("stop")).length, 2);
  assert.deepEqual((await readLost(tickets, "T-2")).map((l) => l.kind), ["stalled", "stalled"]);
  host.stopped("a", "interim", false);
  const r3 = await go();
  assert.equal(lost(r2).length + lost(r3).length >= 1, true, "the ticket is yours");
  for (let i = 0; i < 2; i++) assert.equal(lost(await go()).length, 1);
  assert.equal(given(host), 2, "not given a third time");
});

test("a stop that cannot keep the work still frees the executor, and the work is redone", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  const working = new Map<string, number>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, working, now: () => t });
  await go();
  t = 1_000;
  await go();
  host.failStop = true;
  t += STALLED_SESSION_MS;
  await go();
  assert.ok(host.calls.includes("release a"), "released anyway");
  assert.deepEqual((await readLost(tickets, "T-2")).map((l) => l.kind), ["stalled"]);
  assert.equal(given(host), 2, "the work is given again");
  assert.equal(host.executors[0].session, "working");
});

test("a stop and a release that both fail note nothing: the next turn tries again", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  const working = new Map<string, number>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, working, now: () => t });
  await go();
  t = 1_000;
  await go();
  host.failStop = true;
  host.failRelease = true;
  t += STALLED_SESSION_MS;
  await go();
  assert.deepEqual(await readLost(tickets, "T-2"), []);
  host.failStop = false;
  host.failRelease = false;
  t += 1_000;
  await go();
  assert.deepEqual((await readLost(tickets, "T-2")).map((l) => l.kind), ["stalled"]);
});

test("a stalled QA is stopped and starts again whole once; the second time the ticket is yours and no QA starts", async () => {
  const { tickets, host, cursor } = await inQa(["a", "b"]);
  const working = new Map<string, number>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, working, now: () => t });
  const qas = () => host.assigned.filter((x) => x.mission.kind === "qa").length;
  await go();
  for (let round = 1; round <= 2; round++) {
    t += 1_000;
    await go();
    t += STALLED_SESSION_MS;
    await go();
    assert.equal((await readLost(tickets, "T-2")).length, round);
    // L'hôte a fini l'arrêt : l'exécuteur de la QA est libre.
    for (const e of host.executors) if (e.mission?.kind === "qa") { e.mission = null; e.session = "idle"; }
    const r = await go();
    assert.equal(lost(r).length, round - 1);
    for (const e of host.executors) if (e.mission?.kind === "qa") e.session = "working";
  }
  assert.equal(qas(), 1, "started again once, whole");
  assert.deepEqual((await readLost(tickets, "T-2")).map((l) => [l.mission, l.kind]), [["qa", "stalled"], ["qa", "stalled"]]);
  assert.equal(lost(await go()).length, 1);
});
