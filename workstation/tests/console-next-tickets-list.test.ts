// The page « Tickets » as a state machine (T-178.1): the list by filter, its counts, the order and the sorts, the brief filter, what a read does to what is shown, « Afficher … de plus »,
// the three empty lists. A view model over a stand-in engine: the state the page is in, not its words nor its layout.
import assert from "node:assert/strict";
import { test } from "node:test";
import { arrived, LOADING, missed } from "../console/screen-next/state/loadable.ts";
import { PAGE_SIZE, ticketsModel, NOTHING_SHOWN, START } from "../console/screen-next/tickets/list-model.ts";
import { TicketsStore } from "../console/screen-next/store/tickets-store.ts";
import { ShellStore } from "../console/screen-next/store/shell-store.ts";
import { engine, T0 } from "./console-next-fixture.ts";

const t = (key: string, stage: string, state: string | null, more: Record<string, unknown> = {}) => ({ key, title: `title ${key}`, status: "x", host: "a", ticketStage: stage, ...(state === null ? {} : { ticketState: state }), ...more });
const day = (n: number) => new Date(T0 - n * 86_400_000).toISOString();
const SET = [
  t("T-1", "development", "running", { updatedAt: day(1) }), t("T-2", "plan", "you", { stateReason: { code: "split-approval" }, updatedAt: day(2) }),
  t("T-3", "development", "waiting", { stateReason: { code: "ticket", id: "T-1" }, updatedAt: day(3) }), t("T-4", "development", "replacement", { updatedAt: day(4) }),
  t("T-5", "development", "you", { stateReason: { code: "paused" }, updatedAt: day(5) }), t("T-6", "done", null, { updatedAt: day(6), briefs: ["exports/a.md"] }),
  t("T-7", "cancelled", null, { updatedAt: day(7) }), t("T-8", "done", null, { updatedAt: day(8), briefs: ["exports/a.md", "other/b.md"] }), t("T-9", "request", null),
] as any[];
const model = (issues: any[], view = START, shown = NOTHING_SHOWN) => ticketsModel(arrived(issues), view, shown, T0);
const keys = (m: ReturnType<typeof model>) => m.rows.map((r) => r.key);

test("the filters hold what the host's state says: « En pause » with « À vous », « Replacement » with « En cours »; « Tous » holds the rest too, and each filter has its count", () => {
  const all = model(SET);
  assert.deepEqual(all.filters.map((f) => [f.id, f.count]), [["all", 9], ["you", 2], ["running", 2], ["waiting", 1], ["done", 2], ["cancelled", 1]]);
  assert.deepEqual(all.summary, { open: 6, done: 2, cancelled: 1 });
  const only = (filter: any) => keys(model(SET, { ...START, filter })).sort();
  assert.deepEqual(only("you"), ["T-2", "T-5"]);
  assert.deepEqual(only("running"), ["T-1", "T-4"]);
  assert.deepEqual(only("waiting"), ["T-3"]);
  assert.deepEqual(only("done"), ["T-6", "T-8"]);
  assert.deepEqual(only("cancelled"), ["T-7"]);
});

test("without a search: what waits for the human, then what runs, then what waits, then done and cancelled together, the newest first inside each; the sorts change it", () => {
  assert.deepEqual(keys(model(SET)), ["T-2", "T-5", "T-1", "T-4", "T-3", "T-9", "T-6", "T-7", "T-8"]);
  assert.deepEqual(keys(model(SET, { ...START, sort: "oldest" })), ["T-5", "T-2", "T-4", "T-1", "T-3", "T-9", "T-8", "T-7", "T-6"]);
  const prioritized = SET.map((i, n) => ({ ...i, priority: [0, 4, 2, 1, 3, 0, 0, 0, 0][n] }));
  assert.deepEqual(keys(model(prioritized, { ...START, sort: "priority" })).slice(0, 4), ["T-4", "T-3", "T-5", "T-2"]);
});

test("the brief filter keeps the tickets that come from a set, and the counts follow it; a set no ticket comes from any more is no filter", () => {
  const m = model(SET, { ...START, brief: "other" });
  assert.deepEqual(m.briefs, ["exports", "other"]);
  assert.deepEqual(keys(m), ["T-8"]);
  assert.deepEqual(m.filters.map((f) => f.count), [1, 0, 0, 0, 1, 0]);
  assert.equal(model(SET, { ...START, brief: "gone" }).rows.length, SET.length);
});

