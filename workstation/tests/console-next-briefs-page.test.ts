// The page « Briefs » as a state machine (T-196.3): the entries of the folder of this machine (new, modified, behind, current), the boxes ticked and what they default to, the
// tabs and their counts, a search in progress, a read that fails. A view model over a stand-in engine: the state the page is in, not its words nor its layout.
import assert from "node:assert/strict";
import { test } from "node:test";
import { briefsModel, NOTHING_ORDER, START, type Input } from "../console/screen-next/briefs/page-model.ts";
import { arrived, LOADING, missed } from "../console/screen-next/state/loadable.ts";

const summary = (category: string, extra: Record<string, unknown> = {}) => ({ category, tickets: category === "none" ? 0 : 1, awaiting: category === "awaits" ? 1 : 0, open: 1, finished: 0, unknown: 0, byStage: [], lastTicket: null, ...extra });
const dep = (name: string, category: string, modified?: number, extra: Record<string, unknown> = {}) => ({ key: `notes/${name}`, set: "notes", name, kind: "file", files: 1, title: `title ${name}`, version: 1, tickets: [], summary: summary(category), ...(modified === undefined ? {} : { modified }), ...extra });
const entry = (name: string, state: string, extra: Record<string, unknown> = {}) => ({ name, kind: "file", files: 1, title: `title ${name}`, state, seen: 1, host: 1, ...extra });
const LOCAL = {
  host: "a", status: "ok", folder: "briefs", set: "notes", current: 8,
  entries: [entry("n.md", "new"), entry("m.md", "modified", { retains: [{ key: "T-1", title: "t", status: "x" }] }), entry("p.md", "modified", { retains: [] }), entry("b.md", "behind", { why: "host-newer" }), entry("l.md", "new", { problem: "not-a-file" })],
} as any;
const DEPOSITED = { entries: [dep("old.md", "done", 100), dep("new.md", "awaits", 300), dep("mid.md", "running", 200), dep("free.md", "none", 50)], sets: ["notes"], failed: [] } as any;

const ALL = { ...START, tab: "all" } as const;
const input = (over: Partial<Input> = {}): Input => ({ local: arrived(LOCAL), deposited: arrived(DEPOSITED), view: START, answer: null, chosen: new Map(), sent: [], sending: false, order: NOTHING_ORDER, host: "a", ...over });
const names = (m: ReturnType<typeof briefsModel>) => (m.local.kind === "ready" ? m.local.rows.map((r) => r.name) : []);
const depKeys = (m: ReturnType<typeof briefsModel>) => (m.deposited.kind === "ready" ? m.deposited.rows.map((r) => r.name) : []);

test("a new brief is ticked at first; a modified one that tickets cite never is; a brief the host is ahead of, and one with a link inside, cannot be ticked", () => {
  const m = briefsModel(input());
  assert.ok(m.local.kind === "ready");
  const row = (n: string) => m.local.kind === "ready" ? m.local.rows.find((r) => r.name === n)! : (undefined as never);
  assert.deepEqual(["n.md", "m.md", "p.md", "b.md", "l.md"].map((n) => [row(n).selectable, row(n).checked]), [[true, true], [true, false], [true, false], [false, false], [false, false]]);
  assert.equal(m.local.kind === "ready" && m.local.selected, 1);
  // `current` entries are only counted; the human's choice wins over the default, in both ways.
  assert.equal(m.local.kind === "ready" && m.local.current, 8);
  const chosen = briefsModel(input({ chosen: new Map([["n.md", false], ["m.md", true], ["b.md", true]]) }));
  assert.deepEqual(chosen.local.kind === "ready" && chosen.local.rows.filter((r) => r.checked).map((r) => r.name), ["m.md"]);
});

test("the tabs: the list opens on « À traiter » (this machine's briefs to send and the host's to handle), the three others are briefs of the host, « Tous » is both; a tab with no brief stays, at zero", () => {
  const todo = briefsModel(input());
  assert.equal(todo.view.tab, "todo");
  assert.deepEqual(todo.tabs.map((t) => [t.id, t.count]), [["todo", 5], ["running", 1], ["done", 1], ["refs", 0], ["all", 7]]);
  assert.deepEqual([todo.shown, depKeys(todo)], [["local", "deposited"], ["new.md", "free.md"]]);
  assert.deepEqual(todo.summary, { toSend: 3, deposited: 4 });
  const running = briefsModel(input({ view: { ...START, tab: "running" } }));
  assert.deepEqual([running.shown, depKeys(running)], [["deposited"], ["mid.md"]]);
  const all = briefsModel(input({ view: ALL }));
  assert.deepEqual([all.shown, depKeys(all).length], [["local", "deposited"], 4]);
  const empty = briefsModel(input({ deposited: arrived({ entries: [], sets: ["notes"], failed: [] }) }));
  assert.deepEqual(empty.tabs.map((t) => t.count), [3, 0, 0, 0, 3]);
});

