// The gestures of a row of « À vous » (T-170.3): shown only when the host offers them, done here only for « Donner le départ » and « Reprendre », with the
// ticket and the version the row shows; a ticket that changed is not acted on; one gesture at a time; an unknown outcome is read back first.
import assert from "node:assert/strict";
import { test } from "node:test";
import { gesturesFor } from "../console/screen-next/you/gestures.ts";
import { reasonInfo } from "../console/screen-next/you/reasons.ts";
import { detail, issue, make, refused } from "./console-next-fixture.ts";

const launchable = (version = 3) => detail("T-1", { offers: { approve: {}, change: {}, launch: true }, plan: { version, tickets: [], found: [] } });
const kinds = (code: string, d?: any) => gesturesFor(reasonInfo({ code }).info, d).map((g) => g.kind);

test("a gesture the host does not offer is not shown; one that only opens a page needs no offer", () => {
  assert.deepEqual(kinds("launch"), ["open"], "no detail yet: neither « Donner le départ » nor a change is shown, but the row opens the ticket");
  assert.deepEqual(kinds("launch", launchable()), ["start"]);
  assert.deepEqual(kinds("launch", detail("T-1", { offers: { approve: {}, change: { split: 3 }, launch: true } })), ["start", "change"]);
  assert.deepEqual(kinds("paused"), ["open"], "« Reprendre » only when the host offers the resume");
  assert.deepEqual(kinds("paused", detail("T-1", { ticketOffers: { resume: true } })), ["resume", "open"]);
  assert.deepEqual(kinds("spec-approval"), ["open"], "no approval offered, none shown; the row opens the ticket");
  assert.deepEqual(kinds("spec-approval", detail("T-1", { offers: { approve: { spec: 2 }, change: {} } })), ["validate"]);
  assert.deepEqual(kinds("review"), ["review"]);
  assert.deepEqual(kinds("merge"), ["pull-requests"]);
});

test("there is no approval of a spec or of a plan done in the row: « Lire et valider » opens the page of the ticket, on the file", () => {
  const g = gesturesFor(reasonInfo({ code: "split-approval" }).info, detail("T-1", { offers: { approve: { split: 2 }, change: {} } }));
  assert.deepEqual(g.map((x) => [x.kind, x.where]), [["validate", "ticket"]]);
  for (const code of ["spec-approval", "split-approval", "question", "answer", "review", "merge", "held", "refused-review", "problem", "change"]) {
    const all = gesturesFor(reasonInfo({ code }).info, detail("T-1", { offers: { approve: { spec: 1, split: 1 }, change: { spec: 1, split: 1 }, launch: true }, ticketOffers: { resume: true }, deliveryCommands: { fetch: [], ship: [] } }));
    assert.ok(all.every((x) => x.where !== "here"), `${code} does nothing in place`);
  }
});

const started = () => make({
  "issues.list": () => [issue("T-1", "launch", 4)],
  "issues.show": () => launchable(3),
  "plan.start": () => ({}),
  "notebook.read": () => ({ pending: [] }),
});
const rowOf = (m: ReturnType<typeof make>) => m.you.rows().asked.concat(m.you.rows().held)[0]!;

test("« Donner le départ » goes with the ticket, once the ticket was read again and still offers it at the version the row shows", async () => {
  const m = started();
  await m.shell.refresh();
  m.you.tick();
  await new Promise((r) => setImmediate(r));
  const row = rowOf(m);
  assert.equal(row.version, 3);
  assert.ok(row.gestures.some((g) => g.kind === "start"));
  await m.you.gesture(row, "start");
  const sent = m.calls.filter((c) => c.action === "plan.start");
  assert.deepEqual(sent.map((c) => c.payload), [{ host: "a", issueKey: "T-1" }]);
  assert.ok(m.calls.findIndex((c) => c.action === "plan.start") > m.calls.findLastIndex((c, i) => c.action === "issues.show" && i < m.calls.findIndex((x) => x.action === "plan.start")), "the ticket is read right before the gesture");
});

