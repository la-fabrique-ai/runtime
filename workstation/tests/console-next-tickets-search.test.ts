// The search of the page « Tickets », on the screen's side (T-178.2): a state machine over a stand-in engine. The request leaves after a short silence and not at each
// key; the list stays until the answer; only the newest request's answer counts; the filter and the search combine; clearing gives back the list as it was; a search
// with no result. The state of the page, not its words nor its layout.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SEARCH_AFTER_MS, TicketsStore } from "../console/screen-next/store/tickets-store.ts";
import type { ShellStore } from "../console/screen-next/store/shell-store.ts";
import type { Reader } from "../console/screen-next/store/shell-store.ts";
import { partsOf } from "../console/screen-next/tickets/marks.ts";
import { T0 } from "./console-next-fixture.ts";

const t = (key: string, state: string, title: string, more: Record<string, unknown> = {}) => ({ key, title, status: "x", host: "a", ticketStage: "development", ticketState: state, ...more });
const SET = [t("T-1", "running", "Export CSV"), t("T-2", "you", "Export PDF"), t("T-3", "waiting", "Autre chose"), t("T-4", "running", "Zèbre")] as any[];
const reply = (text: string, keys: string[], counts = { all: keys.length, you: 0, running: 0, waiting: 0, done: 0, cancelled: 0 }) => ({
  text, total: SET.length, counts, hits: keys.map((key) => ({ host: "a", key, title: [{ from: 0, to: 2 }], brief: [], number: [] })),
});

/** A store with a clock for the silence (the test moves it) and an engine whose answers the test gives, in the order it chooses. */
function setup() {
  const asked: { payload: any; answer(r: unknown): void; refuse(m: string): void }[] = [];
  let waiting: { at: number; fn: () => void; live: boolean }[] = [];
  let clock = 0;
  const read: Reader = (action, payload) => {
    if (action === "issues.list") return Promise.resolve({ data: SET });
    return new Promise((resolve) => { asked.push({ payload, answer: (data) => resolve({ data } as any), refuse: (message) => resolve({ error: { code: "failed", message } } as any) }); });
  };
  const s = new TicketsStore({ host: "a" } as ShellStore, read, () => T0, () => {}, true, () => {}, (ms, fn) => { const w = { at: clock + ms, fn, live: true }; waiting.push(w); return () => { w.live = false; }; });
  const pass = (ms: number) => { clock += ms; for (const w of waiting.filter((x) => x.live && x.at <= clock)) { w.live = false; w.fn(); } waiting = waiting.filter((w) => w.live); };
  const settle = () => new Promise((r) => setImmediate(r));
  return { s, asked, pass, settle };
}
const ready = async (x: ReturnType<typeof setup>) => { x.s.open(); await x.settle(); return x; };

test("the request leaves after the silence, not at each key, and carries the text, the filter and the brief", async () => {
  const x = await ready(setup());
  x.s.typeSearch("e"); x.pass(100); x.s.typeSearch("ex"); x.pass(100); x.s.typeSearch("exp");
  assert.equal(x.asked.length, 0, "keys in a burst ask nothing");
  x.pass(SEARCH_AFTER_MS);
  assert.equal(x.asked.length, 1);
  assert.deepEqual(x.asked[0]!.payload, { host: "a", text: "exp", filter: "all", brief: null });
});

test("while the answer is not there the list stays as it was; the sort says relevance as soon as a search is typed", async () => {
  const x = await ready(setup());
  const before = x.s.model(T0).rows.map((r) => r.key);
  x.s.typeSearch("export"); x.pass(SEARCH_AFTER_MS);
  const during = x.s.model(T0);
  assert.deepEqual(during.rows.map((r) => r.key), before);
  assert.equal(during.phrase, null);
  assert.equal(during.view.search, "export");
  x.asked[0]!.answer(reply("export", ["T-1", "T-2"], { all: 2, you: 1, running: 1, waiting: 0, done: 0, cancelled: 0 }));
  await x.settle();
  const after = x.s.model(T0);
  assert.deepEqual(after.rows.map((r) => r.key), ["T-1", "T-2"], "in the engine's order");
  assert.deepEqual(after.phrase, { found: 2, total: 4, text: "export" });
  assert.deepEqual(after.filters.map((f) => f.count), [2, 1, 1, 0, 0, 0], "the counts are the search's");
  assert.deepEqual(after.rows[0]!.found?.title, [{ from: 0, to: 2 }]);
});

test("an answer that comes after a more recent request is ignored: only the last one counts", async () => {
  const x = await ready(setup());
  x.s.typeSearch("exp"); x.pass(SEARCH_AFTER_MS);
  x.s.typeSearch("expo"); x.pass(SEARCH_AFTER_MS);
  assert.equal(x.asked.length, 2);
  x.asked[1]!.answer(reply("expo", ["T-1"]));
  await x.settle();
  x.asked[0]!.answer(reply("exp", ["T-2", "T-3"]));
  await x.settle();
  assert.deepEqual(x.s.model(T0).rows.map((r) => r.key), ["T-1"]);
  assert.equal(x.s.model(T0).phrase?.text, "expo");
});

