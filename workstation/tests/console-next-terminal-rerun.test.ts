// T-246.1: « Livrer… » and the other kept gestures start their command again when the previous one is over. A state machine (rule 3) and a bug that happened (rule 6: the click of a finished
// ship only showed its terminal, whose shell was still open), and a boundary (rule 1): never two `forge ship` of a ticket, never two updates of a host, and nothing started on a guess.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DecideStore, type Launcher } from "../console/screen-next/store/decide-store.ts";
import { REUSED, terminalStart, type DeliveryKind } from "../console/screen-next/ticket/terminal-argv.ts";
import { fakeMarker } from "./console-next-marker-fake.ts";

const BIN = "/opt/forge/bin/forge";
const CASES: { kind: DeliveryKind; id: string; ticket: string; host: string; argv: string[] }[] = [
  { kind: "ship", id: "a/T-1", ticket: "T-1", host: "a", argv: [BIN, "ship", "T-1", "--host", "a"] },
  { kind: "project", id: "a", ticket: "", host: "a", argv: [BIN, "project", "--host", "a"] },
  { kind: "update", id: "a", ticket: "", host: "a", argv: [BIN, "update", "--host", "a"] },
  { kind: "install-host", id: "a", ticket: "", host: "a", argv: [BIN, "install", "--host", "a"] },
  { kind: "remove-host", id: "a", ticket: "", host: "a", argv: [BIN, "remove", "--host", "a"] },
  { kind: "attach", id: "", ticket: "", host: "", argv: [BIN, "attach"] },
  { kind: "install-new", id: "", ticket: "", host: "", argv: [BIN, "install"] },
];

function setup() {
  const started: string[][] = [], shown: string[] = [], living = new Set<string>();
  const l: Launcher = { async start(a) { started.push(a); const t = `term-${started.length}`; living.add(t); return t; }, alive: (t) => living.has(t), show: (t) => { shown.push(t); } };
  const m = fakeMarker();
  const store = () => new DecideStore(l, m.marker, () => "/home/x", () => {});
  return { started, shown, living, m, store };
}
const click = (s: DecideStore, c: (typeof CASES)[number]) => s.open(c.kind, c.id, c.ticket, c.host, c.argv, "t");

for (const c of CASES) {
  test(`${c.kind}: the click shows the terminal while the command runs, starts it again in a new terminal once it is over, and leaves the old terminal alone`, async () => {
    const { started, shown, living, m, store } = setup();
    const s = store();
    assert.equal(await click(s, c), "opened");
    assert.equal(await click(s, c), "shown", "running: it comes back");
    assert.equal(started.length, 1, "and nothing starts beside it");
    m.finish(`${c.kind}|${c.id}`);
    assert.ok(living.has("term-1"), "the shell of the finished command is still open");
    assert.equal(await click(s, c), "opened", "over: the command starts again");
    assert.equal(started.length, 2);
    assert.deepEqual(started[1]!.slice(-c.argv.length), c.argv, "the argv that terminalArgv checked");
    assert.ok(living.has("term-1") && shown.at(-1) === "term-2", "the old terminal is neither closed nor shown nor typed in");
    assert.equal(await click(s, c), "shown", "the new run is the one that is followed");
    assert.equal(started.length, 2);
  });
}

test("a double click starts once", async () => {
  const { started, store } = setup();
  const s = store();
  const [a, b] = await Promise.all([click(s, CASES[0]!), click(s, CASES[0]!)]);
  assert.deepEqual([a, b].sort(), ["busy", "opened"]);
  assert.equal(started.length, 1);
});

test("a marker that cannot be told starts nothing: the terminal is shown if there is one, and the human is told to close it; once it is closed the next click starts", async () => {
  const c = CASES[0]!, slot = "ship|a/T-1";
  const { started, shown, living, m, store } = setup();
  const s = store();
  assert.equal(await click(s, c), "opened");
  m.set(slot, { state: "unknown", address: "term-1" });
  assert.equal(await click(s, c), "unknown");
  assert.equal(s.unknown, "ship");
  assert.deepEqual([started.length, shown.at(-1)], [1, "term-1"]);
  assert.equal(await click(s, c), "unknown", "still open: still nothing started, on every click");
  assert.equal(await click(s, c), "unknown");
  assert.equal(started.length, 1);
  living.delete("term-1");
  assert.equal(await click(s, c), "opened", "closed by the human: the click starts it");
  assert.equal(s.unknown, null);
  m.breakReading();
  const t = setup();
  t.m.breakReading();
  const u = t.store();
  assert.equal(await click(u, c), "unknown", "an unreadable marker with no terminal known never starts");
  assert.equal(await click(u, c), "unknown");
  assert.equal(t.started.length, 0);
  assert.throws(() => terminalStart("ship", c.argv, "/h"), "a kept gesture is never started without its marker");
});

