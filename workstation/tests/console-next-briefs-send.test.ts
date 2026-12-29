// The deposit of the page « Briefs » (T-196.3): nothing goes before the click, an empty selection sends nothing, a modified brief is not ticked by itself, the briefs go one
// at a time by their own action, a brief that failed stays ticked and the list says brief by brief what left and what did not, the folder is read at the opening, after a deposit and on
// demand but not at each refresh, a search keeps the list of before until its answer. Over a stand-in engine; the store only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BriefsStore } from "../console/screen-next/store/briefs-store.ts";
import type { ShellStore } from "../console/screen-next/store/shell-store.ts";
import { engine, refused, T0 } from "./console-next-fixture.ts";

const entry = (name: string, state: string, extra: Record<string, unknown> = {}) => ({ name, kind: "file", files: 1, title: name, state, seen: null, host: null, ...extra });
const LOCAL = { host: "a", status: "ok", folder: "briefs", set: "notes", current: 2, entries: [entry("one.md", "new"), entry("two.md", "new"), entry("mod.md", "modified", { seen: 1, host: 1, retains: [{ key: "T-1", title: "t", status: "x" }] })] };
const DEPOSITED = { host: "a", entries: [], sets: ["notes"], failed: [], unread: 0, versions: true };

function page(writes: Record<string, (p: any) => unknown> = {}, local: () => unknown = () => LOCAL) {
  let now = T0;
  const read = engine({ "briefs.local": local, "briefs.deposited": () => DEPOSITED, "briefs.search": (p) => ({ text: p.text, local: ["two.md"], deposited: [], counts: { all: 1, toSend: 1, awaits: 0, running: 0, done: 0, none: 0 } }), "briefs.diff": () => ({ host: "a", set: "notes", brief: "mod.md", files: [], more: 0 }) });
  const write = engine({ "briefs.push": (p) => ({ host: "a", set: "notes", brief: p.brief }), ...writes });
  const waits: (() => void)[] = [];
  const store = new BriefsStore({ host: "a" } as ShellStore, read.reader, write.reader, () => now, () => {}, false, () => {}, (_ms, fn) => { waits.push(fn); return () => {}; });
  return { s: store, read, write, advance: (ms: number) => { now += ms; }, waits };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
const pushed = (w: ReturnType<typeof page>) => w.write.calls.filter((c) => c.action === "briefs.push").map((c) => c.payload.brief);

test("nothing is sent by opening, ticking or reading: only « Déposer la sélection » sends, and with nothing ticked it sends nothing", async () => {
  const p = page();
  p.s.open(); await settle();
  p.s.model();
  const ticked = () => { const m = p.s.model(); return m.local.kind === "ready" ? m.local.rows.filter((r) => r.checked).map((r) => r.name) : []; };
  assert.deepEqual(ticked(), [], "nothing is ticked at the opening");
  await p.s.sendSelection();
  assert.deepEqual(p.write.calls, []);
  p.s.toggle("one.md"); p.s.toggle("one.md"); // ticked, then cleared
  await p.s.sendSelection();
  assert.deepEqual(p.write.calls, []);
});

test("the ticked briefs go one by one, each by its own action naming the brief and nothing else; a brief that changes tickets is sent only when ticked", async () => {
  const p = page();
  p.s.open(); await settle(); p.s.model(); p.s.toggleAllNew();
  await p.s.sendSelection();
  assert.deepEqual(pushed(p), ["one.md", "two.md"]);
  assert.deepEqual(p.write.calls.map((c) => Object.keys(c.payload).sort()), [["brief", "host"], ["brief", "host"]]);
  assert.deepEqual(p.s.sent.map((r) => [r.name, r.ok]), [["one.md", true], ["two.md", true]]);
  const q = page(); q.s.open(); await settle(); q.s.model(); q.s.toggleAllNew();
  q.s.toggle("mod.md"); q.s.model();
  await q.s.sendSelection();
  assert.deepEqual(pushed(q), ["one.md", "two.md", "mod.md"]);
});

test("a deposit that partly fails says brief by brief what left and what did not, and the brief that failed stays ticked", async () => {
  const p = page({ "briefs.push": (x) => (x.brief === "one.md" ? refused("brief_stale", "newer on the host") : { host: "a", set: "notes", brief: x.brief }) });
  p.s.open(); await settle(); p.s.model(); p.s.toggleAllNew();
  await p.s.sendSelection();
  assert.deepEqual(p.s.sent.map((r) => [r.name, r.ok]), [["one.md", false], ["two.md", true]]);
  assert.match(p.s.sent[0]!.text, /newer on the host/);
  const m = p.s.model();
  assert.deepEqual(m.local.kind === "ready" && m.local.rows.filter((r) => r.checked).map((r) => r.name), ["one.md"], "two left, so it is no longer ticked");
});

test("a deposit whose outcome is not known stops the others, which stay ticked, and is read back before any new one", async () => {
  let known = false;
  const p = page({ "briefs.push": () => refused("outcome_unknown") }, () => ({ ...LOCAL, entries: known ? LOCAL.entries.slice(1) : LOCAL.entries }));
  p.s.open(); await settle(); p.s.model(); p.s.toggleAllNew();
  await p.s.sendSelection();
  assert.deepEqual(pushed(p), ["one.md"], "the second is not sent after an unknown outcome");
  assert.deepEqual(p.s.sent.map((r) => r.ok), [false, false]);
  known = true; // the host did get it
  p.s.reread(); await settle();
  p.s.model();
  await p.s.sendSelection();
  assert.deepEqual(pushed(p), ["one.md"], "the next click reads back first and sends nothing");
  assert.deepEqual(p.s.sent.find((r) => r.name === "one.md")?.ok, true);
});

test("the folder of this machine is read when the page opens, after a deposit and on « Relire le poste », never at each refresh; the host is read again by itself, one read at a time", async () => {
  const p = page();
  p.s.tick();
  assert.deepEqual([p.read.count("briefs.local"), p.read.count("briefs.deposited")], [0, 0], "not shown: nothing is read");
  p.s.open(); await settle();
  assert.deepEqual([p.read.count("briefs.local"), p.read.count("briefs.deposited")], [1, 1]);
  for (let i = 0; i < 4; i++) { p.advance(7_000); p.s.tick(); await settle(); }
  assert.deepEqual([p.read.count("briefs.local"), p.read.count("briefs.deposited")], [1, 5]);
  p.s.reread(); await settle();
  assert.equal(p.read.count("briefs.local"), 2);
  p.s.model(); p.s.toggleAllNew();
  await p.s.sendSelection();
  await settle();
  assert.equal(p.read.count("briefs.local"), 3);
});

test("a search leaves the list of before until its answer, only the newest answer counts, and « Effacer » gives the list back", async () => {
  const p = page();
  p.s.open(); await settle();
  const all = () => { const m = p.s.model(); return m.local.kind === "ready" ? m.local.rows.map((r) => r.name) : []; };
  assert.deepEqual(all(), ["one.md", "two.md", "mod.md"]);
  p.s.typeSearch("tw");
  assert.deepEqual(all(), ["one.md", "two.md", "mod.md"], "before the answer, the same list");
  p.waits.at(-1)!(); await settle();
  assert.deepEqual(all(), ["two.md"]);
  p.s.clearSearch();
  assert.deepEqual(all(), ["one.md", "two.md", "mod.md"]);
});

test("« Voir ce qui change » reads the differences of one modified brief and a second press closes it", async () => {
  const p = page();
  p.s.open(); await settle();
  await p.s.showChange("mod.md");
  assert.equal(p.s.change?.read.phase, "ready");
  assert.deepEqual(p.read.calls.filter((c) => c.action === "briefs.diff").map((c) => c.payload), [{ host: "a", brief: "mod.md" }]);
  await p.s.showChange("mod.md");
  assert.equal(p.s.change, null);
});

test("an unknown outcome stays with the first brief when the order of the ticked briefs changes before the read-back: that one is told, not the next", async () => {
  let mode: "ok" | "unreadable" | "known" = "ok";
  const local = () => {
    if (mode === "unreadable") return { host: "a", status: "unreachable" };
    const entries = [entry("b.md", "new"), entry("a.md", "new")];
    return { ...LOCAL, entries: mode === "known" ? entries.slice(1) : entries };
  };
  const p = page({ "briefs.push": () => refused("outcome_unknown") }, local);
  p.s.open(); await settle(); p.s.model(); p.s.toggleAllNew();
  await p.s.sendSelection(); // b.md: unknown
  assert.deepEqual(p.s.sent.map((r) => r.name), ["b.md", "a.md"]);
  p.s.setSort("name"); // the order shown is now a.md, b.md
  p.s.model();
  mode = "unreadable";
  await p.s.sendSelection(); // a.md goes first: b.md's attempt is read back, and cannot be
  assert.deepEqual(pushed(p), ["b.md"], "nothing new is sent while the doubt stands");
  assert.equal(p.s.sent.find((r) => r.name === "a.md")?.ok, false);
  mode = "known"; // the host did get b.md
  await p.s.sendSelection();
  const one = p.s.sent.find((r) => r.name === "b.md");
  assert.equal(one?.ok, true, "the brief that was in doubt is the one told as sent");
  assert.equal(p.s.sent.find((r) => r.name === "a.md")?.ok, false, "the other was not sent");
  assert.deepEqual(pushed(p), ["b.md"]);
});

test("« Envoyer » on a line sends that one brief only, ticked or not, and leaves the other ticks alone", async () => {
  const p = page();
  p.s.open(); await settle(); p.s.model();
  p.s.toggle("one.md"); p.s.toggle("two.md");
  await p.s.sendSelection("mod.md"); // not ticked: its own button still sends it
  assert.deepEqual(pushed(p), ["mod.md"]);
  assert.deepEqual(p.s.sent.map((r) => [r.name, r.ok]), [["mod.md", true]]);
  const m = p.s.model();
  assert.deepEqual(m.local.kind === "ready" && m.local.rows.filter((r) => r.checked).map((r) => r.name), ["one.md", "two.md"]);
});

test("« tout cocher » ticks the new entries only and clears them when all are ticked; a modified entry ticked by hand enters the selection and the count", async () => {
  const p = page();
  p.s.open(); await settle();
  const rows = () => { const m = p.s.model(); return m.local.kind === "ready" ? m.local : (undefined as never); };
  p.s.toggleAllNew();
  assert.deepEqual(rows().rows.filter((r) => r.checked).map((r) => r.name), ["one.md", "two.md"], "mod.md is not ticked by « tout cocher »");
  p.s.toggle("mod.md");
  assert.equal(rows().selected, 3);
  p.s.toggleAllNew(); // all new ones were ticked: they are cleared, the modified one stays as the human left it
  assert.deepEqual(rows().rows.filter((r) => r.checked).map((r) => r.name), ["mod.md"]);
  await p.s.sendSelection();
  assert.deepEqual(pushed(p), ["mod.md"]);
});
