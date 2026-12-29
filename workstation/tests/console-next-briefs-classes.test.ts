// Where a brief of the host stands in the tabs of the page « Briefs » (T-215.2): to handle, in progress, done or a reference, and the edges of a reference: the briefs that cite it
// withdrawn, itself, another set, a brief that carries tickets, a request under way, a host that does not compute. A view model over a stand-in engine: only the tab, the number and the gesture.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bucketOf, briefsModel, NOTHING_ORDER, START, type Input } from "../console/screen-next/briefs/page-model.ts";
import { arrived } from "../console/screen-next/state/loadable.ts";

const summary = (category: string, extra: Record<string, unknown> = {}) => ({ category, tickets: category === "none" ? 0 : 1, awaiting: category === "awaits" ? 1 : 0, awaitingKey: category === "awaits" ? "T-9" : null, open: 1, finished: 0, unknown: 0, byStage: [], lastTicket: null, ...extra });
const dep = (name: string, category = "none", extra: Record<string, unknown> = {}, set = "notes") => ({ key: `${set}/${name}`, set, name, kind: "file", files: 1, title: `title ${name}`, version: 1, tickets: [], summary: summary(category), ...extra });
const cites = (...keys: string[]) => ({ citedBy: { count: keys.length, by: keys } });
const DEPOSITED = (entries: unknown[], citations = "computed") => arrived({ entries, sets: ["notes"], failed: [], citations } as any);
const input = (entries: unknown[], over: Partial<Input> = {}, citations = "computed"): Input => ({ local: arrived({ host: "a", status: "no-folder", how: "x" } as any), deposited: DEPOSITED(entries, citations), view: { ...START, tab: "all" }, answer: null, chosen: new Map(), sent: [], sending: false, order: NOTHING_ORDER, host: "a", ...over });
const rows = (entries: unknown[], citations = "computed") => { const m = briefsModel(input(entries, {}, citations)); return m.deposited.kind === "ready" ? m.deposited.rows : []; };
const bucket = (entries: unknown[], name: string, citations = "computed") => rows(entries, citations).find((r) => r.name === name)!.bucket;

test("a ticket decides the tab first; with none, a request under way means in progress, a brief cited means a reference, and anything else is to handle", () => {
  assert.equal(bucketOf({ summary: summary("awaits") as any, request: undefined }, true), "todo");
  assert.equal(bucketOf({ summary: summary("running") as any, request: undefined }, true), "running");
  assert.equal(bucketOf({ summary: summary("done") as any, request: undefined }, true), "done");
  assert.equal(bucketOf({ summary: summary("none") as any, request: { state: "queued", rank: 2 } }, true), "running");
  assert.equal(bucketOf({ summary: summary("none") as any, request: undefined }, true), "refs");
  assert.equal(bucketOf({ summary: summary("none") as any, request: undefined }, false), "todo");
});

test("a brief with no ticket that another brief of the set cites is a reference, with its number and the briefs that cite it", () => {
  const entries = [dep("ref.md", "none", cites("notes/a.md", "notes/b.md")), dep("a.md"), dep("b.md")];
  const r = rows(entries).find((x) => x.name === "ref.md")!;
  assert.deepEqual([r.bucket, r.citedBy, r.gesture], ["refs", { count: 2, by: ["notes/a.md", "notes/b.md"] }, null]);
  assert.deepEqual(rows(entries).filter((x) => x.bucket === "todo").map((x) => [x.name, x.gesture]), [["a.md", { kind: "create" }], ["b.md", { kind: "create" }]]);
});

test("a brief cited only by a brief withdrawn, by itself or by a brief of another set is not a reference", () => {
  assert.equal(bucket([dep("r.md", "none", cites("notes/gone.md"))], "r.md"), "todo");
  assert.equal(bucket([dep("r.md", "none", cites("notes/r.md"))], "r.md"), "todo");
  assert.equal(bucket([dep("r.md", "none", cites("other/a.md")), dep("a.md", "none", {}, "other")], "r.md"), "todo");
  // One citer still there is enough, and the number counts only those.
  const r = rows([dep("r.md", "none", cites("notes/gone.md", "notes/a.md", "notes/r.md")), dep("a.md")]).find((x) => x.name === "r.md")!;
  assert.deepEqual([r.bucket, r.citedBy], ["refs", { count: 1, by: ["notes/a.md"] }]);
});

