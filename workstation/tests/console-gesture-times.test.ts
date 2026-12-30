// T-247.1: the durations of a write gesture are kept as gesture names and numbers only, bounded, and the measure tool reads them without sending a gesture (docs/reading.md, « Measuring a write »).
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FILE, GestureRun, KEEP_RUNS, MAX_MS, readTimes, recordRelease, summarise } from "../console/engine/gesture-times.ts";
import { renderWrites } from "../console/engine/measure.ts";
import { runtime, whole } from "./console-fixture.ts";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { detail, issue, make } from "./console-next-fixture.ts";

const folder = (t: test.TestContext) => { const d = mkdtempSync(join(tmpdir(), "gesture-times-")); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
/** A clock that moves by the given steps at each reading: no real delay. */
const clock = (...steps: number[]) => { let at = 0, i = 0; return () => (at += steps[i++] ?? 0); };

// Rule 7 (logic several callers depend on): the steps are recorded in the order they happened, per gesture.
test("the steps of a gesture are kept in the order they happened, with the clock given", async (t) => {
  const home = folder(t);
  const run = new GestureRun(home, "spec.validate", clock(0, 12, 0, 30, 0, 45));
  await run.time("before", async () => undefined);
  await run.time("write", async () => undefined);
  await run.time("after", async () => undefined);
  run.finish();
  recordRelease(home, "spec.validate", 130);
  assert.deepEqual(readTimes(home)["spec.validate"], [[["before", 12], ["write", 30], ["after", 45], ["release", 130]]]);
});

// Rule 1 (what leaves the machine, here what is written): names and numbers only, bounded, mode 0600, a value that is not a number ignored.
test("the file holds gesture names and numbers only, stays bounded and ignores a value that is not a number", (t) => {
  const home = folder(t);
  for (let i = 0; i < KEEP_RUNS + 5; i++) recordRelease(home, "tickets.pause", i);
  recordRelease(home, "tickets.pause", "a comment text");
  recordRelease(home, "tickets.pause", MAX_MS + 1);
  recordRelease(home, "tickets.pause", Number.NaN);
  recordRelease(home, "a ticket title: secret", 5);
  assert.equal(statSync(join(home, FILE)).mode & 0o777, 0o600);
  const kept = JSON.parse(readFileSync(join(home, FILE), "utf8")) as { gestures: Record<string, [string, number][][]> };
  assert.deepEqual(Object.keys(kept.gestures), ["tickets.pause"]);
  assert.equal(kept.gestures["tickets.pause"]!.length, KEEP_RUNS);
  assert.ok(kept.gestures["tickets.pause"]!.every((run) => run.every(([stage, ms]) => stage === "release" && Number.isInteger(ms) && ms >= 0 && ms <= MAX_MS)));
  assert.doesNotMatch(readFileSync(join(home, FILE), "utf8"), /comment|secret|title/);
  // A file edited by hand: the bad parts go, the good stay.
  writeFileSync(join(home, FILE), JSON.stringify({ v: 1, gestures: { "tickets.pause": [[["write", "fast"], ["after", 9]], "x"], "not a gesture": [[["write", 1]]], "tickets.comment": [[["write", 4, "extra"], ["nope", 3]]] } }));
  assert.deepEqual(readTimes(home), { "tickets.pause": [[["after", 9]]], "tickets.comment": [[["write", 4]]] });
});

// Rule 2 (a contract between two sides): the engine records what a real gesture did, in order, and the text of a comment is not in the file.
test("a comment records its write then its read after; the comment text and the ticket are not in the file", async (t) => {
  const r = runtime(t);
  r.put("ticket.read", whole("pr-review"));
  const reply = await r.action("tickets.comment", { issueKey: "T-3", text: "mot de passe: hunter2", gesture: "g-1" });
  assert.ok(!reply.error);
  assert.deepEqual(readTimes(r.path())["tickets.comment"]?.[0]?.map(([s]) => s), ["write", "after"]);
  await r.action("gesture.released", { gesture: "tickets.comment", ms: 80 });
  assert.deepEqual(readTimes(r.path())["tickets.comment"]?.[0]?.map(([s]) => s), ["write", "after", "release"]);
  assert.doesNotMatch(readFileSync(join(r.path(), FILE), "utf8"), /hunter2|Recherche|T-3/);
});

// Rule 5: the measure tool reads; reading sends no gesture to any host.
test("the write measure reads what was kept and sends nothing to a host", async (t) => {
  const r = runtime(t);
  recordRelease(r.path(), "tickets.priority", 40);
  recordRelease(r.path(), "tickets.priority", 60);
  const lines = renderWrites(summarise(readTimes(r.path())));
  assert.match(lines, /tickets\.priority \(2 runs\)/);
  assert.deepEqual(summarise(readTimes(r.path()))["tickets.priority"]!.stages.release, { n: 2, median: 50, max: 60 });
  assert.equal(r.calls().length, 0);
});

// Rule 2: the screen gives the engine the time its button stayed grey: the action's name and a number, once, and nothing else.
test("the screen gives the engine the time of the grey button: a host, a gesture name and a number", async () => {
  const t = make({ "issues.list": () => [issue("T-41", null, null, { ticketStage: "development", priority: 3 })], "issues.show": () => detail("T-41", { gestures: { pause: true } }, { ticketStage: "development", ticketState: "running" }), "tickets.pause": () => detail("T-41", {}, {}), "gesture.released": () => null } as any);
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, () => {});
  await t.shell.refresh();
  ticket.openTicket("a", "T-41");
  await ticket.readDetail(true);
  await ticket.send("pause", {});
  await new Promise((r) => setImmediate(r));
  const said = t.calls.filter((c) => c.action === "gesture.released").map((c) => c.payload as { gesture: string; ms: number });
  assert.equal(said.length, 1);
  assert.deepEqual(Object.keys(said[0]!).sort(), ["gesture", "host", "ms"]);
  assert.equal(said[0]!.gesture, "tickets.pause");
  assert.ok(Number.isInteger(said[0]!.ms));
});