test("while a side is read its counts are null (the place holds), and a folder with no setting or an old host says so while the rest works", () => {
  const reading = briefsModel(input({ local: undefined, deposited: LOADING }));
  assert.deepEqual(reading.tabs.map((t) => t.count), [null, null, null, null, null]);
  assert.deepEqual([reading.local.kind, reading.deposited.kind], ["reading", "reading"]);
  for (const status of ["no-folder", "folder-missing", "host-outdated"]) {
    const m = briefsModel(input({ local: arrived({ host: "a", status, how: "x", why: "absent", folder: "f", set: "s" } as any) }));
    assert.equal(m.local.kind, status);
    assert.equal(m.deposited.kind, "ready");
    assert.equal(m.tabs.find((t) => t.id === "todo")!.count, 2);
  }
});

test("a read that fails keeps the list of before, marked old; with nothing before it, the failure is what there is", () => {
  const kept = briefsModel(input({ deposited: missed(arrived(DEPOSITED), "down"), local: missed(arrived(LOCAL), "down") }));
  assert.equal(kept.deposited.kind === "ready" && kept.deposited.stale, "down");
  assert.equal(kept.local.kind === "ready" && kept.local.stale, "down");
  assert.equal(depKeys(kept).length, 2);
  const first = briefsModel(input({ deposited: missed(undefined, "down") }));
  assert.deepEqual([first.deposited.kind, first.local.kind], ["failed", "ready"]);
});

test("the briefs of the host come newest first by the host's date, by the last ticket when it gives no date, or by name", () => {
  assert.deepEqual(depKeys(briefsModel(input({ view: ALL }))), ["new.md", "mid.md", "old.md", "free.md"]);
  const undated = { ...DEPOSITED, entries: [dep("a.md", "running", undefined, { summary: summary("running", { lastTicket: 3 }) }), dep("b.md", "running", undefined, { summary: summary("running", { lastTicket: 9 }) }), dep("c.md", "none")] };
  const m = briefsModel(input({ deposited: arrived(undated as any), view: ALL }));
  assert.deepEqual(depKeys(m), ["b.md", "a.md", "c.md"]);
  assert.equal(m.deposited.kind === "ready" && m.deposited.undated, true);
  assert.deepEqual(depKeys(briefsModel(input({ view: { ...ALL, sort: "name" } }))), ["free.md", "mid.md", "new.md", "old.md"]);
});

test("a search shows what was found in the engine's order, counts the tabs over it, and with no answer yet the list of before stays", () => {
  const answer = { text: "x", local: ["m.md"], deposited: ["notes/old.md", "notes/new.md"], counts: { all: 3, toSend: 1, awaits: 1, running: 0, done: 1, none: 0 } };
  const m = briefsModel(input({ view: { ...ALL, search: "x" }, answer }));
  assert.deepEqual([names(m), depKeys(m), m.searching], [["m.md"], ["old.md", "new.md"], true]);
  assert.deepEqual(m.tabs.map((t) => t.count), [2, 0, 1, 0, 3]);
  const waiting = briefsModel(input({ view: { ...ALL, search: "x" }, answer: null }));
  assert.deepEqual([names(waiting).length, depKeys(waiting).length, waiting.searching], [5, 4, false]);
});

test("a row that arrives while the view is the same goes after the others and moves none; a new view orders afresh", () => {
  const first = briefsModel(input({ view: ALL }));
  const more = { ...DEPOSITED, entries: [...DEPOSITED.entries, dep("latest.md", "awaits", 999)] };
  const next = briefsModel(input({ deposited: arrived(more as any), view: ALL, order: first.order }));
  assert.deepEqual(depKeys(next), ["new.md", "mid.md", "old.md", "free.md", "latest.md"]);
  assert.deepEqual(depKeys(briefsModel(input({ deposited: arrived(more as any), view: { ...START, tab: "todo" }, order: first.order }))), ["latest.md", "new.md", "free.md"]);
});

test("a title that looks like a word of the page decides no tab and no state: only the summary's category does", () => {
  const hostile = { ...DEPOSITED, entries: [dep("x.md", "none", 1, { title: "terminé · attend votre geste" })] };
  const m = briefsModel(input({ deposited: arrived(hostile as any), view: { ...START, tab: "done" } }));
  assert.deepEqual(depKeys(m), []);
  assert.deepEqual(depKeys(briefsModel(input({ deposited: arrived(hostile as any), view: START }))), ["x.md"]);
});
