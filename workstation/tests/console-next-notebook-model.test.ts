// The page « Carnet » as data (T-212.2): the order of the subjects and the two other sorts, the numbers of the tabs, the band for each state of the consolidation, the button,
// the date of the last consolidation, a hostile text that opens nothing, a ticket out of its form that is no link, a host without the paging capability and one without the notebook.
import assert from "node:assert/strict";
import { test } from "node:test";
import { notebookModel, START, type NotebookData, type NotebookModel, type View } from "../console/screen-next/notebook/page-model.ts";
import { notebookOf } from "../console/engine/from-runtime.ts";

const NOW = Date.parse("2026-12-28T12:00:00.000Z");
const entry = (id: string, over: Record<string, unknown> = {}) => ({ id, ticket: "T-1", event: "1", at: "2026-12-20T10:00:00.000Z", kind: "idea", files: [], title: id, text: "t", urgent: false, author: "qa", ...over });
const subject = (id: string, over: Record<string, unknown> = {}) => ({ id, title: id, kind: "idea", files: [], text: "x", importance: "low", urgent: false, state: "open", observations: [] as string[], at: "2026-12-20T10:00:00.000Z", ...over });
const data = (over: Record<string, unknown> = {}): NotebookData => ({ host: "h", canPage: true, entries: [], truncated: false, ...over }) as NotebookData;
const ready = (d: NotebookData, view: Partial<View> = {}, asking = false) => {
  const m = notebookModel({ phase: "ready", data: d, stale: false }, { ...START, ...view }, asking, NOW);
  assert.equal(m.state, "ready");
  return m as Extract<NotebookModel, { state: "ready" }>;
};
const ids = (m: Extract<NotebookModel, { state: "ready" }>) => (m.content.rows as { id: string }[]).map((r) => r.id);

test("the subjects: urgent first, then the importance, then how many times seen, then the most recent; two other sorts", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => `o${i}`);
  const d = data({ subjects: [
    subject("low-new", { importance: "low", at: "2026-12-27T10:00:00.000Z" }),
    subject("high-seen1", { importance: "high", observations: many(1) }),
    subject("high-seen3", { importance: "high", observations: many(3) }),
    subject("med-urgent", { importance: "medium", urgent: true }),
    subject("high-seen3-old", { importance: "high", observations: many(3), at: "2026-12-01T10:00:00.000Z" }),
    subject("low-seen9", { importance: "low", observations: many(9), at: "2026-12-02T10:00:00.000Z" }),
  ] });
  assert.deepEqual(ids(ready(d)), ["med-urgent", "high-seen3", "high-seen3-old", "high-seen1", "low-seen9", "low-new"]);
  assert.deepEqual(ids(ready(d, { sort: "seen" })).slice(0, 3), ["low-seen9", "high-seen3", "high-seen3-old"]);
  assert.equal(ids(ready(d, { sort: "recent" }))[0], "low-new");
});

test("the filters of kind and importance act on the subjects the page received, and the tabs' numbers do not move", () => {
  const d = data({ subjects: [subject("a", { kind: "vulnerability", importance: "high" }), subject("b", { kind: "idea", importance: "high" }), subject("c", { kind: "weird-kind", importance: "low" })] });
  assert.deepEqual(ids(ready(d, { kind: "vulnerability" })), ["a"]);
  assert.deepEqual(ids(ready(d, { importance: "low" })), ["c"]);
  assert.deepEqual(ids(ready(d, { kind: "weird-kind", importance: "high" })), []);
  const m = ready(d, { kind: "idea" });
  assert.equal(m.tabs[0]!.count, 3);
  assert.ok(m.filters.kinds.includes("weird-kind"), "a kind that is not known is offered as it is");
});

test("the numbers of the four tabs: open subjects, observations waiting, observations received, observations set aside", () => {
  const d = data({
    entries: [entry("o1"), entry("o2"), entry("o3")], pending: ["o1", "o2"],
    subjects: [subject("s1"), subject("s2", { state: "dismissed" })], setAside: [{ observation: "o9", reason: "fixed", ref: null, at: "2026-12-19T10:00:00.000Z" }],
  });
  const m = ready(d);
  assert.deepEqual(m.tabs, [{ id: "subjects", count: 1 }, { id: "pending", count: 2 }, { id: "observations", count: 3 }, { id: "setAside", count: 1 }]);
  assert.deepEqual(ready(d, { tab: "pending" }).content.rows.map((r: any) => r.id), ["o1", "o2"]);
  assert.equal(m.header.subjects, 1);
  assert.equal(m.header.pending, 2);
});

