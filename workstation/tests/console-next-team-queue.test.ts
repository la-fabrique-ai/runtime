// T-202.1: the queue of the page « Équipe » (a logic the view « Dépendances » reuses): the tickets in progress and waiting, the order by priority then number, what holds
// each, the chain a gesture of the human holds, the gesture that holds the most, and the first free ticket.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssueSummary } from "../console/engine/contract.ts";
import { chainOf, queueOf } from "../console/screen-next/team/queue-model.ts";

type Dep = { key: string; status?: string; satisfied?: boolean };
const issue = (key: string, more: Partial<IssueSummary> & { deps?: Dep[]; you?: string } = {}): IssueSummary => {
  const { deps, you, ...rest } = more;
  return { host: "h", key, title: `Titre ${key}`, status: "dev", priority: 2, ticketStage: "development",
    ticketState: you ? "you" : "waiting", ...(you ? { stateReason: { code: you } } : {}),
    ...(deps ? { dependsOn: deps.map((d) => ({ key: d.key, status: d.status ?? "dev", satisfied: d.satisfied ?? false })) } : {}), ...rest } as IssueSummary;
};
const running = (key: string, more: Partial<IssueSummary> = {}) => issue(key, { ticketState: "running", ...more });
const keys = (q: ReturnType<typeof queueOf>) => q.entries.map((e) => e.key);

test("no ticket: an empty queue, no banner, no next", () => {
  assert.deepEqual(queueOf([]), { entries: [], banner: null, next: null, empty: true });
});

test("what runs comes first, then the waiting by effective priority (1 first, 0 last), then number; done and cancelled are left out", () => {
  const q = queueOf([
    issue("T-10", { priority: 0 }), issue("T-9", { priority: 3 }), issue("T-12", { priority: 1 }), issue("T-11", { priority: 1 }),
    issue("T-13", { priority: 4, effectivePriority: { priority: 1, for: "T-99" } }), running("T-20", { priority: 4 }),
    issue("T-30", { ticketStage: "done", ticketState: undefined, status: "done" }), issue("T-31", { ticketStage: "cancelled", ticketState: undefined, status: "cancelled" }),
  ]);
  assert.deepEqual(keys(q), ["T-20", "T-11", "T-12", "T-13", "T-9", "T-10"]);
  assert.deepEqual(q.entries.map((e) => [e.rank, e.group]).slice(0, 2), [[1, "running"], [2, "waiting"]]);
  assert.equal(q.entries.find((e) => e.key === "T-13")!.priority, 1);
});

test("what holds a ticket: another ticket and how far it is, a free executor, or a gesture of the human", () => {
  const q = queueOf([running("T-1"), issue("T-2", { deps: [{ key: "T-1", status: "dev" }], retained: true }), issue("T-3"), issue("T-4", { you: "spec-approval" })]);
  const holds = (key: string) => q.entries.find((e) => e.key === key)!.holds;
  assert.deepEqual(holds("T-2"), [{ kind: "ticket", key: "T-1", status: "dev" }]);
  assert.deepEqual(holds("T-3"), [{ kind: "executor" }]);
  assert.deepEqual(holds("T-4"), [{ kind: "human", code: "spec-approval", verb: "Valider la spec", known: true }]);
  assert.deepEqual(holds("T-1"), []);
});

test("a ticket that waits for two lists both; a satisfied dependency holds nothing", () => {
  const q = queueOf([running("T-1"), running("T-2"), issue("T-3", { deps: [{ key: "T-1" }, { key: "T-2", status: "dev" }, { key: "T-0", status: "done", satisfied: true }], retained: true }),
    issue("T-4", { deps: [{ key: "T-0", status: "done", satisfied: true }] })]);
  assert.deepEqual(q.entries.find((e) => e.key === "T-3")!.holds.map((h: any) => h.key), ["T-1", "T-2"]);
  assert.deepEqual(q.entries.find((e) => e.key === "T-4")!.holds, [{ kind: "executor" }]);
  assert.equal(q.next, "T-4");
});

test("the chain of a gesture: a chain of three, and the gesture that holds the most (tie: the lowest number)", () => {
  const list = [
    issue("T-5", { you: "review" }), issue("T-6", { deps: [{ key: "T-5" }], retained: true }), issue("T-7", { deps: [{ key: "T-6" }], retained: true }), issue("T-8", { deps: [{ key: "T-7" }], retained: true }),
    issue("T-2", { you: "merge" }), issue("T-3", { deps: [{ key: "T-2" }], retained: true }), issue("T-4", { deps: [{ key: "T-3" }], retained: true }),
  ];
  assert.deepEqual(chainOf("T-5", list).sort(), ["T-6", "T-7", "T-8"]);
  const q = queueOf(list);
  assert.deepEqual([q.banner!.key, q.banner!.count, q.banner!.verb, q.banner!.behind], ["T-5", 3, "Relire", ["T-6", "T-7", "T-8"]]);
  // Two gestures that each hold two tickets: the lower number wins.
  const tie = queueOf([issue("T-9", { you: "review" }), issue("T-10", { deps: [{ key: "T-9" }] }), issue("T-2", { you: "merge" }), issue("T-3", { deps: [{ key: "T-2" }] })]);
  assert.deepEqual([tie.banner!.key, tie.banner!.count], ["T-2", 1]);
});

test("a ticket that waits for two gestures counts for each; a gesture that holds nothing makes no banner", () => {
  const q = queueOf([issue("T-1", { you: "review" }), issue("T-2", { you: "merge" }), issue("T-3", { deps: [{ key: "T-1" }, { key: "T-2" }], retained: true }), issue("T-4", { you: "merge" })]);
  assert.deepEqual([q.banner!.key, q.banner!.count], ["T-1", 1]);
  assert.equal(queueOf([issue("T-4", { you: "merge" }), issue("T-5")]).banner, null);
});

test("a ticket waiting for a finished (satisfied) ticket is not behind it, and a loop of waits ends", () => {
  const list = [issue("T-1", { you: "review" }), issue("T-2", { deps: [{ key: "T-1", satisfied: true }] })];
  assert.deepEqual(chainOf("T-1", list), []);
  const loop = [issue("T-1", { you: "review", deps: [{ key: "T-2" }] }), issue("T-2", { deps: [{ key: "T-1" }] })];
  assert.deepEqual(chainOf("T-1", loop), ["T-2"]);
});

test("next is the first free ticket: not held, not waiting for the human, not retained", () => {
  const q = queueOf([issue("T-1", { you: "review", priority: 1 }), issue("T-2", { deps: [{ key: "T-1" }], retained: true, priority: 1 }), issue("T-3", { priority: 3 }), issue("T-4", { priority: 2 })]);
  assert.equal(q.next, "T-4");
  assert.deepEqual(q.entries.map((e) => [e.key, e.pill]), [["T-1", "you"], ["T-2", "held"], ["T-4", "next"], ["T-3", "waiting"]]);
  assert.equal(queueOf([running("T-1"), issue("T-2", { retained: true, deps: [{ key: "T-1" }] })]).next, null);
});

test("a hostile title is cut and the order never reads it", () => {
  const q = queueOf([issue("T-1", { title: "x".repeat(500), priority: 2 }), issue("T-2", { title: "a", priority: 2 })]);
  assert.equal(Array.from(q.entries[0]!.title).length, 90);
  assert.deepEqual(keys(q), ["T-1", "T-2"]);
});
