// T-183 : un exécuteur qui perd ses missions est écarté, puis refait ; ses pertes ne comptent pas contre les sous-tâches.
// Règle 3 (une machine à états : le compte par exécuteur, l'écartement, le refait, « tous perdent », la remise à zéro), règle 6 (le bug du
// 26 décembre : un exécuteur qui perd tout, deux autres sains). Aucun test de mots, aucune attente réelle (l'horloge est celle du test).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ASIDE_CAPABILITY, type AsideAction, type AsideEffect, type AsideReason } from "../../../shared/src/container-api/aside.ts";
import { lostOf } from "../../../shared/src/ticket/lost.ts";
import { ExecutorHealth, settleExecutors } from "../src/orchestrator/executor-lost.ts";
import { noteLost } from "../src/orchestrator/lost.ts";
import type { TickReport } from "../src/orchestrator/tick.ts";
import { HostError } from "../src/orchestrator/host-client.ts";
import { FakeHost, memCursor, setup, turn } from "./orchestrator-tick-helpers.ts";

class AsideHost extends FakeHost {
  asides: [string, AsideAction, AsideReason][] = [];
  caps: string[] = [ASIDE_CAPABILITY];
  capabilities(): readonly string[] {
    return this.caps;
  }
  async aside(to: string, action: AsideAction, reason: AsideReason): Promise<AsideEffect> {
    this.asides.push([to, action, reason]);
    this.executors.find((e) => e.name === to)!.aside = action === "redo" ? "redo" : "human";
    return action === "redo" ? "marked" : "human";
  }
}

const emptyReport = (): TickReport => ({
  completed: [], closedWithoutObject: [], replaced: [], assigned: [], recovered: [], problems: [], mirrorWaits: [], qa: [], closedRuns: [], lost: [], executorLosses: [],
});
const lose = (report: TickReport, executor: string, at: number, kind: "error" | "session-lost" = "session-lost", mission = "T-1.1") =>
  report.executorLosses.push({ executor, ticket: "T-1", mission, kind, at, noted: true, aside: false });
const counted = async (tickets: Awaited<ReturnType<typeof setup>>["tickets"], mission = "T-1.1") =>
  lostOf((await tickets.listComments({ ticket: "T-1" })).comments, mission).length;
const writeLost = (tickets: Awaited<ReturnType<typeof setup>>["tickets"], executor: string, at: number, mission = "T-1.1") =>
  noteLost(tickets, emptyReport(), "T-1", mission, "session-lost", executor, at);
const BUSY = { kind: "dev" as const, ticket: "T-2", subtask: "T-2.1", repository: "web", branch: "agent/T-2.1", base: "origin/main" };

test("two losses in a row set the executor aside and have it redone; its losses no longer count against their sub-tasks", async () => {
  const { tickets } = await setup();
  const host = new AsideHost(["a", "b"]);
  host.executors[1].mission = BUSY;
  host.executors[1].session = "working";
  const health = new ExecutorHealth();
  const report = emptyReport();
  await writeLost(tickets, "a", 1000);
  await writeLost(tickets, "a", 2000);
  assert.equal(await counted(tickets), 2);
  lose(report, "a", 1000);
  await settleExecutors(tickets, host, health, await host.status(), report, 3000);
  assert.deepEqual(host.asides, []);
  lose(report, "a", 2000);
  await settleExecutors(tickets, host, health, await host.status(), report, 3000);
  assert.deepEqual(host.asides, [["a", "redo", "lost-twice"]]);
  assert.equal(health.held("a"), true);
  assert.equal(await counted(tickets), 0, "the two losses are set aside for the sub-task");
});

test("an executor that still holds a mission is never asked to be redone: it only gets no other mission until it is released", async () => {
  const { tickets } = await setup();
  const host = new AsideHost(["a", "b"]);
  host.executors[0].mission = BUSY;
  host.executors[0].session = "working";
  host.executors[1].mission = { ...BUSY, subtask: "T-2.2" };
  const health = new ExecutorHealth();
  const report = emptyReport();
  lose(report, "a", 1000);
  lose(report, "a", 2000);
  await settleExecutors(tickets, host, health, await host.status(), report, 3000);
  assert.deepEqual(host.asides, []);
  assert.equal(health.held("a"), true);
  host.executors[0].mission = null;
  await settleExecutors(tickets, host, health, await host.status(), emptyReport(), 4000);
  assert.deepEqual(host.asides, [["a", "redo", "lost-twice"]], "asked once it is released");
});

