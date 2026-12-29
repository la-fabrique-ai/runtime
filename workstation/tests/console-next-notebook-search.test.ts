// The search of the page « Carnet » (T-213.2): the numbers of the tabs follow the engine's answer and ignore the filters, the lines are the answer's (observations past the page's first
// page included), a search made on a part says so, « Charger la suite » is offered only without a search, the typed text is grouped and a late answer is dropped.
import assert from "node:assert/strict";
import { test } from "node:test";
import { notebookModel, START, type NotebookData, type NotebookModel, type View } from "../console/screen-next/notebook/page-model.ts";
import { NotebookStore, NOTEBOOK_SEARCH_AFTER_MS } from "../console/screen-next/store/notebook-store.ts";
import type { NotebookSearchReply } from "../console/engine/notebook-search.ts";

const NOW = Date.parse("2026-12-28T12:00:00.000Z");
const entry = (id: string, over: Record<string, unknown> = {}) => ({ id, ticket: "T-1", event: "1", at: "2026-12-20T10:00:00.000Z", kind: "idea", files: [], title: id, text: "t", urgent: false, author: "qa", ...over });
const subject = (id: string, over: Record<string, unknown> = {}) => ({ id, title: id, kind: "idea", files: [], text: "x", importance: "low", urgent: false, state: "open", observations: [] as string[], at: "2026-12-20T10:00:00.000Z", ...over });
const data = (over: Record<string, unknown> = {}): NotebookData => ({ host: "h", canPage: true, entries: [], truncated: false, ...over }) as NotebookData;
const reply = (over: Record<string, unknown> = {}): NotebookSearchReply => ({
  text: "x", hits: { subjects: [], pending: [], observations: [], setAside: [] }, counts: { subjects: 0, pending: 0, observations: 0, setAside: 0 },
  read: { observations: 0, missing: 0, canPage: true }, cut: { subjects: 0, setAside: 0 }, entries: [], ...over,
}) as NotebookSearchReply;
const hit = (id: string) => ({ id, title: [] });
const ready = (d: NotebookData, view: Partial<View>, answer: NotebookSearchReply | null) => {
  const m = notebookModel({ phase: "ready", data: d, stale: false, answer }, { ...START, ...view }, false, NOW);
  assert.equal(m.state, "ready");
  return m as Extract<NotebookModel, { state: "ready" }>;
};
const ids = (m: Extract<NotebookModel, { state: "ready" }>) => (m.content.rows as { id: string }[]).map((r) => r.id);

const PAGE = data({ entries: [entry("o1"), entry("o2", { kind: "vulnerability" })], pending: ["o1", "o2"], subjects: [subject("s1"), subject("s2", { kind: "vulnerability" })], notReturned: 5 });
const ANSWER = reply({
  text: "mot", hits: { subjects: [hit("s2"), hit("s1")], pending: [hit("o2")], observations: [hit("far"), hit("o2")], setAside: [] },
  counts: { subjects: 2, pending: 1, observations: 2, setAside: 0 }, entries: [entry("far", { title: "far one" }) as any, entry("o2", { kind: "vulnerability" }) as any],
});

test("with a text searched the numbers of the tabs are the answer's, and the filters never change them", () => {
  const plain = ready(PAGE, { search: "mot", tab: "subjects" }, ANSWER);
  assert.deepEqual(plain.tabs.map((t) => t.count), [2, 1, 2, 0]);
  const filtered = ready(PAGE, { search: "mot", tab: "subjects", kind: "vulnerability", importance: "low" }, ANSWER);
  assert.deepEqual(filtered.tabs.map((t) => t.count), [2, 1, 2, 0]);
  assert.deepEqual(ids(filtered), ["s2"]);
  // Without a text the numbers are the page's own.
  assert.deepEqual(ready(PAGE, {}, ANSWER).tabs.map((t) => t.count), [2, 2, 2, 0]);
});

test("the lines are the answer's, in its order, with observations the page did not receive", () => {
  assert.deepEqual(ids(ready(PAGE, { search: "mot", tab: "subjects" }, ANSWER)), ["s2", "s1"]);
  assert.deepEqual(ids(ready(PAGE, { search: "mot", tab: "observations" }, ANSWER)), ["far", "o2"]);
  assert.deepEqual(ids(ready(PAGE, { search: "mot", tab: "observations", kind: "idea" }, ANSWER)), ["far"]);
});