test("a console restarted: no address in memory and a beginning without an end starts no second command; the terminal found by the address the engine kept comes back", async () => {
  const c = CASES[0]!, slot = "ship|a/T-1";
  const { started, shown, living, m, store } = setup();
  assert.equal(await click(store(), c), "opened");
  await new Promise((r) => setImmediate(r)); // the address reaches the engine's index
  const again = store(); // a new console: its memory holds no terminal
  assert.equal(await click(again, c), "shown", "alive and running: shown");
  assert.equal(started.length, 1);
  assert.equal(shown.at(-1), "term-1");
  m.set(slot, { state: "running" }); // no address kept
  assert.equal(await click(store(), c), "unknown", "a beginning without an end and no terminal to find: not started");
  assert.equal(started.length, 1);
  assert.equal(await click(store(), c), "unknown", "again, still nothing started on a guess");
  assert.equal(started.length, 1);
  m.set(slot, { state: "running", address: "term-1" });
  living.clear();
  assert.equal(await click(store(), c), "opened", "the terminal Herdr no longer lists is gone: its command cannot be going on");
  assert.equal(started.length, 2);
});

test("a click starts with the marker's path drawn for this launch, and a failed start is said", async () => {
  const c = CASES[0]!;
  const { started, m, store } = setup();
  const s = store();
  await click(s, c);
  assert.deepEqual(started[0]!.slice(started[0]!.indexOf("sh", started[0]!.indexOf("-c")) + 1, -c.argv.length), ["/m/1"]);
  assert.deepEqual(m.begun, ["ship|a/T-1"]);
});

test("« accepter » and « relancer » start afresh whatever a marker says, and write none", async () => {
  const { started, m, store } = setup();
  const s = store();
  const accept = [BIN, "ticket", "T-1", "accept", "--host", "a"], relaunch = [BIN, "ticket", "T-1", "relaunch", "--host", "a"];
  s.askAccept("a/T-1");
  assert.equal(await s.open("accept", "a/T-1", "T-1", "a", accept, "t"), "opened");
  assert.equal(await s.open("relaunch", "a/T-1", "T-1", "a", relaunch, "t"), "opened");
  assert.equal(await s.open("relaunch", "a/T-1", "T-1", "a", relaunch, "t"), "opened", "again, even with the first terminal alive");
  assert.equal(started.length, 3);
  assert.deepEqual(m.begun, [], "no marker");
  assert.ok(!REUSED.includes("accept") && !REUSED.includes("relaunch"));
});

test("the script of a kept gesture is fixed, takes the marker as its first argument and the argv after it; the kinds that start afresh take no marker", () => {
  const argv = [BIN, "ship", "T-1", "--host", "a"];
  const kept = terminalStart("ship", argv, "/h", "/m/x");
  assert.deepEqual(kept.slice(-6), ["/m/x", ...argv]);
  assert.ok(!kept.slice(0, -6).join(" ").includes("/m/x") && !kept.slice(0, -6).join(" ").includes("T-1"));
  assert.deepEqual(terminalStart("accept", argv, "/h", "/m/x").slice(-5), argv);
  assert.equal(terminalStart("ship", argv, "/h", "/m/x")[10], terminalStart("update", argv, "/h", "/m/y")[10], "one script for the kept kinds");
});

test("a start that fails after a finished run leaves the old terminal unfollowed: the next click starts the command", async () => {
  const c = CASES[0]!, slot = "ship|a/T-1";
  const { started, living, m, store } = setup();
  let calls = 0;
  const l: Launcher = { async start(a) { calls++; if (calls === 2) return null; started.push(a); const t = `term-${started.length}`; living.add(t); return t; }, alive: (t) => living.has(t), show: () => {} };
  // The real marker begins a launch as « none », without an address.
  const marker = { ...m.marker, async begin(sl: string) { const p = await m.marker.begin(sl); m.set(sl, { state: "none" }); return p; } };
  const s = new DecideStore(l, marker, () => "/home/x", () => {});
  assert.equal(await click(s, c), "opened");
  m.finish(slot);
  assert.equal(await click(s, c), "failed");
  assert.equal(await click(s, c), "opened", "the finished terminal is still open, and is not what the click shows");
  assert.equal(started.length, 2);
});