test("a mission that ends normally resets the executor's count", async () => {
  const { tickets } = await setup();
  const host = new AsideHost(["a", "b"]);
  host.executors[1].mission = BUSY;
  const health = new ExecutorHealth();
  const report = emptyReport();
  lose(report, "a", 1000);
  await settleExecutors(tickets, host, health, await host.status(), report, 1500);
  health.finished("a", 2000);
  lose(report, "a", 3000);
  await settleExecutors(tickets, host, health, await host.status(), report, 3500);
  assert.deepEqual(host.asides, []);
  assert.equal(health.held("a"), false);
});

test("only an error and a lost session count for the executor: unreturned, idle and stalled do not", async () => {
  const { tickets } = await setup();
  const report = emptyReport();
  for (const kind of ["unreturned", "idle", "stalled"] as const) await noteLost(tickets, report, "T-1", "T-1.1", kind, "a");
  assert.equal(report.executorLosses.length, 0);
  await noteLost(tickets, report, "T-1", "T-1.1", "error", "a");
  await noteLost(tickets, report, "T-1", "T-1.1", "session-lost", "a");
  assert.deepEqual(report.executorLosses.map((l) => l.kind), ["error", "session-lost"]);
});

test("when every executor that received a mission lost it too, nothing is redone and the forge says so", async () => {
  const { tickets } = await setup();
  const host = new AsideHost(["a", "b", "c"]);
  const health = new ExecutorHealth();
  const report = emptyReport();
  lose(report, "a", 1000);
  lose(report, "b", 1500, "error", "T-1.1");
  lose(report, "a", 2000);
  lose(report, "c", 2500, "error", "T-1.1");
  await settleExecutors(tickets, host, health, await host.status(), report, 3000);
  assert.deepEqual(host.asides, []);
  assert.deepEqual(["a", "b", "c"].map((n) => health.held(n)), [false, false, false]);
  assert.ok(report.problems.some((p) => p.code === "executor-aside"), "the forge says it");
});

test("an executor alone in the project counts as « everyone »: nothing is redone automatically", async () => {
  const { tickets } = await setup();
  const host = new AsideHost(["a"]);
  const health = new ExecutorHealth();
  const report = emptyReport();
  lose(report, "a", 1000);
  lose(report, "a", 2000);
  await settleExecutors(tickets, host, health, await host.status(), report, 3000);
  assert.deepEqual(host.asides, []);
  assert.equal(health.held("a"), false);
  assert.ok(report.problems.some((p) => p.code === "executor-aside"));
});

test("when no other executor has received a mission since, the executor gets none and nothing is redone until another one answers", async () => {
  const { tickets } = await setup();
  const host = new AsideHost(["a", "b"]);
  const health = new ExecutorHealth();
  const report = emptyReport();
  lose(report, "a", 1000);
  lose(report, "a", 2000);
  await settleExecutors(tickets, host, health, await host.status(), report, 3000);
  assert.deepEqual(host.asides, []);
  assert.equal(health.held("a"), true, "no mission meanwhile");
  health.finished("b", 4000);
  await settleExecutors(tickets, host, health, await host.status(), emptyReport(), 5000);
  assert.deepEqual(host.asides, [["a", "redo", "lost-twice"]]);
});

test("redone, then lost again on its first mission: set aside for the human, with no new attempt", async () => {
  const { tickets } = await setup();
  const host = new AsideHost(["a", "b"]);
  host.executors[0].aside = "redone";
  host.executors[1].mission = BUSY;
  const health = new ExecutorHealth();
  const report = emptyReport();
  lose(report, "a", 1000);
  await settleExecutors(tickets, host, health, await host.status(), report, 2000);
  assert.deepEqual(host.asides, [["a", "human", "lost-after-redo"]]);
  assert.equal(health.held("a"), true);
});

test("once the host has redone it, the two losses that caused the redo are behind it: it is not set aside for the human until it loses a mission again", async () => {
  const { tickets } = await setup();
  const host = new AsideHost(["a", "b"]);
  host.executors[1].mission = BUSY;
  const health = new ExecutorHealth();
  const report = emptyReport();
  lose(report, "a", 1000);
  lose(report, "a", 2000);
  await settleExecutors(tickets, host, health, await host.status(), report, 3000);
  assert.deepEqual(host.asides, [["a", "redo", "lost-twice"]]);
  // L'hôte a fini : l'exécuteur est refait et libre, l'orchestrateur le lit au tour suivant.
  host.executors[0].aside = "redone";
  for (let i = 0; i < 2; i++) await settleExecutors(tickets, host, health, await host.status(), emptyReport(), 4000 + i);
  assert.equal(host.asides.length, 1, "no new request without a new loss");
  assert.equal(health.held("a"), false, "it takes missions again");
  lose(report, "a", 5000);
  await settleExecutors(tickets, host, health, await host.status(), report, 6000);
  assert.deepEqual(host.asides[1], ["a", "human", "lost-after-redo"]);
});