test("an answer for an older text that comes during the silence after a keystroke is ignored", async () => {
  const x = await ready(setup());
  x.s.typeSearch("exp"); x.pass(SEARCH_AFTER_MS);
  x.s.typeSearch("expo"); // the new timer has not fired yet
  x.asked[0]!.answer(reply("exp", ["T-2", "T-3"]));
  await x.settle();
  assert.equal(x.s.model(T0).phrase, null, "nothing of the older text is shown");
  x.pass(SEARCH_AFTER_MS);
  x.asked[1]!.answer(reply("expo", ["T-1"]));
  await x.settle();
  assert.deepEqual(x.s.model(T0).rows.map((r) => r.key), ["T-1"]);
});

test("the filter and the search combine: a filter chosen during a search asks again, with the filter", async () => {
  const x = await ready(setup());
  x.s.typeSearch("export"); x.pass(SEARCH_AFTER_MS);
  x.asked[0]!.answer(reply("export", ["T-1", "T-2"], { all: 2, you: 1, running: 1, waiting: 0, done: 0, cancelled: 0 }));
  await x.settle();
  x.s.setFilter("you");
  assert.equal(x.asked.length, 2, "at once, no silence");
  assert.deepEqual(x.asked[1]!.payload, { host: "a", text: "export", filter: "you", brief: null });
  assert.deepEqual(x.s.model(T0).rows.map((r) => r.key), ["T-1", "T-2"], "the list stays until the answer");
  x.asked[1]!.answer(reply("export", ["T-2"], { all: 2, you: 1, running: 1, waiting: 0, done: 0, cancelled: 0 }));
  await x.settle();
  assert.deepEqual(x.s.model(T0).rows.map((r) => r.key), ["T-2"]);
});

test("clearing the search gives back the list as it was, in its order, and drops an answer still on its way", async () => {
  const x = await ready(setup());
  const plain = x.s.model(T0).rows.map((r) => r.key);
  x.s.typeSearch("zèbre"); x.pass(SEARCH_AFTER_MS);
  x.asked[0]!.answer(reply("zèbre", ["T-4"]));
  await x.settle();
  assert.deepEqual(x.s.model(T0).rows.map((r) => r.key), ["T-4"]);
  x.s.typeSearch("zèbre 2"); x.pass(SEARCH_AFTER_MS);
  x.s.clearSearch();
  x.asked[1]!.answer(reply("zèbre 2", ["T-3"]));
  await x.settle();
  const back = x.s.model(T0);
  assert.deepEqual(back.rows.map((r) => r.key), plain);
  assert.equal(back.phrase, null);
  assert.equal(back.view.search, "");
  // Emptying the field is the same gesture, and a text still waiting for its silence is never asked.
  x.s.typeSearch("abc"); x.s.typeSearch(""); x.pass(SEARCH_AFTER_MS);
  assert.equal(x.asked.length, 2);
});

test("a search with no result says so, and a filter that holds none of what was found is the filter's empty list", async () => {
  const x = await ready(setup());
  x.s.typeSearch("qqqq"); x.pass(SEARCH_AFTER_MS);
  x.asked[0]!.answer(reply("qqqq", []));
  await x.settle();
  const none = x.s.model(T0);
  assert.equal(none.empty, "search");
  assert.deepEqual(none.rows, []);
  assert.deepEqual(none.phrase, { found: 0, total: 4, text: "qqqq" });
  x.s.setFilter("done");
  x.asked[1]!.answer(reply("qqqq", [], { all: 3, you: 0, running: 3, waiting: 0, done: 0, cancelled: 0 }));
  await x.settle();
  assert.equal(x.s.model(T0).empty, "filter");
});

test("a search that fails leaves the list and says so; the text is bounded before it leaves", async () => {
  const x = await ready(setup());
  x.s.typeSearch("x".repeat(500)); x.pass(SEARCH_AFTER_MS);
  assert.ok(x.asked[0]!.payload.text.length <= 80);
  x.asked[0]!.refuse("down");
  await x.settle();
  assert.equal(x.s.searchError, "down");
  assert.equal(x.s.model(T0).rows.length, SET.length);
});

test("the passages are cut into parts of text; a passage in the cut part moves the cut to the start", () => {
  assert.deepEqual(partsOf("Export CSV", [{ from: 0, to: 6 }], null), [{ text: "Export", mark: true }, { text: " CSV", mark: false }]);
  const long = `${"mot ".repeat(30)}facture`;
  const parts = partsOf(long, [{ from: long.length - 7, to: long.length }], 40);
  assert.equal(parts[0]!.text, "…");
  assert.equal(parts.find((p) => p.mark)?.text, "facture");
  assert.ok(parts.map((p) => p.text).join("").length <= 40);
  const end = partsOf(long, [{ from: 0, to: 3 }], 40);
  assert.equal(end[end.length - 1]!.text, "…");
  assert.equal(end[0]!.text, "mot");
  // A passage is text whatever it holds, and a bad range is left out.
  assert.deepEqual(partsOf("<b>x</b>", [{ from: 0, to: 3 }, { from: 99, to: 120 }, { from: -3, to: -1 }], null).map((p) => p.text), ["<b>", "x</b>"]);
});
