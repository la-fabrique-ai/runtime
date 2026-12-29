// The engine's `notebook.search` (T-213.1): the whole notebook read page by page within hard bounds, kept so that the next keystroke does not read again, and a host without the page
// capability searched on what it gave. The search is the engine's: the host is asked `notebook.read` and nothing else.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";

const hello = (capabilities: string[]) => ({ protocol: 1, commit: "a".repeat(40), verbs: [], capabilities });
const entry = (i: number, title = `observation ${i}`) => ({ id: `qa-${i}-0`, ticket: "T-1", event: "1", at: `2026-12-20T10:${String(i % 60).padStart(2, "0")}:00.000Z`, kind: "idea", files: [], title, text: "", urgent: false, author: "qa" });
const page = (from: number, count: number, notReturned: number, mark = -1) =>
  ({ entries: Array.from({ length: count }, (_, i) => entry(from + i, from + i === mark ? "la fiche rare" : undefined)), truncated: notReturned > 0, notReturned });
const reads = (r: ReturnType<typeof runtime>) => r.calls().filter((c) => c.verb === "notebook.read");

test("the pages are read until nothing is missing, and a line of the last page is found", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["notebook.read", "notebook.read-page"]));
  r.put("notebook.read", [page(0, 100, 250), page(100, 100, 150), page(200, 100, 50), page(300, 50, 0, 340)]);
  const { data } = await r.action("notebook.search", { text: "fiche rare" });
  assert.deepEqual(data.hits.observations.map((h: any) => h.id), ["qa-340-0"]);
  assert.deepEqual(data.read, { observations: 350, missing: 0, canPage: true });
  assert.deepEqual(reads(r).map((c) => c.params), [{}, { offset: 100, limit: 100 }, { offset: 200, limit: 100 }, { offset: 300, limit: 100 }]);
});

test("the reading stops at 2000 observations, and the answer says what is missing", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["notebook.read", "notebook.read-page"]));
  r.put("notebook.read", Array.from({ length: 30 }, (_, i) => page(i * 100, 100, 5000)));
  const { data } = await r.action("notebook.search", { text: "observation" });
  assert.equal(data.read.observations, 2000);
  assert.ok(data.read.missing > 0);
  assert.equal(reads(r).length, 20);
});

test("the reading stops when a page gives nothing new, whatever the host says is missing", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["notebook.read", "notebook.read-page"]));
  r.put("notebook.read", [page(0, 100, 900), page(0, 100, 900)]);
  const { data } = await r.action("notebook.search", { text: "observation" });
  assert.equal(data.read.observations, 100);
  assert.equal(reads(r).length, 2);
});

test("what was read is kept: a second search reads nothing again", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["notebook.read", "notebook.read-page"]));
  r.put("notebook.read", [page(0, 100, 50), page(100, 50, 0)]);
  await r.action("notebook.search", { text: "obs" }); // a new engine, which reads
  const again = await r.actionKeeping("notebook.search", { text: "observation 12" });
  assert.equal(reads(r).length, 2);
  assert.equal(again.data.read.observations, 150);
});

test("a host that does not page is searched on its first page, and the answer says it", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["notebook.read"]));
  r.put("notebook.read", page(0, 100, 40, 3));
  const { data } = await r.action("notebook.search", { text: "fiche rare" });
  assert.deepEqual(data.read, { observations: 100, missing: 40, canPage: false });
  assert.deepEqual(data.hits.observations.map((h: any) => h.id), ["qa-3-0"]);
  assert.deepEqual(reads(r).map((c) => c.params), [{}]);
});

test("a text that is not a string is refused, and an empty one reads nothing", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["notebook.read", "notebook.read-page"]));
  r.put("notebook.read", page(0, 1, 0));
  const bad = await r.action("notebook.search", { text: 12 });
  assert.match(bad.error.message, /Recherche invalide/);
  const empty = await r.action("notebook.search", { text: "  " });
  assert.deepEqual(empty.data.counts, { subjects: 0, pending: 0, observations: 0, setAside: 0 });
  assert.equal(reads(r).length, 0);
});

test("an old host answers host_outdated, as the page does", async (t) => {
  const r = runtime(t);
  r.put("hello", hello([]));
  const out = await r.action("notebook.search", { text: "jeton" });
  assert.equal(out.error.code, "host_outdated");
});
