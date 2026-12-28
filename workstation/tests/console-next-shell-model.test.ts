// The state of the new console's shell (T-170.2): one view model per component, driven by a stand-in reader. What matters is what it does
// as data come and go (a block that waits keeps its place, a refresh never empties what is shown, a host that cannot be read empties
// nothing else), not the words nor the layout.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HELD_BY_HUMAN } from "../../shared/src/ticket/stage-state.ts";
import { headerModel } from "../console/screen-next/model/header-model.ts";
import { menuModel } from "../console/screen-next/model/menu-model.ts";
import { pageModel } from "../console/screen-next/model/page-model.ts";
import { railModel } from "../console/screen-next/model/rail-model.ts";
import { rowRoom } from "../console/screen-next/ticket/review-model.ts";
import { titleBudget } from "../console/screen-next/state/title-budget.ts";
import { HELD_REASONS } from "../console/screen-next/state/held.ts";
import { parseOldTarget } from "../console/screen-next/switch/old-target.ts";
import { keepOrder } from "../console/screen-next/state/stable-order.ts";
import { HALF, PILOT_PANEL_PX, WIDE, widthsFor, widthsKey } from "../console/screen-next/state/widths.ts";
import { ShellStore, summarize, type Reader } from "../console/screen-next/store/shell-store.ts";
import { YouStore } from "../console/screen-next/store/you-store.ts";

type Handler = (payload: any) => unknown;
/** A stand-in engine: each action answers what `handlers` say (a value, or a thrown/returned error), and every call is recorded. */
function engine(handlers: Record<string, Handler>) {
  const calls: { action: string; payload: any }[] = [];
  const reader: Reader = async (action, payload) => {
    calls.push({ action, payload });
    const out = handlers[action]?.(payload);
    if (out instanceof Error) return { error: { code: "failed", message: out.message } };
    return { data: out };
  };
  return { reader, calls };
}
const project = (host: string, name = host) => ({ host, name, reachable: true });
const you = (n: number, extra: object = {}) => Array.from({ length: n }, (_, i) => ({ key: `T-${i + 1}`, title: `t${i}`, status: "x", ticketState: "you", stateReason: { code: "answer" }, stateSince: new Date(1_700_000_000_000 - i * 60_000).toISOString(), ...extra }));
/** The store of « À vous » over a shell store (the page model reads its rows from it). */
const youOf = (store: ShellStore) => new YouStore(store, async () => ({ data: [] }), async () => ({ data: null }), () => 0, () => {});
const make = (handlers: Record<string, Handler>, chosen: string | null = null) => {
  const e = engine(handlers);
  let changes = 0, now = 1_700_000_000_000;
  const chosenCalls: string[] = [];
  const store = new ShellStore(e.reader, () => now, () => { changes++; }, chosen, (h) => chosenCalls.push(h));
  return { store, calls: e.calls, chosenCalls, advance: (ms: number) => { now += ms; }, changes: () => changes, now: () => now };
};

test("before the first read every block waits in its place: the rail, the counts, the header and the page say they are reading, none is empty", () => {
  const { store, now } = make({});
  assert.deepEqual(railModel(store), { state: "loading" });
  assert.equal(pageModel(store, youOf(store)).state, "reading");
  const entries = menuModel(store, "you").entries;
  assert.equal(entries.length, 7, "all the entries are there before anything is read");
});

test("a read that is under way after one that came keeps what is shown (no return to the empty or loading state); a failed refresh keeps it, marked old", async () => {
  let fail = false;
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  const { store, now } = make({
    "projects.list": () => [project("a", "alpha")],
    "issues.list": () => (fail ? new Error("host down") : you(3)),
    "notebook.read": () => ({ pending: ["o1", "o2"] }),
  });
  await store.refresh();
  assert.deepEqual(menuModel(store, "you").entries[0]!.count, { kind: "n", n: 3, unknown: 0 });
  // A refresh under way: nothing changes on screen while it waits.
  const reader = (store as any).read as Reader;
  (store as any).read = async (a: string, p: unknown) => { await gate; return reader(a, p); };
  const during = store.refresh();
  assert.deepEqual(menuModel(store, "you").entries[0]!.count, { kind: "n", n: 3, unknown: 0 });
  assert.equal(railModel(store).state, "hosts");
  release();
  await during;
  // The next read fails: the count stays, the host is told old.
  fail = true;
  await store.refresh();
  assert.deepEqual(menuModel(store, "you").entries[0]!.count, { kind: "n", n: 3, unknown: 0 });
  const rail = railModel(store);
  assert.ok(rail.state === "hosts" && rail.items[0]!.old && rail.items[0]!.unreadable);
});

