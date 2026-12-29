// T-215.2, the engine reads which briefs of a set others cite (`briefs.citations`) and the requests under way, once for the list, from a host stand-in's answers: only when the host announces the
// capacity, only names of entries the host listed, « non calculé » kept as it is, nothing written.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";

const VERBS = ["briefs.citations", "briefs.requests", "briefs.versions", "briefs.remove"];
const FILES = ["ref.md", "a.md", "b.md", "docs/main.md"].map((path) => ({ path, bytes: 9, text: true, modified: 1_700_000_000_000 }));
const host = (t: Parameters<typeof runtime>[0], citations: unknown, capabilities = ["briefs.protocol", "briefs.citations", "briefs.requests"], requests: unknown = { requests: [] }) => {
  const r = runtime(t);
  r.put("hello", { protocol: 1, commit: "a".repeat(40), verbs: VERBS, capabilities });
  r.put("briefs.list", { sets: [{ set: "notes", files: 4, bytes: 36, modified: "2026-01-01T00:00:00Z", pilot: 0 }] });
  r.put("tickets.list", { tickets: [], problems: [] });
  r.put("briefs.versions", { entries: {} });
  r.put("brief.read", [{ set: "notes", files: FILES }, { path: "notes/x", bytes: 9, text: "# T" }]);
  r.put("briefs.citations", citations);
  r.put("briefs.requests", requests);
  return r;
};
const read = async (r: ReturnType<typeof host>) => (await r.action("briefs.deposited", {})).data;
const by = (d: any, name: string) => d.entries.find((e: any) => e.name === name);

test("the names the host gives are kept for the entries it listed; a name that is not an entry, or the entry itself, is dropped; a folder carries its bar", async (t) => {
  const d = await read(host(t, { set: "notes", computed: true, skipped: 0, cited: [
    { entry: "ref.md", by: ["a.md", "docs/", "gone.md", "ref.md", "../x"], count: 5 },
    { entry: "docs/", by: ["a.md"], count: 1 },
    { entry: "unknown.md", by: ["a.md"], count: 1 },
  ] }));
  assert.equal(d.citations, "computed");
  assert.deepEqual(by(d, "ref.md").citedBy, { count: 2, by: ["notes/a.md", "notes/docs"] });
  assert.deepEqual(by(d, "docs").citedBy, { count: 1, by: ["notes/a.md"] });
  assert.equal(by(d, "a.md").citedBy, undefined);
});

test("« non calculé » is said as it is and no brief gets a citer; a host without the capacity is never asked", async (t) => {
  const d = await read(host(t, { set: "notes", computed: false, reason: "bytes" }));
  assert.deepEqual([d.citations, d.entries.some((e: any) => e.citedBy !== undefined)], ["not-computed", false]);
  const old = host(t, { set: "notes", computed: true, skipped: 0, cited: [] }, ["briefs.protocol"]);
  assert.equal((await read(old)).citations, "unsupported");
  assert.deepEqual(old.calls().filter((c) => c.verb === "briefs.citations" || c.verb === "briefs.requests"), []);
});

test("a request queued or running is kept on its brief, one that ended is not; the list asks the host only for reads", async (t) => {
  const at = "2026-12-29T10:00:00.000Z";
  const r = host(t, { set: "notes", computed: true, skipped: 0, cited: [] }, undefined, { requests: [
    { set: "notes", entry: "a.md", at, note: "", state: "queued", rank: 3 }, { set: "notes", entry: "b.md", at, note: "", state: "running" }, { set: "notes", entry: "ref.md", at, note: "", state: "done" },
  ] });
  const d = await read(r);
  assert.deepEqual([by(d, "a.md").request, by(d, "b.md").request, by(d, "ref.md").request], [{ state: "queued", rank: 3 }, { state: "running" }, undefined]);
  assert.deepEqual(r.calls().map((c) => c.verb).filter((v) => /request-|options-set|remove|sent/.test(v)), []);
});
