// T-202.3: the list « Par priorité » of the page « Équipe » as data: what it says for an empty queue, a ticket that runs, one held by another, one that waits for
// the human and several that wait (the order is the queue model's); the banner of the gesture that holds the most; and that the banner's presence moves nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssueSummary } from "../console/engine/contract.ts";
import { TeamPageStore } from "../console/screen-next/store/team-page-store.ts";
import { keepQueueOrder } from "../console/screen-next/team/queue-order.ts";
import { bannerHeight, queueLayout } from "../console/screen-next/team/queue-layout.ts";
import { queueListModel, type QueueListModel } from "../console/screen-next/team/queue-list.ts";
import { make } from "./console-next-fixture.ts";

type Dep = { key: string; status?: string; satisfied?: boolean };
const ticket = (key: string, more: Partial<IssueSummary> & { deps?: Dep[]; you?: string } = {}): IssueSummary => {
  const { deps, you, ...rest } = more;
  return { host: "a", key, title: `Titre ${key}`, status: "dev", priority: 3, ticketStage: "development", ticketState: you ? "you" : "waiting",
    ...(you ? { stateReason: { code: you } } : {}),
    ...(deps ? { dependsOn: deps.map((d) => ({ key: d.key, status: d.status ?? "dev", satisfied: d.satisfied ?? false })) } : {}), ...rest } as IssueSummary;
};
const running = (key: string, more: Partial<IssueSummary> = {}) => ticket(key, { ticketState: "running", ...more });

async function listOf(issues: IssueSummary[] | Error): Promise<{ model: QueueListModel; page: TeamPageStore; t: Awaited<ReturnType<typeof make>> }> {
  const t = make({ "issues.list": () => issues, "team.list": () => [] });
  await t.shell.refresh();
  const page = new TeamPageStore(() => {}, () => {});
  page.open();
  return { model: queueListModel(t.shell, page, t.now()), page, t };
}
const ready = (model: QueueListModel) => { assert.equal(model.phase, "ready"); return model as Extract<QueueListModel, { phase: "ready" }>; };

test("nothing in the queue: the list is ready and empty, with no banner", async () => {
  const { model } = await listOf([ticket("T-1", { ticketStage: "done", ticketState: undefined, status: "done" })]);
  const m = ready(model);
  assert.deepEqual([m.rows.length, m.empty, m.banner], [0, true, null]);
});

test("before the tickets are read the list reads, and an unreadable list with nothing before says so", async () => {
  const t = make({ "issues.list": () => new Error("hôte injoignable"), "team.list": () => [] });
  const page = new TeamPageStore(() => {}, () => {});
  assert.equal(queueListModel(t.shell, page, 0).phase, "reading");
  await t.shell.refresh();
  assert.equal(queueListModel(t.shell, page, 0).phase, "failed");
});

test("a ticket that runs comes first, then the waiting by priority then number, each with what holds it and the pill on the right", async () => {
  const { model } = await listOf([
    ticket("T-12", { priority: 3 }), running("T-9", { priority: 4 }), ticket("T-11", { priority: 1, deps: [{ key: "T-9", status: "en revue" }] }),
    ticket("T-13", { priority: 2, you: "spec-approval" }), ticket("T-10", { priority: 1 }),
  ]);
  const m = ready(model);
  assert.deepEqual(m.rows.map((r) => [r.rank, r.key, r.group, r.pill?.text]), [
    [1, "T-9", "running", "en cours"], [2, "T-10", "waiting", "prochain"], [3, "T-11", "waiting", "retenu"], [4, "T-13", "waiting", "à vous"], [5, "T-12", "waiting", "attend"],
  ]);
  const by = (key: string) => m.rows.find((r) => r.key === key)!;
  assert.deepEqual([by("T-11").dashed, by("T-11").yellow], [true, false], "a held line is dashed");
  assert.deepEqual([by("T-13").dashed, by("T-13").yellow], [false, true], "what waits for the human is yellow");
  assert.deepEqual([by("T-10").dashed, by("T-10").yellow, by("T-9").dashed], [false, false, false]);
  assert.match(by("T-11").line, /T-9/, "the line names the ticket that holds it");
  assert.match(by("T-11").line, /en revue/, "and how far it has got");
  assert.match(by("T-13").line, /Valider la spec/, "the gesture the human is asked for");
  assert.equal(by("T-10").priority?.word, "urgente");
  assert.equal(by("T-12").priority, null, "the usual priority has no pill");
});