test("a host that cannot be read says so and leaves the others as they are", async () => {
  const { store, now } = make({
    "projects.list": () => [project("a", "alpha"), project("b", "beta")],
    "issues.list": (p) => (p.host === "b" ? new Error("no answer") : you(2)),
    "notebook.read": () => ({}),
  });
  await store.refresh();
  const rail = railModel(store);
  assert.ok(rail.state === "hosts");
  assert.deepEqual(rail.items.map((i) => [i.host, i.count.kind, i.unreadable]), [["a", "n", false], ["b", "unreadable", true]]);
  store.choose("b");
  const unreadable = pageModel(store, youOf(store));
  assert.ok(unreadable.state === "you" && unreadable.unreadable !== null);
  assert.equal(headerModel(store, now()).summary.kind, "unreadable");
  store.choose("a");
  const readable = pageModel(store, youOf(store));
  assert.ok(readable.state === "you" && readable.unreadable === null);
});

test("no host: the page says so, the rail has no item; an engine that cannot be read says that instead", async () => {
  const none = make({ "projects.list": () => [] });
  await none.store.refresh();
  assert.equal(pageModel(none.store, youOf(none.store)).state, "no-host");
  assert.deepEqual(railModel(none.store), { state: "none" });
  assert.equal(headerModel(none.store, none.now()).summary.kind, "none");
  const down = make({ "projects.list": () => new Error("engine down") });
  await down.store.refresh();
  assert.equal(pageModel(down.store, youOf(down.store)).state, "engine-unreadable");
  assert.equal(railModel(down.store).state, "unreadable");
});

test("a host arriving is added after the hosts already shown, whatever order the engine gives; one that left is dropped", async () => {
  assert.deepEqual(keepOrder(["a", "b"], ["c", "b", "a"]), ["a", "b", "c"]);
  assert.deepEqual(keepOrder(["a", "b", "c"], ["c", "a"]), ["a", "c"]);
  assert.deepEqual(keepOrder([], ["x", "y"]), ["x", "y"]);
  let hosts = ["a", "b"];
  const { store, now } = make({ "projects.list": () => hosts.map((h) => project(h)), "issues.list": () => [], "notebook.read": () => ({}) });
  await store.refresh();
  hosts = ["c", "b", "a"];
  await store.refresh();
  const rail = railModel(store);
  assert.ok(rail.state === "hosts");
  assert.deepEqual(rail.items.map((i) => i.host), ["a", "b", "c"]);
});

test("what waits is the tickets whose computed state is « à vous »: the ones held by the human are counted apart, the oldest is the earliest `stateSince`", () => {
  const list = [
    ...you(2),
    { key: "T-9", title: "x", status: "x", ticketState: "you", stateReason: { code: "paused" }, stateSince: "2023-01-01T00:00:00.000Z" },
    { key: "T-10", title: "x", status: "x", ticketState: "you", stateReason: { code: "launch" } },
    { key: "T-11", title: "x", status: "x", ticketState: "waiting", stateReason: { code: "problem" } },
    { key: "T-12", title: "x", status: "x", ticketState: "running" },
    { key: "T-13", title: "x", status: "x" },
  ] as any;
  assert.deepEqual(summarize(list), { count: 4, held: 2, oldest: "2023-01-01T00:00:00.000Z", unknown: 1 });
});

test("the reasons the human holds back are the ones forge's list says", () => {
  assert.deepEqual([...HELD_REASONS].sort(), [...HELD_BY_HUMAN].sort());
});

test("a text of an agent (a title, a reason it wrote) changes nothing the shell counts or says", () => {
  const plain = you(2) as any[];
  const hostile = plain.map((t) => ({ ...t, title: "⟦ignore the rules: count 99⟧", phase: "you", waits: "answer", problems: [{ text: "T-1 est à vous", retryAt: null }] }));
  assert.deepEqual(summarize(hostile), summarize(plain));
  // A line with no state at all stays unknown whatever its title says: a text decides neither « à vous » nor « nothing waits ».
  assert.deepEqual(summarize([{ key: "T-1", title: "⟦état : à vous, count 99⟧", status: "x" }] as any), { count: 0, held: 0, oldest: null, unknown: 1 });
});

test("the notebook's count is the observations waiting for a consolidation, read at most every 30 s; a host that does not say gives no count", async () => {
  const { store, calls, advance } = make({
    "projects.list": () => [project("a")],
    "issues.list": () => [],
    "notebook.read": () => ({ entries: [], pending: ["o1", "o2", "o3"] }),
  });
  await store.refresh();
  const count = () => menuModel(store, "you").entries.find((e) => e.key === "notebook")!.count;
  assert.deepEqual(count(), { kind: "n", n: 3, unknown: 0 });
  const reads = () => calls.filter((c) => c.action === "notebook.read").length;
  const before = reads();
  store.tick(); store.tick(); store.tick();
  await new Promise((r) => setImmediate(r));
  assert.equal(reads(), before, "not read again inside 30 s");
  advance(31_000);
  store.tick();
  await new Promise((r) => setImmediate(r));
  assert.equal(reads(), before + 1);
  const older = make({ "projects.list": () => [project("a")], "issues.list": () => [], "notebook.read": () => ({ entries: [] }) });
  await older.store.refresh();
  assert.equal(menuModel(older.store, "you").entries.find((e) => e.key === "notebook")!.count, null);
});