test("after a restart the host's mark is read back: a redone executor that loses its first mission goes to the human", async () => {
  const { tickets } = await setup();
  const host = new AsideHost(["a", "b"]);
  host.executors[0].aside = "redone";
  host.executors[1].mission = BUSY;
  const fresh = new ExecutorHealth();
  const report = emptyReport();
  lose(report, "a", 1000);
  await settleExecutors(tickets, host, fresh, await host.status(), report, 2000);
  assert.deepEqual(host.asides.map((x) => x[1]), ["human"]);
});

test("a host that does not announce the capability: the executor is still set aside and the problem says redoing it is the human's", async () => {
  const { tickets } = await setup();
  const host = new AsideHost(["a", "b"]);
  host.caps = [];
  host.executors[1].mission = BUSY;
  const health = new ExecutorHealth();
  const report = emptyReport();
  lose(report, "a", 1000);
  lose(report, "a", 2000);
  await settleExecutors(tickets, host, health, await host.status(), report, 3000);
  assert.deepEqual(host.asides, [], "no verb sent");
  assert.equal(health.held("a"), true);
  assert.ok(report.problems.some((p) => p.code === "executor-aside" && p.text.includes("forge team remove")));
});

test("the 26 December run: one executor loses everything, two are healthy: no sub-task is « lost twice » and the broken executor gets no more missions", async () => {
  const { tickets } = await setup();
  const host = new AsideHost(["a", "b", "c"]);
  const cursor = memCursor();
  const health = new ExecutorHealth();
  const deps = { tickets, host, cursor, health };
  // Le premier tour confie une mission à `a` et une autre à `b` ; `c` reste libre.
  await turn(deps);
  const { to: broken, mission } = host.assigned[0]!;
  assert.equal(broken, "a");
  const ticket = mission.ticket;
  const lostOn = async () => lostOf((await tickets.listComments({ ticket })).comments, mission.subtask).length;
  // `a` perd sa session, la mission est relancée sur lui (première perte)…
  host.executors[0].session = "exited";
  await turn(deps);
  // … et la perd encore : deuxième perte de suite sur le même exécuteur.
  host.executors[0].session = "exited";
  const r = await turn(deps);
  assert.deepEqual(host.asides, [["a", "redo", "lost-twice"]]);
  assert.equal(r.problems.some((p) => p.code === "mission-lost-twice"), false, "no sub-task is set aside as lost twice");
  assert.equal(await lostOn(), 0);
  // La mission est redonnée à un autre exécuteur, jamais à `a`.
  const gave = host.assigned.filter((x) => x.mission.subtask === mission.subtask).map((x) => x.to);
  assert.notEqual(gave.at(-1), "a");
  // Et `a` ne reçoit plus rien, même libre.
  host.executors[0].mission = null;
  host.executors[0].session = "idle";
  const before = host.assigned.length;
  for (let i = 0; i < 3; i++) await turn(deps);
  assert.equal(host.assigned.slice(before).some((x) => x.to === "a"), false);
});

test("a failed exit check is a loss of the executor, never of the sub-task: the mission goes to the next executor", async () => {
  const { tickets } = await setup();
  const host = new AsideHost(["a", "b", "c"]);
  host.failAssign = (_m, to) => (to === "a" ? new HostError("hôte, assign : a: exit check failed: no answer in 10 s") : null);
  const cursor = memCursor();
  const health = new ExecutorHealth();
  const deps = { tickets, host, cursor, health };
  const first = await turn(deps);
  assert.equal(host.assigned.some((x) => x.to === "a"), false);
  assert.equal(first.assigned.length > 0, true, "the sub-task went to another executor in the same turn");
  assert.equal(first.problems.some((p) => p.code === "mission-refused"), false, "the sub-task is not refused");
  assert.equal(first.executorLosses.length, 1);
  // Les deux autres finissent normalement leur mission : la panne n'est pas celle de tous. Au deuxième échec de suite, `a` est écarté.
  host.finish("b");
  host.finish("c");
  await turn(deps);
  assert.equal(health.streakOf("a"), 2, "a failure seen while giving out missions is counted at the end of its turn");
  await turn(deps);
  assert.deepEqual(host.asides.map((x) => x[0]), ["a"]);
  const all = await Promise.all(["T-1", "T-2"].map(async (t) => lostOf((await tickets.listComments({ ticket: t })).comments).length));
  assert.deepEqual(all, [0, 0], "no loss was written on any ticket");
});