test("reading keeps the places: no rows, no number, the filters all there; a failed first read says so; a failed later read keeps the list, marked old", () => {
  const reading = ticketsModel(LOADING, START, NOTHING_SHOWN, T0);
  assert.equal(reading.phase, "reading");
  assert.deepEqual(reading.filters.map((f) => f.count), [null, null, null, null, null, null]);
  assert.equal(reading.summary, null);
  assert.equal(ticketsModel({ phase: "failed", error: "down" }, START, NOTHING_SHOWN, T0).phase, "failed");
  const stale = ticketsModel(missed(arrived(SET), "down"), START, NOTHING_SHOWN, T0);
  assert.equal(stale.phase, "ready");
  assert.equal(stale.stale, "down");
  assert.equal(stale.rows.length, SET.length);
});

test("« Afficher … de plus » shows the next rows under the others and moves none; a ticket arriving takes a place after the rows shown, not among them", () => {
  const many = Array.from({ length: 45 }, (_, i) => t(`T-${i + 1}`, "done", null, { updatedAt: day(i) }));
  const first = model(many);
  assert.equal(first.rows.length, PAGE_SIZE);
  assert.equal(first.more, PAGE_SIZE);
  const second = model(many, { ...START, limit: 2 * PAGE_SIZE }, first.order);
  assert.deepEqual(keys(second).slice(0, PAGE_SIZE), keys(first));
  assert.equal(second.more, 5);
  // a newer ticket arrives: it is behind the rows that were shown
  const arrivedNew = model([t("T-99", "done", null, { updatedAt: day(-1) }), ...many], START, first.order);
  assert.deepEqual(keys(arrivedNew).slice(0, PAGE_SIZE), keys(first));
  // a change of filter orders afresh
  assert.equal(keys(model([t("T-99", "done", null, { updatedAt: day(-1) }), ...many], { ...START, sort: "oldest" }, first.order))[0], "T-45");
});

test("the three empty lists: a project with no ticket, a filter with no result, a search with no result", () => {
  assert.equal(model([]).empty, "project");
  assert.equal(model(SET, { ...START, filter: "cancelled", brief: "other" }).empty, "filter");
  // a search with no result needs the engine's answer (tests/console-next-tickets-search.test.ts); until it comes the list stays as it is
  const none = { text: "x", total: 9, counts: { all: 0, you: 0, running: 0, waiting: 0, done: 0, cancelled: 0 }, hits: [] };
  assert.equal(ticketsModel(arrived(SET), { ...START, search: "x" }, NOTHING_SHOWN, T0, none).empty, "search");
  assert.equal(model(SET).empty, null);
});

const store = (replies: (n: number) => any[] | Error) => {
  let n = 0, now = T0;
  const e = engine({ "issues.list": () => replies(++n) });
  const shell = { host: "a" } as ShellStore;
  const s = new TicketsStore(shell, e.reader, () => now, () => {});
  return { s, e, advance: (ms: number) => { now += ms; } };
};

test("the page reads every status of the shown host, only while it is shown, and a read that fails keeps what was shown", async () => {
  const { s, e, advance } = store((n) => (n === 1 ? SET : new Error("down")));
  s.tick();
  assert.equal(e.count("issues.list"), 0, "not shown: no read");
  s.open();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(e.calls[0]!.payload, { host: "a", all: true });
  assert.equal(s.model(T0).rows.length, SET.length);
  advance(7_000); s.tick();
  await new Promise((r) => setImmediate(r));
  const after = s.model(T0);
  assert.equal(after.rows.length, SET.length);
  assert.equal(after.stale, "down");
});

test("a choice of filter, sort or brief puts the page back to its first rows, and « Retirer le filtre » shows the whole list", () => {
  const { s } = store(() => SET);
  s.showMore();
  assert.equal(s.view.limit, 2 * PAGE_SIZE);
  s.setFilter("done");
  assert.equal(s.view.limit, PAGE_SIZE);
  s.setBrief("exports"); s.clearFilter();
  assert.deepEqual([s.view.filter, s.view.brief], ["all", null]);
});
