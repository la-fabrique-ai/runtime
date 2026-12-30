// T-252: the band « À vous » of the view « Dépendances »: what the host's closed state says goes there, what only waits for an executor leaves for « Partent ensuite », a ticket
// that no agent works on is not « En cours », the depth of what waits behind a ticket « À vous » does not change, and the card says the gesture and how many tickets it holds.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssueSummary } from "../console/engine/contract.ts";
import { FOLD_ABOVE, bandsOf } from "../console/screen-next/team/bands-model.ts";
import { TeamPageStore } from "../console/screen-next/store/team-page-store.ts";
import { depsViewModel, type DepsViewModel } from "../console/screen-next/team/deps-view.ts";
import { make } from "./console-next-fixture.ts";

const ticket = (key: string, more: Record<string, unknown> = {}): IssueSummary => ({ host: "h", key, title: `Titre ${key}`, status: "dev", priority: 2, ticketStage: "development", ticketState: "waiting", ...more }) as IssueSummary;
const you = (key: string, code: string, more: Record<string, unknown> = {}) => ticket(key, { ticketState: "you", stateReason: { code }, ...more });
const behind = (key: string, on: string[], more: Record<string, unknown> = {}) => ticket(key, { dependsOn: on.map((k) => ({ key: k, status: "dev", satisfied: false })), retained: true, ...more });
const working = [{ subtask: "x.1", executor: "executor-1", kind: "dev" }];
const keysOf = (issues: IssueSummary[]) => bandsOf(issues).bands.map((b) => b.keys);

test("a ticket the host says is for the human goes to « À vous », whatever the reason: review, pull request, question, approval", () => {
  const m = bandsOf([you("T-1", "review"), you("T-2", "merge", { ticketStage: "pull-request" }), you("T-3", "question"), you("T-4", "spec-approval", { ticketStage: "spec" }), you("T-5", "launch", { ticketStage: "ready" })]);
  assert.deepEqual(m.bands[0]!.keys.sort(), ["T-1", "T-2", "T-3", "T-4", "T-5"]);
  assert.deepEqual(m.bands.slice(1).map((b) => b.count), [0, 0, 0, 0]);
});

test("a ticket that only waits for a free executor leaves next; one whose state is unknown is further, never leaving", () => {
  const unknown = { host: "h", key: "T-2", title: "x", status: "dev" } as IssueSummary;
  assert.deepEqual(keysOf([ticket("T-1"), unknown]), [[], [], ["T-1"], [], ["T-2"]]);
});

test("a ticket in preparation with no agent is not running: « À vous » when it waits for the human, « waiting for a ticket » when it waits for one, else further", () => {
  const prep = { ticketStage: "plan", ticketState: "running" };
  const m = keysOf([ticket("T-1", prep), you("T-2", "split-approval", { ticketStage: "plan" }), behind("T-3", ["T-9"], prep), ticket("T-9", { ticketState: "running", working })]);
  assert.deepEqual(m, [["T-2"], ["T-9"], [], ["T-3"], ["T-1"]]);
});

test("a ticket an agent works on is running, in preparation or not", () => {
  assert.deepEqual(keysOf([ticket("T-1", { ticketStage: "plan", ticketState: "running", working }), ticket("T-2", { ticketState: "replacement" })])[1], ["T-1", "T-2"]);
});

test("a ticket in preparation that the Pilot works on is running, and what waits for it stands one band below", () => {
  const pilot = { state: "working", on: null, since: "2026-12-30T10:00:00Z" };
  const m = keysOf([ticket("T-1", { ticketStage: "plan", ticketState: "running", pilot }), behind("T-2", ["T-1"])]);
  assert.deepEqual(m, [[], ["T-1"], [], ["T-2"], []]);
});

test("a ticket behind a ticket « À vous » keeps its dependency band and the yellow; one « À vous » that waits for a ticket stays in « À vous »", () => {
  const m = bandsOf([you("T-1", "review"), behind("T-2", ["T-1"]), behind("T-3", ["T-2"]), you("T-4", "question", { dependsOn: [{ key: "T-3", status: "dev", satisfied: false }] })]);
  assert.deepEqual(m.bands.map((b) => b.keys), [["T-1", "T-4"], [], [], ["T-2"], ["T-3"]]);
  assert.deepEqual([m.entries.get("T-1")!.yellow, m.entries.get("T-2")!.behindHuman, m.entries.get("T-3")!.behindHuman], [true, true, true]);
});

test("« À vous » never folds and does not count toward the bound", () => {
  const humans = Array.from({ length: FOLD_ABOVE + 5 }, (_, i) => you(`T-${i + 1}`, "review"));
  const none = bandsOf(humans);
  assert.deepEqual(none.bands.map((b) => b.folded), [false, false, false, false, false]);
  // Ten tickets leaving next after fifteen « À vous »: no fold. Past the bound the far bands fold, never the first.
  const next = Array.from({ length: FOLD_ABOVE }, (_, i) => ticket(`T-${100 + i}`));
  assert.equal(bandsOf([...humans, ...next]).bands.some((b) => b.folded), false);
  const held = Array.from({ length: 3 }, (_, i) => behind(`T-${200 + i}`, ["T-100"]));
  assert.deepEqual(bandsOf([...humans, ...next, ...held]).bands.map((b) => b.folded), [false, false, false, true, false]);
});

test("inside « À vous »: the one that holds the most first, then priority, then number", () => {
  const m = bandsOf([you("T-1", "review", { priority: 2 }), you("T-2", "review", { priority: 1 }), you("T-3", "review", { priority: 2 }), you("T-4", "review", { priority: 4 }), behind("T-9", ["T-4"]), behind("T-10", ["T-9"])]);
  assert.deepEqual(m.bands[0]!.keys, ["T-4", "T-2", "T-1", "T-3"]);
  assert.equal(m.entries.get("T-4")!.retains, 2);
});

test("the card says the closed gesture and the number of tickets held; the other bands' cards say none; no banner in this view", async () => {
  const issues = [you("T-1", "review"), behind("T-2", ["T-1"]), behind("T-3", ["T-2"]), you("T-4", "merge", { ticketStage: "pull-request", title: "Relire" })];
  const t = make({ "issues.list": () => issues, "team.list": () => [] });
  await t.shell.refresh();
  const page = new TeamPageStore(() => {}, () => {});
  page.open();
  const m = depsViewModel(t.shell, page, t.now()) as Extract<DepsViewModel, { phase: "ready" }>;
  const cards = new Map(m.bands.flatMap((b) => b.cards).map((c) => [c.key, c]));
  assert.deepEqual([cards.get("T-1")!.ask!.verb, cards.get("T-1")!.ask!.retains, cards.get("T-4")!.ask!.verb, cards.get("T-4")!.ask!.retains], ["Relire", 2, "Fusionner", 0]);
  assert.equal(cards.get("T-2")!.ask, null);
  assert.equal("banner" in m, false);
});