test("a ticket that changed since the row was drawn (no longer offered, or another plan version) sends nothing", async () => {
  let shown: any = launchable(3);
  const m = make({ "issues.list": () => [issue("T-1", "launch", 4)], "issues.show": () => shown, "plan.start": () => ({}), "notebook.read": () => ({ pending: [] }) });
  await m.shell.refresh(); m.you.tick(); await new Promise((r) => setImmediate(r));
  const row = rowOf(m);
  shown = launchable(4);
  await m.you.gesture(row, "start");
  assert.equal(m.count("plan.start"), 0, "the plan changed to version 4: the row said 3");
  shown = detail("T-1", { offers: { approve: {}, change: {} } });
  await m.you.gesture(row, "start");
  assert.equal(m.count("plan.start"), 0, "no longer offered");
});

test("« Reprendre » is sent with the ticket, only where the host offers it", async () => {
  const m = make({
    "issues.list": () => [issue("T-2", "paused", 4)], "issues.show": () => detail("T-2", { ticketOffers: { resume: true }, plan: { version: 5, tickets: [], found: [] } }),
    "tickets.resume": () => ({}), "notebook.read": () => ({ pending: [] }),
  });
  await m.shell.refresh(); m.you.tick(); await new Promise((r) => setImmediate(r));
  const row = rowOf(m);
  assert.deepEqual([row.version, row.gestures[0]!.kind], [5, "resume"]);
  await m.you.gesture(row, "resume");
  assert.deepEqual(m.calls.filter((c) => c.action === "tickets.resume").map((c) => c.payload), [{ host: "a", issueKey: "T-2" }]);
});

test("one gesture at a time; a refusal is told and sends no second one; an outcome not known is read back before another goes", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  let mode: "slow" | "unknown" | "ok" = "slow";
  let offered = true;
  const m = make({
    "issues.list": () => [issue("T-1", "launch", 4)], "notebook.read": () => ({ pending: [] }),
    "issues.show": () => (offered ? launchable(3) : detail("T-1", { offers: { approve: {}, change: {} } })),
    "plan.start": async () => { if (mode === "slow") await gate; if (mode === "unknown") return refused("outcome_unknown", "no ack"); return {}; },
  });
  await m.shell.refresh(); m.you.tick(); await new Promise((r) => setImmediate(r));
  const row = rowOf(m);
  const first = m.you.gesture(row, "start");
  await new Promise((r) => setImmediate(r));
  await m.you.gesture(row, "start"); // pressed again while the first is under way
  release();
  await first;
  assert.equal(m.count("plan.start"), 1, "the second press sent nothing");
  // unknown outcome: the next gesture reads back first (the ticket no longer offers it: it happened) and does not send
  mode = "unknown"; offered = true;
  await m.you.gesture(row, "start");
  assert.equal(m.count("plan.start"), 2);
  offered = false; // what the read-back will see: no longer offered
  await m.you.gesture(row, "start"); // changed since the row: nothing sent either
  assert.equal(m.count("plan.start"), 2);
  offered = true; mode = "ok";
  await m.you.gesture(row, "start");
  assert.equal(m.count("plan.start"), 2, "the unknown outcome is settled first; the new send waits for the next press");
  await m.you.gesture(row, "start");
  assert.equal(m.count("plan.start"), 3);
});

test("a row's gestures, version included, come from the detail read, so a detail that failed shows only the gestures that open", async () => {
  const m = make({ "issues.list": () => [issue("T-1", "launch", 4)], "issues.show": () => new Error("slow"), "notebook.read": () => ({ pending: [] }) });
  await m.shell.refresh(); m.you.tick(); await new Promise((r) => setImmediate(r));
  const row = rowOf(m);
  assert.deepEqual(row.gestures.map((g) => g.kind), ["open"], "nothing offered: the row still opens the ticket");
  assert.equal(row.version, null);
});