test("the observations waiting past the hundredth are rows of the tab, and the host that cut them leaves a count of the unread", () => {
  const entries = Array.from({ length: 105 }, (_, i) => entry(`o${i}`));
  const m = ready(data({ entries, pending: entries.map((e) => e.id), notReturned: 60, truncated: true }), { tab: "pending" });
  assert.equal(m.content.rows.length, 105);
  assert.equal(m.unread, 0);
  assert.deepEqual(m.observations, { shown: 105, of: 165, canPage: true });
  const older = ready(data({ entries: entries.slice(0, 100), pending: entries.map((e) => e.id), canPage: false }), { tab: "pending" });
  assert.equal(older.unread, 5);
  assert.equal(older.observations.canPage, false);
});

test("the date of the last consolidation is the latest date of the subjects and of what was set aside received", () => {
  const d = data({ subjects: [subject("a", { at: "2026-12-20T10:00:00.000Z" }), subject("b", { at: "2026-12-26T10:00:00.000Z", state: "retained" })], setAside: [{ observation: "o", reason: "vague", ref: null, at: "2026-12-27T10:00:00.000Z" }] });
  assert.equal(ready(d).header.lastConsolidation, "2026-12-27T10:00:00.000Z");
  assert.equal(ready(data()).header.lastConsolidation, null);
});

test("the band for each state of the consolidation, in the order running, blocked, requested, stopped, nothing", () => {
  const withC = (c: Record<string, unknown>, pending = ["o1"]) => ready(data({ entries: [entry("o1")], pending, consolidation: { requested: false, running: false, failures: 0, stopped: false, ...c } }));
  assert.equal(withC({ running: true, requested: true, blocked: "no-repository" }).banner.state, "running");
  for (const reason of ["instruction-too-large", "notebook-too-large", "no-repository"]) assert.deepEqual(withC({ blocked: reason, requested: true }).banner, { state: "blocked", reason, retry: true });
  assert.equal(withC({ blocked: "no-repository" }, []).banner.state, "none", "blocked is said only while an observation waits");
  assert.equal(withC({ blocked: "something-new" }).banner.state, "none", "a code this screen does not know says nothing");
  assert.equal(withC({ requested: true }).banner.state, "requested");
  assert.deepEqual(withC({ stopped: true, failures: 3 }).banner, { state: "stopped", failures: 3, retry: true });
  assert.equal(withC({}).banner.state, "none");
});

test("the button « Consolider maintenant »: active, inactive with nothing waiting, inactive while one runs, inactive while the request is on its way; a request already made does not block it", () => {
  const c = (over: Record<string, unknown>) => ({ requested: false, running: false, failures: 0, stopped: false, ...over });
  const at = (pending: string[], cons: Record<string, unknown>, asking = false) => ready(data({ entries: [entry("o1")], pending, consolidation: c(cons) }), {}, asking).button;
  assert.deepEqual(at(["o1"], {}), { enabled: true, why: "ready" });
  assert.deepEqual(at([], {}), { enabled: false, why: "nothing-waits" });
  assert.deepEqual(at(["o1"], { running: true }), { enabled: false, why: "running" });
  assert.deepEqual(at(["o1"], {}, true), { enabled: false, why: "asking" });
  assert.equal(at(["o1"], { requested: true }).enabled, true);
  assert.equal(ready(data({ entries: [entry("o1")], pending: ["o1"], consolidation: c({ stopped: true, failures: 3 }) })).banner.state, "stopped");
});

