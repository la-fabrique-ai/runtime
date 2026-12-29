// T-214.3, reading the request with the page of a brief (rule 3: nothing is sent by a read) and what the page says of the request in each state, from a host stand-in's real answers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";

const VERBS = ["briefs.request-tickets", "briefs.requests", "briefs.request-withdraw", "briefs.options-set", "briefs.versions", "briefs.remove"];
const host = (t: Parameters<typeof runtime>[0], request: unknown, capabilities = ["briefs.protocol", "briefs.requests"]) => {
  const r = runtime(t);
  r.put("hello", { protocol: 1, commit: "a".repeat(40), verbs: VERBS, capabilities });
  r.put("briefs.list", { sets: [{ set: "notes", files: 1, bytes: 9, modified: "2026-01-01T00:00:00Z", pilot: 0 }] });
  r.put("tickets.list", { tickets: [], problems: [] });
  r.put("briefs.versions", { entries: { "d.md": { version: 1, files: {} } } });
  r.put("brief.read", [{ set: "notes", files: [{ path: "d.md", bytes: 9, text: true }] }, { path: "notes/d.md", bytes: 9, text: "# Title\nbody" }]);
  r.put("briefs.requests", request);
  return r;
};
const AT = "2026-12-29T10:00:00.000Z";

test("a read of the page asks `briefs.requests` and sends nothing: no request, no withdrawal, no option", async (t) => {
  const r = host(t, { requests: [] });
  const { data, error } = await r.action("briefs.page", { set: "notes", entry: "d.md" });
  assert.equal(error, undefined);
  assert.deepEqual(data.request, { supported: true, view: { state: "none" } });
  const verbs = r.calls().map((c) => c.verb);
  assert.ok(verbs.includes("briefs.requests"));
  assert.deepEqual(verbs.filter((v) => ["briefs.request-tickets", "briefs.request-withdraw", "briefs.options-set"].includes(v)), []);
});

test("each state of the request is given cleaned, for its brief only", async (t) => {
  const other = { set: "notes", entry: "x.md", at: AT, note: "", state: "running" };
  const states: [object, object][] = [
    [{ set: "notes", entry: "d.md", at: AT, note: "Un\u202e mot\u001b[2J", state: "queued", rank: 2, waits: "ticket", ticket: "T-210" }, { state: "queued", at: AT, note: "Un mot[2J", rank: 2, waits: "ticket", ticket: "T-210" }],
    [{ set: "notes", entry: "d.md", at: AT, note: "", state: "queued", rank: 1, waits: "pilot", ticket: "x\ny" }, { state: "queued", at: AT, note: "", rank: 1, waits: "pilot", ticket: null }],
    [{ set: "notes", entry: "d.md", at: AT, note: "", state: "running", told: AT }, { state: "running", at: AT, told: AT, note: "" }],
    [{ set: "notes", entry: "d.md", at: AT, note: "", state: "done" }, { state: "done", at: AT, note: "" }],
    [{ set: "notes", entry: "d.md", at: AT, note: "", state: "mystery" }, { state: "unread" }],
  ];
  for (const [said, expected] of states) {
    const { data } = await host(t, { requests: [other, said] }).action("briefs.page", { set: "notes", entry: "d.md" });
    assert.deepEqual(data.request, { supported: true, view: expected });
  }
});

test("a host without the capability is not asked, and the page says the request is not supported; a host that fails to answer is `unread`, never none", async (t) => {
  const old = host(t, { requests: [] }, ["briefs.protocol"]);
  const { data } = await old.action("briefs.page", { set: "notes", entry: "d.md" });
  assert.deepEqual(data.request, { supported: false, view: { state: "none" } });
  assert.deepEqual(old.calls().filter((c) => c.verb === "briefs.requests"), []);
  const broken = host(t, { v: 1, ok: false, error: { code: "internal", message: "no" } });
  assert.deepEqual((await broken.action("briefs.page", { set: "notes", entry: "d.md" })).data.request, { supported: true, view: { state: "unread" } });
});
