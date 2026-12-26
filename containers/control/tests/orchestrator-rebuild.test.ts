// T-184 : un exécuteur que l'hôte tient « à refaire » ou en reconstruction. Règle 3 (machine à états du tour : une session morte sur un marqué
// est lâchée sans relance et sans perte contre la sous-tâche, une session qui travaille n'est pas touchée, un exécuteur en reconstruction n'est
// candidat à aucune mission), règle 6 (le 26 décembre : trois missions données à une machine sans lanceur, et leurs problèmes qui restent).
// Aucune attente réelle : l'horloge du tour est celle du test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { HostError } from "../src/orchestrator/host-client.ts";
import { NOT_READY_CODE } from "../../../shared/src/container-api/rebuild.ts";
import { ERROR_RETRY_DELAYS_MS, type ErrorRun, type Unreturned, type Problem } from "../src/orchestrator/tick.ts";
import { readLost } from "../src/orchestrator/lost.ts";
import { ExecutorHealth } from "../src/orchestrator/executor-lost.ts";
import { lostOf } from "../../../shared/src/ticket/lost.ts";
import { FakeHost, memCursor, setup, status, turn } from "./orchestrator-tick-helpers.ts";

async function started() {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  const errors = new Map<string, ErrorRun>();
  const unreturned = new Map<string, Unreturned>();
  const refusals = new Map<string, number>();
  const why = new Map<string, Problem>();
  const health = new ExecutorHealth();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, errors, unreturned, refusals, why, health, now: () => t });
  await go();
  return { tickets, host, errors, refusals, why, health, go, tick: (ms: number) => { t += ms; }, now: () => t };
}

test("a session dead on an error on an executor marked to be redone is released at once, without a relaunch, and the loss counts for nobody", async () => {
  const w = await started();
  const mine = w.host.executors.find((e) => e.mission?.subtask === "T-2.1")!;
  const other = w.host.executors.find((e) => e !== mine)!;
  mine.redo = "marked";
  mine.session = "error";
  // Une seconde seulement : jamais les attentes de 2, 5 et 10 minutes.
  w.tick(1_000);
  assert.ok(ERROR_RETRY_DELAYS_MS[0]! > 1_000);
  const report = await w.go();
  assert.ok(w.host.calls.includes(`release ${mine.name} publish`), "the mission is released with its work copied");
  assert.equal(w.host.assigned.filter((x) => x.to === mine.name && x.mission.subtask === "T-2.1").length, 1, "never relaunched on the marked executor");
  assert.equal(mine.mission, null);
  assert.notEqual(other.mission?.subtask, undefined, "the other executor keeps what it holds");
  // Aucune perte contre la sous-tâche (T-183 : écrite, puis mise de côté) ni contre l'exécuteur.
  const comments = (await w.tickets.listComments({ ticket: "T-2" })).comments;
  assert.equal(lostOf(comments).length, 0);
  assert.ok(comments.some((c) => c.text.startsWith("[forge lost-aside] T-2.1 error")), "the loss is set aside on the ticket");
  assert.equal((await readLost(w.tickets, "T-2")).length, 0);
  assert.equal(w.health.streakOf(mine.name), 0);
  assert.equal(w.errors.size, 0);
  assert.ok(report.problems.some((p) => p.code === "executor-aside" && p.text.includes("redone")), JSON.stringify(report.problems));
  // Redonnée sans compter : prête, et jamais offerte à l'exécuteur marqué (il est libre et marqué : aucun candidat) tant qu'un autre n'est pas libre.
  assert.equal(await status(w.tickets, "T-2.1"), "ready");
  await w.go();
  assert.equal(w.host.assigned.filter((x) => x.to === mine.name && x.mission.subtask === "T-2.1").length, 1);
});