test("a cited brief that carries a ticket follows its ticket, never « Références »", () => {
  const entries = [dep("w.md", "awaits", cites("notes/a.md")), dep("r.md", "running", cites("notes/a.md")), dep("d.md", "done", cites("notes/a.md")), dep("a.md")];
  assert.deepEqual(["w.md", "r.md", "d.md"].map((n) => bucket(entries, n)), ["todo", "running", "done"]);
  assert.equal(rows(entries).find((x) => x.name === "w.md")!.citedBy, null);
});

test("a request queued or running keeps a brief without ticket « en cours », even when it is cited; a request that ended does not", () => {
  const entries = [dep("q.md", "none", { request: { state: "queued", rank: 2 }, ...cites("notes/a.md") }), dep("p.md", "none", { request: { state: "running" } }), dep("e.md"), dep("a.md")];
  assert.deepEqual(["q.md", "p.md", "e.md"].map((n) => bucket(entries, n)), ["running", "running", "todo"]);
  assert.deepEqual(rows(entries).find((x) => x.name === "q.md")!.request, { state: "queued", rank: 2 });
});

test("a brief a ticket of which waits is to handle with the gesture « ouvrir » on that ticket; a brief with tickets that run has none", () => {
  const entries = [dep("w.md", "awaits"), dep("r.md", "running")];
  assert.deepEqual(rows(entries).sort((a, b) => a.name < b.name ? 1 : -1).map((r) => [r.name, r.bucket, r.gesture]), [["w.md", "todo", { kind: "open", ticket: "T-9" }], ["r.md", "running", null]]);
});

test("a host that does not compute the references, or does not have the capacity, makes no reference: the briefs stay classed by their tickets or to handle, and the block says why", () => {
  // The host would send no `citedBy` in these cases; an old engine's reading has no `citations` at all.
  for (const citations of ["not-computed", "unsupported"]) {
    const m = briefsModel(input([dep("a.md"), dep("w.md", "awaits")], {}, citations));
    assert.deepEqual([m.deposited.kind === "ready" && m.deposited.citations, m.tabs.find((t) => t.id === "refs")!.count, m.tabs.find((t) => t.id === "todo")!.count], [citations, 0, 2]);
  }
  const old = briefsModel(input([dep("a.md")], { deposited: arrived({ entries: [dep("a.md")], sets: ["notes"], failed: [] } as any) }));
  assert.equal(old.deposited.kind === "ready" && old.deposited.citations, "unsupported");
});

test("the counts of the tabs follow the search, and the references are counted on their own", () => {
  const entries = [dep("ref.md", "none", cites("notes/a.md")), dep("a.md"), dep("run.md", "running")];
  assert.deepEqual(briefsModel(input(entries)).tabs.map((t) => [t.id, t.count]), [["todo", 1], ["running", 1], ["done", 0], ["refs", 1], ["all", 3]]);
  const found = briefsModel(input(entries, { view: { ...START, tab: "refs", search: "ref" }, answer: { text: "ref", local: [], deposited: ["notes/ref.md"], counts: { all: 1, toSend: 0, awaits: 0, running: 0, done: 0, none: 1 } } }));
  assert.deepEqual(found.tabs.map((t) => [t.id, t.count]), [["todo", 0], ["running", 0], ["done", 0], ["refs", 1], ["all", 1]]);
});

test("the default order is the date of deposit, the most recent first; « dernière modification » reads the same date, and the name sorts by name", () => {
  const entries = [dep("b.md", "none", { modified: 100 }), dep("a.md", "none", { modified: 300 }), dep("c.md", "none", { modified: 200 })];
  const order = (sort: "recent" | "name" | "modified") => { const m = briefsModel(input(entries, { view: { ...START, tab: "todo", sort } })); return m.deposited.kind === "ready" ? m.deposited.rows.map((r) => r.name) : []; };
  assert.deepEqual(order(START.sort), ["a.md", "c.md", "b.md"]);
  assert.deepEqual(order("modified"), ["a.md", "c.md", "b.md"]);
  assert.deepEqual(order("name"), ["a.md", "b.md", "c.md"]);
  assert.equal(START.tab, "todo");
});
