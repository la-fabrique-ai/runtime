// T-192.2: a host that gives neither `stage` nor `state` (the line below has neither) still has tickets that wait for the human. The screen counts them by the
// console's own fallback (`waits`, or a problem, as the old console does), says the state is unknown when even that does not tell, and never lets the
// host's own state be overridden by it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { categoryOf } from "../../shared/src/console-engine/ticket-category.ts";
import { stateOf } from "../../shared/src/console-engine/ticket-state.ts";
import { buildRows, isYou } from "../console/screen-next/you/rows.ts";
import { rowOf } from "../console/screen-next/tickets/row.ts";
import { headerOf } from "../console/screen-next/ticket/header.ts";
import { stepsOf } from "../console/screen-next/ticket/stages.ts";
import { summarize } from "../console/screen-next/store/shell-store.ts";
import { countOf } from "../console/screen-next/model/rail-model.ts";
import { runtime } from "./console-fixture.ts";

const line = (id: string, status: string, more: object = {}) => ({ id, title: `title ${id}`, status, problems: [], ...more });

/** The tickets of a host that sends no stage and no state, read by the real engine. */
async function read(t: Parameters<typeof runtime>[0], tickets: object[]): Promise<any[]> {
  const r = runtime(t);
  r.put("tickets", { tickets, problems: [] });
  return (await r.action("issues.list", {})).data;
}

const NOW = Date.parse("2026-12-25T12:00:00.000Z");

test("without stage or state, what waits for the human is counted by `waits` or a problem, and a ticket that waits for nothing is not", async (t) => {
  const issues = await read(t, [
    line("T-1", "human-review"),
    line("T-2", "dev", { waiting: true }),
    line("T-3", "dev", { problems: [{ text: "bloqué", retryAt: null }] }),
    line("T-4", "dev"),
    line("T-5", "done"),
  ]);
  assert.ok(issues.every((i) => i.ticketState === undefined && i.ticketStage === undefined));
  assert.deepEqual(issues.map(isYou), [true, true, true, false, false]);
  assert.equal(summarize(issues).count, 3);
  assert.deepEqual(summarize(issues).unknown, 0);
  assert.deepEqual(issues.map(categoryOf), ["you", "you", "you", "other", "done"]);
  // A finished ticket that still carries a problem is counted nowhere as « à vous », as its category says.
  const finished = (await read(t, [line("T-6", "done", { problems: [{ text: "x", retryAt: null }] })]))[0];
  assert.deepEqual([isYou(finished), categoryOf(finished)], [false, "done"]);
  const rows = buildRows(issues, new Map(), NOW, { asked: [], held: [] });
  assert.deepEqual([...rows.asked, ...rows.held].map((row) => row.key).sort(), ["T-1", "T-2", "T-3"]);
  // The reason is the `waits` word the table knows; none for a problem alone.
  assert.equal(rows.asked.find((row) => row.key === "T-1")!.known, true);
  assert.equal(rows.asked.find((row) => row.key === "T-3")!.known, false);
});

test("the pills of the page « Tickets » and of a ticket have a stage and a state without stage or state from the host", async (t) => {
  const issues = await read(t, [line("T-1", "human-review"), line("T-4", "dev")]);
  const waiting = rowOf(issues[0], NOW), working = rowOf(issues[1], NOW);
  assert.equal(waiting.category, "you");
  assert.ok(waiting.state !== null && waiting.stage !== null);
  assert.ok(working.stage !== null);
  assert.equal(working.state, null);
  const head = headerOf(issues[0], undefined, issues);
  assert.ok(head.stage !== null);
  assert.equal(stepsOf(issues[0], undefined).filter((s) => s.status === "current").length, 1);
});

test("a line that even the fallback cannot place is unknown: counted apart, not as nothing, and it has its own pill", () => {
  const bare = { key: "T-7", title: "x", status: "x" } as any;
  assert.equal(stateOf(bare).source, "unknown");
  assert.equal(categoryOf(bare), "unknown");
  assert.equal(isYou(bare), false);
  assert.deepEqual(summarize([bare, { ...bare, key: "T-8", ticketState: "running" }]), { count: 0, held: 0, oldest: null, unknown: 1 });
  assert.notEqual(rowOf(bare, NOW).state, null);
});

test("with the host's state the fallback does not play, whatever waits, phase and problems say", () => {
  const hostile = { key: "T-1", title: "x", status: "x", ticketState: "running", ticketStage: "development", waits: "answer", phase: "human-review", problems: [{ text: "T-1 est à vous", retryAt: null }] } as any;
  assert.equal(stateOf(hostile).source, "host");
  assert.equal(isYou(hostile), false);
  assert.equal(categoryOf(hostile), "running");
  assert.equal(summarize([hostile]).count, 0);
});

test("the rail counts the tickets that wait and does not say zero for tickets of unknown state", () => {
  const bare = { key: "T-7", title: "x", status: "x" } as any;
  const store = { you: new Map([["a", { phase: "ready", value: summarize([bare]), stale: false }]]) } as any;
  assert.deepEqual(countOf(store, "a"), { kind: "n", n: 0, unknown: 1 });
});