test("before the first answer the page keeps its own numbers and says it searches; the phrase then holds the answer's numbers", () => {
  const waiting = ready(PAGE, { search: "mot" }, null);
  assert.deepEqual(waiting.tabs.map((t) => t.count), [2, 2, 2, 0]);
  assert.equal(waiting.search?.answered, false);
  const done = ready(PAGE, { search: "mot", tab: "subjects" }, ANSWER);
  assert.deepEqual(done.search?.phrase, { found: 2, total: 2, text: "mot" });
});

test("a search made on a part of the notebook says so: a host that does not page, or a bound reached", () => {
  const part = ready(PAGE, { search: "mot", tab: "observations" }, reply({ ...ANSWER, read: { observations: 2, missing: 5, canPage: false } }));
  assert.deepEqual(part.search?.partial, { missing: 5, canPage: false, of: "observations" });
  assert.equal(ready(PAGE, { search: "mot", tab: "observations" }, ANSWER).search?.partial, null);
});

test("a host that cut its subjects or its set-aside lines: the search of that tab says it ran on what was received", () => {
  const cut = data({ ...PAGE, subjectsNotReturned: 3, setAsideNotReturned: 7 });
  assert.deepEqual(ready(cut, { search: "mot", tab: "subjects" }, ANSWER).search?.partial, { missing: 3, canPage: false, of: "subjects" });
  assert.deepEqual(ready(cut, { search: "mot", tab: "setAside" }, ANSWER).search?.partial, { missing: 7, canPage: false, of: "setAside" });
  assert.equal(ready(PAGE, { search: "mot", tab: "subjects" }, ANSWER).search?.partial, null);
});

test("« Charger la suite » is for the tab « Observations » with no search, when the host pages and some are missing", () => {
  assert.equal(ready(PAGE, { tab: "observations" }, null).more, true);
  assert.equal(ready(PAGE, { tab: "subjects" }, null).more, false);
  assert.equal(ready(PAGE, { tab: "observations", search: "mot" }, ANSWER).more, false);
  assert.equal(ready({ ...PAGE, canPage: false }, { tab: "observations" }, null).more, false);
  assert.equal(ready({ ...PAGE, notReturned: 0 }, { tab: "observations" }, null).more, false);
});

// ---- the store ------------------------------------------------------------------------------------------------------------------

function make(answers: Record<string, (payload: any) => unknown>) {
  const calls: { action: string; payload: any }[] = [];
  const waits: { fn: () => void; ms: number; cancelled: boolean }[] = [];
  const read = async (action: string, payload: unknown) => {
    calls.push({ action, payload });
    const out = answers[action]?.(payload);
    return out instanceof Promise ? out : out === undefined ? { error: { code: "x", message: `no ${action}` } } : out instanceof Error ? { error: { code: "refused", message: out.message } } : { data: out };
  };
  const later = (ms: number, fn: () => void) => { const w = { fn, ms, cancelled: false }; waits.push(w); return () => { w.cancelled = true; }; };
  const s = new NotebookStore({ host: "a" } as any, read as any, read as any, () => 0, () => {}, false, () => {}, later);
  const fire = () => { for (const w of waits.splice(0)) if (!w.cancelled) w.fn(); };
  return { s, calls, waits, fire, sent: (a: string) => calls.filter((c) => c.action === a) };
}
const settle = () => new Promise((r) => setImmediate(r));
const NOTEBOOK = { host: "a", canPage: true, entries: [entry("o1")], truncated: true, notReturned: 2, pending: ["o1"] };

test("the typed text is grouped into one request after a short silence, bounded to 80 characters, and an empty text asks nothing", async () => {
  const { s, waits, fire, sent } = make({ "notebook.read": () => NOTEBOOK, "notebook.search": () => reply() });
  s.open(); await settle();
  s.typeSearch("m"); s.typeSearch("mo"); s.typeSearch(`mot${"x".repeat(200)}`);
  assert.equal(waits.length, 3);
  assert.equal(waits[0]!.ms, NOTEBOOK_SEARCH_AFTER_MS);
  fire(); await settle();
  assert.equal(sent("notebook.search").length, 1);
  assert.equal(sent("notebook.search")[0]!.payload.text.length, 80);
  s.typeSearch(""); fire(); await settle();
  assert.equal(sent("notebook.search").length, 1);
  assert.equal(s.view.search, "");
});

