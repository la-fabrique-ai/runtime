// T-222.1: the line of a card of the queue says the ticket's stage, with the words of the list of tickets, and what the read shows of who carries it; both views say the same.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssueSummary } from "../console/engine/contract.ts";
import { TeamPageStore } from "../console/screen-next/store/team-page-store.ts";
import { depsViewModel } from "../console/screen-next/team/deps-view.ts";
import { queueListModel } from "../console/screen-next/team/queue-list.ts";
import { make } from "./console-next-fixture.ts";

const issue = (key: string, more: Record<string, unknown>): IssueSummary =>
  ({ host: "a", key, title: `Titre ${key}`, status: "dev", priority: 3, ticketStage: "development", ticketState: "running", ...more }) as IssueSummary;
const counts = { subtasks: { ready: 0, inDev: 0, done: 5 } };

async function linesOf(issues: IssueSummary[]): Promise<{ list: Map<string, string>; deps: Map<string, string> }> {
  const t = make({ "issues.list": () => issues, "team.list": () => [] });
  await t.shell.refresh();
  const page = new TeamPageStore(() => {}, () => {});
  page.open();
  const list = queueListModel(t.shell, page, t.now());
  const deps = depsViewModel(t.shell, page, t.now());
  assert.equal(list.phase, "ready");
  assert.equal(deps.phase, "ready");
  return {
    list: new Map(list.phase === "ready" ? list.rows.map((r) => [r.key, r.line]) : []),
    deps: new Map(deps.phase === "ready" ? deps.bands.flatMap((b) => b.cards.map((c) => [c.key, c.line] as const)) : []),
  };
}

test("a ticket in QA with no executor on it says its stage and that none carries it, without a cause", async () => {
  const { list, deps } = await linesOf([issue("T-1", { ticketStage: "qa", ...counts })]);
  assert.equal(list.get("T-1"), "QA · 5 sous-tâches faites sur 5 · aucun exécuteur dessus pour l’instant");
  assert.equal(deps.get("T-1"), list.get("T-1"));
});

test("a ticket worked on by an executor the read does not name does not say that none carries it", async () => {
  const { list, deps } = await linesOf([issue("T-8", { ticketStage: "qa", ...counts, working: [{ executor: null }] })]);
  assert.equal(list.get("T-8"), "QA · 5 sous-tâches faites sur 5");
  assert.equal(deps.get("T-8"), list.get("T-8"));
});

test("a ticket in development with an executor says its stage and the executor", async () => {
  const { list, deps } = await linesOf([issue("T-2", { subtasks: { ready: 1, inDev: 1, done: 1 }, working: [{ executor: "exec-1" }] })]);
  assert.equal(list.get("T-2"), "Développement · 1 sous-tâches faite sur 3 · sur exec-1");
  assert.equal(deps.get("T-2"), list.get("T-2"));
});

test("a ticket of an unknown stage has no stage word, and a waiting one keeps what holds it", async () => {
  const { list, deps } = await linesOf([
    issue("T-3", { ticketStage: "mystery", working: [{ executor: "exec-1" }] }),
    issue("T-4", { ticketState: "waiting", stateReason: { code: "executor-free" } }),
    issue("T-5", { ticketState: "waiting", dependsOn: [{ key: "T-3", status: "dev", satisfied: false }] }),
  ]);
  assert.equal(list.get("T-3"), "sur exec-1");
  assert.equal(list.get("T-4"), "attend un exécuteur libre");
  assert.match(list.get("T-5")!, /^retenu : attend T-3/);
  for (const k of ["T-3", "T-4", "T-5"]) assert.equal(deps.get(k), list.get(k));
});

test("a ticket that waits for the human keeps the gesture, with its stage, and the pill and colour of « À vous »", async () => {
  const t = make({ "issues.list": () => [issue("T-6", { ticketStage: "review", ticketState: "you", stateReason: { code: "review" } })], "team.list": () => [] });
  await t.shell.refresh();
  const page = new TeamPageStore(() => {}, () => {});
  page.open();
  const m = queueListModel(t.shell, page, t.now());
  assert.equal(m.phase, "ready");
  const row = (m as Extract<typeof m, { phase: "ready" }>).rows[0]!;
  assert.match(row.line, /^Revue · retenu par votre geste : /);
  assert.deepEqual([row.pill?.text, row.yellow], ["à vous", true]);
  const d = depsViewModel(t.shell, page, t.now());
  const card = (d as Extract<typeof d, { phase: "ready" }>).bands.flatMap((b) => b.cards)[0]!;
  assert.deepEqual([card.line, card.yellow], [row.line, true]);
});

test("a running ticket the read gives no reason for says its stage alone when it has no sub-tasks to count", async () => {
  const { list } = await linesOf([issue("T-7", { ticketStage: "pull-request", working: [{ executor: "e" }] })]);
  assert.equal(list.get("T-7"), "Pull request · sur e");
});