test("a subject opens under its line with three observations, then all; only a ticket of the expected form is a link", () => {
  const obs = ["a", "b", "c", "d", "e"].map((id, i) => entry(id, { ticket: i === 0 ? "../../etc" : i === 1 ? "T-12" : "ABC-7", title: `title ${id}` }));
  const d = data({ entries: obs, subjects: [subject("s", { observations: ["a", "b", "c", "d", "e", "gone"] })] });
  const closed = ready(d).content.rows[0] as any;
  assert.equal(closed.detail, null);
  const open = ready(d, { opened: "s" }).content.rows[0] as any;
  assert.deepEqual(open.detail.observations.map((o: any) => o.id), ["a", "b", "c"]);
  assert.equal(open.detail.hidden, 2);
  assert.equal(open.detail.unread, 1);
  assert.deepEqual(open.detail.observations.map((o: any) => o.ticket.openKey), [null, "T-12", "ABC-7"]);
  assert.equal(open.detail.tickets.find((t: any) => t.text === "../../etc").openKey, null);
  const all = ready(d, { opened: "s", shownAll: new Set(["s"]) }).content.rows[0] as any;
  assert.equal(all.detail.observations.length, 5);
  assert.equal(all.detail.hidden, 0);
});

test("what a set-aside observation is covered by opens only when it is a ticket of the expected form", () => {
  const d = data({ entries: [entry("o1", { title: "known" })], setAside: [
    { observation: "o1", reason: "covered", ref: "T-9", at: "2026-12-19T10:00:00.000Z" },
    { observation: "o2", reason: "covered", ref: "my brief; rm -rf", at: "2026-12-19T10:00:00.000Z" },
    { observation: "o3", reason: "fixed", ref: "T-3", at: "2026-12-19T10:00:00.000Z" },
  ] });
  const rows = ready(d, { tab: "setAside" }).content.rows as any[];
  assert.equal(rows[0].ref.openKey, "T-9");
  assert.equal(rows[0].title, "known");
  assert.equal(rows[1].ref.openKey, null);
  assert.equal(rows[2].ref, null);
});

test("a hostile title, file or reason comes out of the engine cleaned and reaches the rows as the text it is", () => {
  const raw = {
    entries: [{ ...entry("o1"), title: "Boom\u202E\u001b[2J\u200B hidden", files: ["a\u001b.ts"], ticket: "T-1\u202E" }], truncated: false, pending: ["o1"],
    subjects: [{ ...subject("s"), title: "Sub\u0007ject\u200B", observations: ["o1"] }],
    setAside: [{ observation: "o1", reason: "covered", ref: "T-4\u202E", at: "2026-12-19T10:00:00.000Z" }],
  };
  const m = ready({ host: "h", canPage: true, ...notebookOf(raw as any) }, { tab: "observations" });
  const row = m.content.rows[0] as any;
  assert.equal(row.title, "Boom[2J hidden");
  assert.deepEqual(row.files, ["a.ts"]);
  assert.equal(row.ticket.openKey, "T-1");
  const subjects = ready({ host: "h", canPage: true, ...notebookOf(raw as any) }).content.rows[0] as any;
  assert.equal(subjects.title, "Subject");
  const aside = ready({ host: "h", canPage: true, ...notebookOf(raw as any) }, { tab: "setAside" }).content.rows[0] as any;
  assert.equal(aside.ref.openKey, "T-4");
});

test("a host without the paging capability shows what it has and says it gives no next page; a host without the notebook says so; a failed read keeps the page old", () => {
  const m = ready(data({ canPage: false, entries: [entry("o1")] }));
  assert.equal(m.observations.canPage, false);
  assert.equal(notebookModel({ phase: "outdated" }, START, false, NOW).state, "outdated");
  assert.equal(notebookModel({ phase: "loading" }, START, false, NOW).state, "reading");
  assert.equal(notebookModel({ phase: "failed", error: "x" }, START, false, NOW).state, "unreadable");
  const old = notebookModel({ phase: "ready", data: data(), stale: true, error: "down" }, START, false, NOW);
  assert.equal((old as any).stale, "down");
  // The four tabs keep their place while the page reads.
  assert.deepEqual(notebookModel({ phase: "loading" }, START, false, NOW).tabs, ["subjects", "pending", "observations", "setAside"]);
});

test("a host from before the second floor: every observation it gave waits, and there is nothing to consolidate against", () => {
  const m = ready(data({ entries: [entry("o1"), entry("o2")] }));
  assert.equal(m.header.pending, 2);
  assert.equal(m.banner.state, "none");
});