test("an answer that comes after a newer request, or after the search was cleared, is dropped", async () => {
  const late: ((v: unknown) => void)[] = [];
  const { s, fire } = make({ "notebook.read": () => NOTEBOOK, "notebook.search": (p) => new Promise((r) => late.push(() => r({ data: reply({ text: p.text, counts: { subjects: 9, pending: 9, observations: 9, setAside: 9 } }) }))) });
  s.open(); await settle();
  s.typeSearch("ancien"); fire(); s.typeSearch("neuf"); fire();
  late[1]!(null); await settle(); late[0]!(null); await settle();
  assert.equal((s.model() as any).search.phrase.text, "neuf");
  s.typeSearch("autre"); fire(); s.clearSearch(); late[2]!(null); await settle();
  assert.equal((s.model() as any).search, null);
});

test("a failed search shows its message and keeps the page; the filters chosen during a search ask again", async () => {
  let fail = true;
  const { s, sent, fire } = make({ "notebook.read": () => NOTEBOOK, "notebook.search": () => (fail ? new Error("trop long") : reply()) });
  s.open(); await settle();
  s.typeSearch("mot"); fire(); await settle();
  assert.equal(s.searchError, "trop long");
  assert.equal(s.model().state, "ready");
  fail = false; s.setKind("idea"); await settle();
  assert.equal(sent("notebook.search").length, 2);
  assert.deepEqual([sent("notebook.search")[1]!.payload.kind, s.searchError], ["idea", null]);
});

test("« Charger la suite » asks the next page at the offset of what the page holds, adds it under, and counts what is missing down", async () => {
  const { s, sent } = make({ "notebook.read": (p) => (p.offset === undefined ? NOTEBOOK : { ...NOTEBOOK, entries: [entry("o2"), entry("o3")], notReturned: 0 }) });
  s.open(); await settle();
  await s.loadMore();
  assert.deepEqual([sent("notebook.read")[1]!.payload.offset, sent("notebook.read")[1]!.payload.limit], [1, 100]);
  const m = s.model() as Extract<NotebookModel, { state: "ready" }>;
  assert.deepEqual(m.observations, { shown: 3, of: 3, canPage: true });
  assert.equal(m.tabs.find((t) => t.id === "observations")!.count, 3);
  await s.loadMore();
  assert.equal(sent("notebook.read").length, 2);
});

test("a host that does not page is never asked for a next page, and a refused page leaves the page as it was with a line", async () => {
  const none = make({ "notebook.read": () => ({ ...NOTEBOOK, canPage: false }) });
  none.s.open(); await settle(); await none.s.loadMore();
  assert.equal(none.sent("notebook.read").length, 1);
  const refused = make({ "notebook.read": (p) => (p.offset === undefined ? NOTEBOOK : new Error("non")) });
  refused.s.open(); await settle(); await refused.s.loadMore();
  assert.match(refused.s.searchError ?? "", /non/);
  assert.equal((refused.s.model() as any).observations.shown, 1);
});

test("the engine's answer carries the observations its lines name, the best first and at most ROWS_MAX", async () => {
  const { searchNotebook, ROWS_MAX } = await import("../console/engine/notebook-search.ts");
  const many = Array.from({ length: ROWS_MAX + 20 }, (_, i) => entry(`o${i}`, { title: "carnet" }));
  const r = searchNotebook(data({ entries: many }) as any, { text: "carnet" });
  assert.equal(r.counts.observations, ROWS_MAX + 20);
  assert.equal(r.entries.length, ROWS_MAX);
});

test("the result never says more found than the tab holds: the page holds the first page, the search read the whole notebook", () => {
  const wide = reply({ ...ANSWER, counts: { subjects: 2, pending: 1, observations: 150, setAside: 0 }, read: { observations: 150, missing: 0, canPage: true } });
  const m = ready(PAGE, { search: "mot", tab: "observations" }, wide);
  assert.deepEqual([m.search?.phrase?.found, m.search?.phrase?.total], [150, 150]);
});
