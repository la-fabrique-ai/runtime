// T-183.3 : la sortie d'un exécuteur tenu à l'écart sans marque de l'hôte (« suspect » puis « tous perdent », « stuck » rendu par l'humain).
// Règle 3 (machine à états). Aucune attente réelle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ExecutorHealth, settleExecutors } from "../src/orchestrator/executor-lost.ts";
import type { TickReport } from "../src/orchestrator/tick.ts";
import { FakeHost, setup } from "./orchestrator-tick-helpers.ts";

const emptyReport = (): TickReport => ({
  completed: [], closedWithoutObject: [], replaced: [], assigned: [], recovered: [], problems: [], mirrorWaits: [], qa: [], closedRuns: [], lost: [], executorLosses: [],
});
const lose = (report: TickReport, executor: string, at: number) =>
  report.executorLosses.push({ executor, ticket: "T-1", mission: "T-1.1", kind: "session-lost", at, noted: true, aside: false });

test("undetermined, then every executor loses: the executor held as suspect is released", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const health = new ExecutorHealth();
  const report = emptyReport();
  lose(report, "a", 1000);
  lose(report, "a", 2000);
  await settleExecutors(tickets, host, health, await host.status(), report, 3000);
  assert.equal(health.held("a"), true);
  const later = emptyReport();
  lose(later, "b", 3500);
  lose(later, "b", 3600);
  await settleExecutors(tickets, host, health, await host.status(), later, 4000);
  assert.equal(health.held("a"), false);
});

test("a host without the capability: the stuck executor is taken back once the human removed and converged it", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  host.executors[1].mission = { kind: "dev", ticket: "T-2", subtask: "T-2.1", repository: "web", branch: "agent/T-2.1", base: "origin/main" };
  const health = new ExecutorHealth();
  const report = emptyReport();
  lose(report, "a", 1000);
  lose(report, "a", 2000);
  await settleExecutors(tickets, host, health, await host.status(), report, 3000);
  assert.equal(health.phaseOf("a"), "stuck");
  await settleExecutors(tickets, host, health, await host.status(), emptyReport(), 4000);
  assert.equal(health.held("a"), true, "still there: nothing changed");
  host.executors[0].session = "unknown";
  await settleExecutors(tickets, host, health, await host.status(), emptyReport(), 5000);
  assert.equal(health.held("a"), true, "being removed");
  host.executors[0].session = "none";
  await settleExecutors(tickets, host, health, await host.status(), emptyReport(), 6000);
  assert.equal(health.held("a"), false);
});