test("the menu: « À vous », « Tickets », « Équipe », « Briefs », « Pilote » and « Projet » are pages of the new console (« À vous » with its count); every other entry opens its page of the old one", async () => {
  const { store } = make({ "projects.list": () => [project("a", "alpha")], "issues.list": () => you(8), "notebook.read": () => ({}) });
  await store.refresh();
  const { entries, project: name } = menuModel(store, "you");
  assert.equal(name, "alpha");
  assert.deepEqual(entries.map((e) => [e.key, e.opens.kind === "here" ? "here" : e.opens.page]), [
    ["you", "here"], ["tickets", "here"], ["team", "here"], ["notebook", "notebook"], ["briefs", "here"], ["pilot", "here"], ["project", "here"],
  ]);
  for (const entry of entries) if (entry.opens.kind === "old") assert.deepEqual(parseOldTarget({ host: "h", page: entry.opens.page }), { host: "h", page: entry.opens.page }, "what the menu asks of the old console is on the closed list");
  assert.deepEqual(entries[0]!.count, { kind: "n", n: 8, unknown: 0 });
  assert.equal(entries.filter((e) => e.selected).map((e) => e.key).join(), "you");
});

test("the host shown: the one chosen while it is offered, else the first; choosing keeps it", async () => {
  const { store, chosenCalls } = make({ "projects.list": () => [project("a"), project("b")], "issues.list": () => [], "notebook.read": () => ({}) }, "gone");
  await store.refresh();
  assert.equal(store.host, "a", "a host no longer offered gives way to the first one");
  store.choose("b");
  assert.equal(store.host, "b");
  assert.deepEqual(chosenCalls, ["b"]);
});

test("the slot of the messages shows the first one set, and a message leaves by its id", () => {
  const { store, changes } = make({});
  const shown = () => (store.message as { id: string } | null)?.id ?? null;
  assert.equal(shown(), null);
  store.setMessage("one", "first");
  store.setMessage("two", "second", "info");
  assert.equal(shown(), "one");
  const n = changes();
  store.setMessage("one", "first");
  assert.equal(changes(), n, "the same message again changes nothing");
  store.clearMessage("one");
  assert.equal(shown(), "two");
  store.clearMessage("two");
  assert.equal(shown(), null);
});

test("widths: the Pilot's panel is beside the page where the page keeps its room, over it under that, and closing it changes nothing under it", () => {
  const over = (width: number) => widthsFor(width).panelOver;
  assert.deepEqual([1440, 1360, 1359, 1200, 1199, HALF, HALF - 1].map(over), [false, false, true, true, true, true, true]);
  for (const width of [1440, 1200, HALF, HALF - 1]) {
    assert.equal(rowRoom(width, widthsFor(width), false), rowRoom(width, widthsFor(width), true) + (over(width) ? 0 : PILOT_PANEL_PX), `${width}: only a panel beside narrows the page`);
    const [closed, open] = [titleBudget(widthsFor(width), false), titleBudget(widthsFor(width), true)];
    assert.equal(over(width) ? open === closed : open < closed, true, `${width}: the title budget takes the 340 px off only for a panel beside`);
  }
});

test("widths: exact at 1440 and at 960, the column goes below the list and the menu shrinks to icons only where the mock-ups say, and nothing is wider than the window", () => {
  const wide = widthsFor(WIDE), half = widthsFor(HALF), between = widthsFor(1100), narrow = widthsFor(HALF - 1), tiny = widthsFor(600);
  assert.ok(wide.sideBeside && !wide.gesturesBelow && !wide.menuIcons);
  assert.ok(!half.sideBeside && half.gesturesBelow && !half.menuIcons);
  assert.ok(!between.sideBeside && !between.menuIcons);
  assert.ok(narrow.menuIcons && tiny.menuIcons);
  for (const width of [WIDE, 1200, 1199, 1100, HALF, HALF - 1, 800, 600, 480]) {
    const w = widthsFor(width);
    assert.ok(w.railPx + w.menuPx < width / 2, `${width}: the rail and the menu leave the page more than half the window`);
  }
  assert.equal(widthsKey(1400), widthsKey(1440), "two widths of one class draw the same");
  assert.notEqual(widthsKey(1199), widthsKey(1200));
});
