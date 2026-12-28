// The console's engine and the notebook's next page (T-212.2): the offset and the page size reach a host that announces `notebook.read-page` and no other (its verb is strict), the texts of the
// observations waiting past the hundredth pass through cleaned, and the answer says whether the host pages.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";

const hello = (capabilities: string[]) => ({ protocol: 1, commit: "a".repeat(40), verbs: [], capabilities });
const entry = (i: number) => ({ id: `qa-${i}-0`, ticket: "T-1", event: "1", at: "2026-12-20T10:00:00.000Z", kind: "idea", files: [], title: `t${i}`, text: `text ${i}\u0007`, urgent: false, author: "qa" });

test("a host that announces the capability gets the offset and the page size", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["notebook.read", "notebook.read-page"]));
  r.put("notebook.read", { entries: [entry(1)], truncated: true, notReturned: 40 });
  const { data } = await r.action("notebook.read", { offset: 100, limit: 50 });
  assert.equal(data.canPage, true);
  assert.deepEqual(r.calls().find((c) => c.verb === "notebook.read")!.params, { offset: 100, limit: 50 });
});

test("a host without the capability gets the request of before, whatever the screen asked, and the answer says it does not page", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["notebook.read"]));
  r.put("notebook.read", { entries: [entry(1)], truncated: false });
  const { data } = await r.action("notebook.read", { offset: 100, limit: 50 });
  assert.equal(data.canPage, false);
  assert.deepEqual(r.calls().find((c) => c.verb === "notebook.read")!.params, {});
});

test("with no offset and no size nothing is added to the request, and the text of 150 observations waiting is kept, cleaned", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["notebook.read", "notebook.read-page"]));
  const entries = Array.from({ length: 150 }, (_, i) => entry(i));
  r.put("notebook.read", { entries, truncated: true, notReturned: 10, pending: entries.map((e) => e.id) });
  const { data } = await r.action("notebook.read", {});
  assert.deepEqual(r.calls().find((c) => c.verb === "notebook.read")!.params, {});
  assert.equal(data.entries.length, 150);
  assert.ok(data.entries.every((e: any) => e.text.startsWith("text ") && !e.text.includes("\u0007")));
  assert.equal(data.pending.length, 150);
});

test("an offset or a size that is not a number in range is not sent", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["notebook.read", "notebook.read-page"]));
  r.put("notebook.read", { entries: [], truncated: false });
  await r.action("notebook.read", { offset: -1, limit: 0 });
  assert.deepEqual(r.calls().find((c) => c.verb === "notebook.read")!.params, {});
});