test("a working session on a marked executor is never cut, and a dead one on a sound executor is still relaunched after its delay", async () => {
  const w = await started();
  const mine = w.host.executors.find((e) => e.mission?.subtask === "T-2.1")!;
  mine.redo = "marked";
  w.tick(60 * 60_000);
  await w.go();
  assert.deepEqual(w.host.calls.filter((c) => c.startsWith("release")), [], "it works: nothing is released, however long");
  assert.equal(mine.mission?.subtask, "T-2.1");
  // Sans marque, la règle d'avant : aucune libération avant les relances.
  delete mine.redo;
  mine.session = "error";
  w.tick(1_000);
  await w.go();
  assert.deepEqual(w.host.calls.filter((c) => c.startsWith("release")), []);
});

test("an executor being rebuilt, or marked and free, is a candidate for no mission; no « free but unknown » line is written", async () => {
  const w = await started();
  // Les deux libres : un en reconstruction (session inconnue), l'autre marqué ; la sous-tâche prête reste à donner.
  for (const e of w.host.executors) { e.mission = null; e.session = "none"; }
  w.host.executors[0]!.redo = "rebuilding";
  w.host.executors[0]!.session = "unknown";
  w.host.executors[1]!.redo = "marked";
  const before = w.host.assigned.length;
  const report = await w.go();
  assert.equal(w.host.assigned.length, before, "nothing is offered to either");
  assert.ok(!report.problems.some((p) => p.code === "executor-down"), JSON.stringify(report.problems));
});

test("the 26 December case: an assign refused because the machine is not ready neither sets the sub-task aside nor writes a problem, and the mission goes to the next executor", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  // Un hôte qui refuse « a » (sans lanceur) avec le code : l'orchestrateur n'a lu aucune marque (le champ n'est pas annoncé).
  host.failAssign = (_m, to) => (to === "a" ? new HostError("agent-executor-1 is being rebuilt (script)", NOT_READY_CODE) : null);
  const refusals = new Map<string, number>();
  const why = new Map<string, Problem>();
  const r = await turn({ tickets, host, cursor: memCursor(), refusals, why, now: () => 0 });
  assert.equal(refusals.size, 0, "no five-minute delay on the sub-task");
  assert.equal(why.size, 0);
  assert.ok(!r.problems.some((p) => /assign/.test(p.text)), JSON.stringify(r.problems));
  assert.ok(host.assigned.some((x) => x.to === "b" && x.mission.subtask === "T-2.1"), "given to the executor that is ready, in the same turn");
  assert.equal(await status(tickets, "T-2.1"), "in-dev");
});

test("a refusal's line disappears as soon as the mission left for another executor", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  host.failAssign = () => new HostError("hôte, assign : boom");
  const refusals = new Map<string, number>();
  const why = new Map<string, Problem>();
  let t = 0;
  const first = await turn({ tickets, host, cursor: memCursor(), refusals, why, now: () => t });
  assert.ok(first.problems.some((p) => /assign T-2\.1 to a/.test(p.text)));
  // Le tour d'après, avant l'échéance : la ligne est redite tant que la mission attend.
  t += 1_000;
  assert.ok((await turn({ tickets, host, cursor: memCursor(), refusals, why, now: () => t })).problems.some((p) => /assign T-2\.1 to a/.test(p.text)));
  // La mission repart ailleurs (la main de l'humain) : plus candidate, la ligne s'efface sans attendre son échéance.
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "in-dev" });
  host.failAssign = null;
  host.executors[0]!.mission = { kind: "dev", ticket: "T-2", subtask: "T-2.1", repository: "web", branch: "agent/T-2.1", base: "origin/main" };
  host.executors[0]!.session = "working";
  t += 1_000;
  const later = await turn({ tickets, host, cursor: memCursor(), refusals, why, now: () => t });
  assert.ok(!later.problems.some((p) => /assign T-2\.1 to a/.test(p.text)), JSON.stringify(later.problems));
  assert.equal(refusals.has("T-2.1"), false);
  assert.equal(why.has("T-2.1"), false);
});
