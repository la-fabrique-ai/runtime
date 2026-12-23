// T-138.2 : une seule règle pour une mission perdue : relancée seule une fois, la deuxième panne passe le ticket « à vous ».
// Règle 3 (une mission perdue, pour chaque genre de panne ; une QA ; les relances d'une erreur ; le geste de l'humain),
// règle 2 (les codes de problème, anciens et neufs). Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PROBLEM_CODES } from "../src/orchestrator/problems.ts";
import { HUMAN_PROBLEMS } from "../../../shared/src/ticket/stage-state.ts";
import { readLost, resetLost } from "../src/orchestrator/lost.ts";
import {
  ERROR_RETRY_DELAYS_MS,
  IDLE_SAMPLE_MS,
  MAX_ERROR_RETRIES,
  UNRETURNED_AFTER_MS,
  UNRETURNED_GRACE_MS,
  type ErrorRun,
  type IdleRun,
  type Problem,
  type Unreturned,
} from "../src/orchestrator/tick.ts";
import { FakeHost, inQa, memCursor, setup, turn } from "./orchestrator-tick-helpers.ts";

const lost = (r: { problems: Problem[] }) => r.problems.filter((p) => p.code === "mission-lost-twice");
const given = (host: FakeHost, subtask = "T-2.1") => host.assigned.filter((x) => x.mission.subtask === subtask).length;

test("a session that quits is relaunched once; the second time the ticket is yours, with both losses, and it holds after a restart", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  host.executors[0].session = "exited";
  assert.deepEqual((await turn({ tickets, host, cursor })).recovered, ["T-2.1"]);
  assert.equal(host.executors[0].mission?.subtask, "T-2.1", "relaunched on its executor");
  host.executors[0].session = "exited";
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(r.recovered, []);
  assert.equal(host.executors[0].mission, null, "the executor is released");
  const [p, ...more] = lost(r);
  assert.equal(more.length, 0);
  assert.deepEqual([p!.ticket, p!.subtask], ["T-2", "T-2.1"]);
  assert.deepEqual((await readLost(tickets, "T-2")).map((l) => [l.kind, l.executor]), [["session-lost", "a"], ["session-lost", "a"]]);
  // Un redémarrage de l'orchestrateur : aucune table en mémoire, le ticket porte le compte.
  const n = given(host);
  for (let i = 0; i < 3; i++) {
    const again = await turn({ tickets, host, cursor });
    assert.equal(lost(again).length, 1, `turn ${i + 1}`);
  }
  assert.equal(given(host), n, "not given again");
});

test("the human's retry resets the count: the mission is given again, and lost once more it is relaunched, not set aside", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  for (let i = 0; i < 2; i++) {
    host.executors[0].session = "exited";
    await turn({ tickets, host, cursor });
  }
  await turn({ tickets, host, cursor });
  const refusals = new Map<string, number>();
  const why = new Map<string, Problem>();
  assert.equal(lost(await turn({ tickets, host, cursor, refusals, why })).length, 1);
  await resetLost(tickets, "T-2");
  refusals.clear();
  why.clear();
  const before = given(host);
  const r = await turn({ tickets, host, cursor, refusals, why });
  assert.equal(lost(r).length, 0);
  assert.equal(given(host), before + 1);
  const holder = host.executors.find((e) => e.mission?.subtask === "T-2.1")!;
  holder.session = "exited";
  const r2 = await turn({ tickets, host, cursor, refusals, why });
  assert.deepEqual(r2.recovered, ["T-2.1"]);
  assert.equal(lost(r2).length, 0);
});

test("a turn ended without handing in is lost like the others: given again once, then the ticket is yours", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  const unreturned = new Map<string, Unreturned>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, unreturned, now: () => t });
  await go();
  let last: { problems: Problem[] } = { problems: [] };
  for (let round = 1; round <= 2; round++) {
    host.executors.find((e) => e.mission?.subtask === "T-2.1")!.session = "done";
    t += 1_000;
    await go();
    t += UNRETURNED_GRACE_MS;
    await go();
    t += UNRETURNED_AFTER_MS;
    last = await go();
    assert.equal(lost(last).length, round - 1);
  }
  assert.equal(lost(last).length, 1);
  assert.deepEqual((await readLost(tickets, "T-2")).map((l) => l.kind), ["unreturned", "unreturned"]);
  assert.equal(given(host), 2);
});

test("a session that consumes nothing is lost like the others: given again once, then the ticket is yours", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  const idle = new Map<string, IdleRun>();
  const unreturned = new Map<string, Unreturned>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, idle, unreturned, now: () => t });
  host.consumed = 100;
  await go();
  let last: { problems: Problem[] } = { problems: [] };
  for (let round = 1; round <= 2; round++) {
    host.executors.find((e) => e.mission?.subtask === "T-2.1")!.session = "working";
    for (let i = 0; i < 40 && (await readLost(tickets, "T-2")).length < round; i++) {
      t += IDLE_SAMPLE_MS;
      last = await go();
    }
    assert.equal((await readLost(tickets, "T-2")).length, round, `round ${round}`);
    t += 1_000;
    last = await go();
  }
  assert.deepEqual((await readLost(tickets, "T-2")).map((l) => l.kind), ["idle", "idle"]);
  assert.equal(lost(last).length, 1);
});

test("a lost QA starts again whole once; the second time the ticket is yours and no QA starts", async () => {
  const { tickets, host, cursor } = await inQa(["a", "b"]);
  const qas = () => host.assigned.filter((x) => x.mission.kind === "qa").length;
  host.executors[0].session = "exited";
  await turn({ tickets, host, cursor });
  assert.equal(qas(), 1, "started again, whole");
  const holder = host.executors.find((e) => e.mission?.kind === "qa")!;
  holder.session = "exited";
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(lost(r).map((p) => [p.ticket, p.subtask]), [["T-2", null]]);
  for (let i = 0; i < 2; i++) assert.equal(lost(await turn({ tickets, host, cursor })).length, 1);
  assert.equal(qas(), 1);
  assert.deepEqual((await readLost(tickets, "T-2")).map((l) => l.mission), ["qa", "qa"]);
});

test("the relaunches after an error do not count, their failure counts one loss", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  const errors = new Map<string, ErrorRun>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, errors, now: () => t });
  await go();
  for (let n = 0; n < MAX_ERROR_RETRIES; n++) {
    host.executors[0].session = "error";
    t += 1_000;
    await go();
    t += ERROR_RETRY_DELAYS_MS[n]!;
    await go();
    assert.equal(host.executors[0].session, "working");
  }
  assert.deepEqual(await readLost(tickets, "T-2"), [], "three relaunches, no loss");
  host.executors[0].session = "error";
  t += 1_000;
  await go();
  assert.deepEqual((await readLost(tickets, "T-2")).map((l) => l.kind), ["error"]);
});

test("the codes of a problem: the old ones are kept for an older reader, the new one is a human one", () => {
  for (const code of ["agent-silent", "agent-crashing", "session-idle", "session-stalled"]) assert.ok((PROBLEM_CODES as readonly string[]).includes(code), code);
  assert.ok((PROBLEM_CODES as readonly string[]).includes("mission-lost-twice"));
  assert.ok(HUMAN_PROBLEMS.has("mission-lost-twice"));
  assert.equal(new Set(PROBLEM_CODES).size, PROBLEM_CODES.length);
});