test("the first free ticket is « prochain » once, and the page does not call it a departure order", async () => {
  const { model } = await listOf([ticket("T-1"), ticket("T-2"), ticket("T-3")]);
  const m = ready(model);
  assert.deepEqual(m.rows.map((r) => r.pill?.text), ["prochain", "attend", "attend"]);
  assert.doesNotMatch(JSON.stringify(m.rows), /départ/i);
});

test("the banner names the gesture that holds the most tickets, how many, and opens that ticket; none asked, no banner", async () => {
  const issues = [ticket("T-3", { you: "spec-approval" }), ticket("T-4", { deps: [{ key: "T-3" }] }), ticket("T-5", { deps: [{ key: "T-4" }] }), ticket("T-6", { you: "review" }), ticket("T-7", { deps: [{ key: "T-6" }] })];
  const { model } = await listOf(issues);
  const b = ready(model).banner!;
  assert.deepEqual([b.key, b.count, b.verb], ["T-3", 2, "Valider la spec"]);
  assert.equal(ready((await listOf([ticket("T-1"), ticket("T-2", { deps: [{ key: "T-1" }] })])).model).banner, null);
  assert.equal(ready((await listOf([ticket("T-6", { you: "review" })])).model).banner, null, "a gesture that holds nobody is no banner");
});

test("a title is cut, never in the middle of a character, and so is a hostile status of a dependency", async () => {
  const { model } = await listOf([ticket("T-1", { title: "😀".repeat(300) }), ticket("T-2", { deps: [{ key: "T-1", status: "x".repeat(500) }] })]);
  const m = ready(model);
  assert.ok(Array.from(m.rows[0]!.title).length <= 90);
  assert.ok(m.rows[1]!.line.length < 200);
});

test("the banner takes its place only when drawn: with none the list starts at the top, with one it is pushed down by exactly the banner's height and gap", () => {
  const rows = [{ group: "running" as const }, { group: "waiting" as const }, { group: "waiting" as const }];
  for (const compact of [false, true]) {
    const without = queueLayout(rows, false, compact);
    const withBanner = queueLayout(rows, true, compact);
    assert.equal(without.listTop, 0, "nothing is held for a banner that is not there");
    assert.equal(withBanner.listTop, bannerHeight(true));
    assert.deepEqual(withBanner.tops, without.tops.map((top) => top + bannerHeight(true)), `compact=${compact}`);
    assert.ok(without.tops.every((top, i) => i === 0 || top > without.tops[i - 1]!), "the rows go down");
  }
  assert.equal(bannerHeight(false), 0);
  assert.ok(queueLayout(rows, false, true).tops[1]! - queueLayout(rows, false, true).tops[0]! > queueLayout(rows, false, false).tops[1]! - queueLayout(rows, false, false).tops[0]!, "a compact row is taller: its state goes under the title");
});

test("what was shown keeps its place on the next read: a ticket that arrives comes after, one that left is dropped; a change of priority or group re-ranks", () => {
  const entry = (key: string, priority: number, group: "running" | "waiting" = "waiting") => ({ key, priority, group });
  const first = keepQueueOrder(undefined, [entry("T-1", 3), entry("T-2", 3)]);
  assert.deepEqual(first.keys, ["T-1", "T-2"]);
  const arrived = keepQueueOrder(first, [entry("T-0", 1), entry("T-1", 3), entry("T-2", 3)]);
  assert.deepEqual(arrived.keys, ["T-1", "T-2", "T-0"], "a new ticket does not push the others down");
  const left = keepQueueOrder(arrived, [entry("T-0", 1), entry("T-2", 3)]);
  assert.deepEqual(left.keys, ["T-2", "T-0"]);
  const changed = keepQueueOrder(left, [entry("T-0", 1), entry("T-2", 2)]);
  assert.deepEqual(changed.keys, ["T-0", "T-2"], "a priority that changed is a real change: the model's order");
  const moved = keepQueueOrder(changed, [entry("T-2", 2, "running"), entry("T-0", 1)]);
  assert.deepEqual(moved.keys, ["T-2", "T-0"]);
});

test("the view of the queue is kept by its shared key, and a value that is not a view reads as « Par priorité »", () => {
  const kept: string[] = [];
  const page = new TeamPageStore(() => {}, () => {}, "nonsense", (view) => kept.push(view));
  assert.equal(page.view, "priority");
  page.setView("priority");
  page.setView("dependencies");
  assert.deepEqual(kept, ["dependencies"]);
  assert.equal(new TeamPageStore(() => {}, () => {}, "dependencies").view, "dependencies");
});
