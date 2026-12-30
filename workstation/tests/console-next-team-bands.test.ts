// T-203.1: the bands of the view « Dépendances » (a logic of the queue the page « Équipe » shares): the band of each ticket, the order inside a band, the fold past ten waiting
// tickets, the neighbours, the chain a gesture of the human holds, and the malformed cases (a loop ends the calculation).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssueSummary } from "../console/engine/contract.ts";
import { bandsOf, neighboursOf, toggleUnfolded } from "../console/screen-next/team/bands-model.ts";

type Dep = { key: string; status?: string; satisfied?: boolean };
const issue = (key: string, more: Partial<IssueSummary> & { deps?: Dep[]; you?: string } = {}): IssueSummary => {
  const { deps, you, ...rest } = more;
  return { host: "h", key, title: `Titre ${key}`, status: "dev", priority: 2, ticketStage: "development",
    ticketState: you ? "you" : "waiting", ...(you ? { stateReason: { code: you } } : {}),
    ...(deps ? { dependsOn: deps.map((d) => ({ key: d.key, status: d.status ?? "dev", satisfied: d.satisfied ?? false })) } : {}), ...rest } as IssueSummary;
};
const running = (key: string, more: Partial<IssueSummary> = {}) => issue(key, { ticketState: "running", ...more });
const waits = (key: string, on: string[], more: Partial<IssueSummary> = {}) => issue(key, { deps: on.map((k) => ({ key: k })), retained: true, ...more });
const bandKeys = (m: ReturnType<typeof bandsOf>) => m.bands.map((b) => b.keys);

test("no ticket: the five bands are there, empty, nothing folded", () => {
  const m = bandsOf([]);
  assert.equal(m.empty, true);
  assert.deepEqual(m.bands.map((b) => [b.kind, b.count, b.folded]), [["you", 0, false], ["running", 0, false], ["next", 0, false], ["waiting", 0, false], ["far", 0, false]]);
});

test("the band of each ticket: running, leaving next, waiting for a ticket, further; a dependency done and satisfied does not count", () => {
  const m = bandsOf([
    running("T-1"), issue("T-2"), waits("T-3", ["T-1"]), waits("T-4", ["T-2"]), waits("T-5", ["T-3"]),
    issue("T-6", { deps: [{ key: "T-0", status: "done", satisfied: true }] }),
  ]);
  // T-3 waits for a running ticket, two bands above: it has no place in the band just above, so T-4 (under T-2) comes first.
  assert.deepEqual(bandKeys(m), [[], ["T-1"], ["T-2", "T-6"], ["T-4", "T-3"], ["T-5"]]);
  assert.equal(m.entries.get("T-5")!.band, 4);
});

test("a ticket that waits for two is one band lower than the lowest; a chain of three goes down one band each", () => {
  const m = bandsOf([running("T-1"), issue("T-2"), waits("T-3", ["T-1"]), waits("T-4", ["T-2", "T-3"]), waits("T-5", ["T-4"]), waits("T-6", ["T-5"])]);
  assert.deepEqual(m.entries.get("T-4")!.waitsOn, ["T-2", "T-3"]);
  assert.deepEqual([...m.entries.values()].map((e) => [e.key, e.depth]), [["T-1", 1], ["T-2", 2], ["T-3", 3], ["T-4", 4], ["T-5", 5], ["T-6", 6]]);
  // Every band past the fourth is drawn in the last one, in the order of their depth.
  assert.deepEqual(m.bands[4]!.keys, ["T-4", "T-5", "T-6"]);
});

test("inside a band: priority, then under the first ticket waited for in the band above, then number", () => {
  const m = bandsOf([
    issue("T-10", { priority: 3 }), issue("T-11", { priority: 3 }), issue("T-12", { priority: 3 }),
    waits("T-20", ["T-12"], { priority: 3 }), waits("T-21", ["T-10"], { priority: 3 }), waits("T-22", ["T-11"], { priority: 1 }),
  ]);
  assert.deepEqual(m.bands[2]!.keys, ["T-10", "T-11", "T-12"]);
  // T-22 is more urgent; then T-21 sits under T-10 and T-20 under T-12, though T-20 has the lower number.
  assert.deepEqual(m.bands[3]!.keys, ["T-22", "T-21", "T-20"]);
});

test("past ten waiting tickets the lowest bands fold into a line with their count; opening one is the page's state", () => {
  const many = [issue("T-1"), ...Array.from({ length: 6 }, (_, i) => waits(`T-${10 + i}`, ["T-1"])), ...Array.from({ length: 5 }, (_, i) => waits(`T-${30 + i}`, ["T-10"]))];
  const m = bandsOf(many);
  assert.deepEqual(m.bands.map((b) => [b.count, b.folded]), [[0, false], [0, false], [1, false], [6, false], [5, true]]);
  const open = bandsOf(many, toggleUnfolded(new Set(), 4));
  assert.equal(open.bands[4]!.folded, false);
  assert.deepEqual(toggleUnfolded(new Set([4]), 4), new Set());
  // Ten or fewer: nothing folds. Still too many with the far band folded: the band above folds too, the first never.
  assert.equal(bandsOf(many.slice(0, 10)).bands.some((b) => b.folded), false);
  const more = bandsOf([...many, ...Array.from({ length: 6 }, (_, i) => waits(`T-${50 + i}`, ["T-1"]))]);
  assert.deepEqual(more.bands.map((b) => b.folded), [false, false, false, true, true]);
});

test("the neighbours of a ticket are those it waits for and those that wait for it, directly; an unknown key has none", () => {
  const m = bandsOf([running("T-1"), waits("T-2", ["T-1"]), waits("T-3", ["T-2"]), waits("T-4", ["T-2"])]);
  assert.deepEqual(neighboursOf(m, "T-2"), { waitsOn: ["T-1"], waiters: ["T-3", "T-4"] });
  assert.deepEqual(neighboursOf(m, "T-1"), { waitsOn: [], waiters: ["T-2"] });
  assert.deepEqual(neighboursOf(m, "T-99"), { waitsOn: [], waiters: [] });
});

test("the chain behind a gesture of the human: yellow for the ticket, marked for all behind it, not for the others", () => {
  const m = bandsOf([issue("T-5", { you: "review" }), waits("T-6", ["T-5"]), waits("T-7", ["T-6"]), issue("T-8")]);
  assert.deepEqual([...m.entries.values()].map((e) => [e.key, e.yellow, e.behindHuman]), [["T-5", true, false], ["T-6", false, true], ["T-7", false, true], ["T-8", false, false]]);
});

test("a loop of dependencies ends the calculation: its tickets are further and marked, what waits for them goes lower", () => {
  const m = bandsOf([waits("T-1", ["T-2"]), waits("T-2", ["T-1"]), waits("T-3", ["T-3"]), waits("T-4", ["T-1"]), issue("T-5")]);
  assert.deepEqual(m.loops.sort(), ["T-1", "T-2", "T-3"]);
  assert.deepEqual([m.entries.get("T-1")!.band, m.entries.get("T-3")!.band, m.entries.get("T-4")!.depth, m.entries.get("T-5")!.band], [4, 4, 5, 2]);
});

test("a dependency that is not in the queue (done, not yet merged) holds no band; done and cancelled tickets are not drawn", () => {
  const m = bandsOf([issue("T-1", { deps: [{ key: "T-0", status: "done" }] }), issue("T-9", { ticketStage: "done", ticketState: undefined, status: "done" })]);
  assert.deepEqual(bandKeys(m), [[], [], ["T-1"], [], []]);
});
