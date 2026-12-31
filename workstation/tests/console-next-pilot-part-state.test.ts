// What the parts of the page « Pilote » in blocks share with the page's copy (T-201.1): a snapshot read as data, an intent read once.
import assert from "node:assert/strict";
import { test } from "node:test";
import { IntentReader, nextIntent, readIntent, readSnapshot } from "../console/screen-next/pilot/part-state.ts";

const snap = () => ({
  host: "h", widths: { railPx: 60, menuPx: 216, menuIcons: false, sideBeside: true, gesturesBelow: false, panelOver: false, outline: false, panelBeside: false },
  rail: { state: "hosts", items: [{ host: "h", name: "H", initials: "h", count: { kind: "loading" }, chosen: true, unreadable: false, old: false }] },
  menu: { project: "P", entries: [{ key: "pilot", icon: "compass", count: null, opens: { kind: "here", page: "pilot" }, selected: true }] },
  model: { state: "working", head: null, restart: false, body: "terminal", button: "new-session", queue: { kind: "ready", lines: [{ key: "T-1", title: "t", on: null, since: "", rank: 1 }], working: null } },
  session: { since: null, tool: null, instructions: null }, actions: { confirming: false, busy: false, failed: null }, columnOpen: false, at: 1,
});

test("a whole snapshot is read; a title is bounded again here, never trusted", () => {
  const s = snap(); s.model.queue.lines[0]!.title = "x".repeat(500);
  const read = readSnapshot(JSON.parse(JSON.stringify(s)));
  assert.ok(read !== null);
  assert.ok(read.model.queue.kind === "ready" && [...read.model.queue.lines[0]!.title].length <= 80);
});

test("no snapshot, or one that is not of the form, is nothing (the part draws nothing)", () => {
  assert.equal(readSnapshot(null), null);
  assert.equal(readSnapshot(undefined), null);
  assert.equal(readSnapshot("x"), null);
  assert.equal(readSnapshot({}), null);
  for (const break_ of [(s: any) => { s.model.state = "bogus"; }, (s: any) => { s.menu.entries = "x"; }, (s: any) => { s.rail = { state: "hosts" }; }, (s: any) => { s.model.queue.lines = [1]; }, (s: any) => { delete s.widths; }, (s: any) => { s.at = "now"; }]) {
    const s = snap(); break_(s);
    assert.equal(readSnapshot(s), null);
  }
});

test("an intent is a closed word with a bounded argument", () => {
  assert.deepEqual(readIntent({ seq: 5, kind: "ticket", arg: "T-1" }), { seq: 5, kind: "ticket", arg: "T-1" });
  assert.equal(readIntent({ seq: 5, kind: "rm -rf", arg: null }), null);
  assert.equal(readIntent({ seq: "5", kind: "menu", arg: null }), null);
  assert.equal(readIntent({ seq: 5, kind: "menu", arg: "x".repeat(201) }), null);
  assert.equal(readIntent({ seq: 5, kind: "menu", arg: { a: 1 } }), null);
});

test("an intent is applied once, and the one left by an earlier run is not played", () => {
  const r = new IntentReader();
  const old = nextIntent(0, "session", null, 100);
  assert.equal(r.take(old), null, "the first read only sets the mark");
  assert.equal(r.take(old), null);
  const click = nextIntent(old.seq, "toggle-column", null, 50);
  assert.ok(click.seq > old.seq, "a click is always above the last one seen, whatever the clock says");
  assert.deepEqual(r.take(click), click);
  assert.equal(r.take(click), null);
  assert.equal(r.take("junk"), null);
});
