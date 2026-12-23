// The console's engine and the notebook's second floor (T-128): the subjects and what was set aside reach the screen cleaned
// (they are agents' texts, and the screen is installed alone and cleans nothing), and "Consolider maintenant" is sent only to a
// host that announces its capability.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";

const hello = (capabilities: string[]) => ({ protocol: 1, commit: "a".repeat(40), verbs: [], capabilities });
const ENTRY = { id: "qa-1-0", ticket: "T-1", event: "1", at: "2026-12-20T10:00:00.000Z", kind: "idea", files: ["a.ts"], title: "An idea", text: "Detail.", urgent: false, author: "qa" };
const SUBJECT = {
  id: "sj-9-0", title: "Cache​ never‮ cleared\n\u001b[2J", kind: "improvement", files: Array.from({ length: 12 }, (_, i) => `f${i}\u001b.ts`),
  text: "line one\r\nline\u0007 two​" + "x".repeat(9000), importance: "high", urgent: false, state: "retained", observations: ["qa-1-0"], at: "2026-12-21T10:00:00.000Z", event: "9",
};

test("the subjects, what was set aside and the consolidation's state reach the screen cleaned and bounded", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["notebook.read"]));
  r.put("notebook.read", {
    entries: [ENTRY], truncated: false, notReturned: 0, subjects: [SUBJECT], subjectsNotReturned: 3, pending: ["qa-2-0", "qa-3-0"],
    setAside: [{ observation: "qa-0-0", reason: "covered", ref: "T-9‮", at: "2026-12-19T10:00:00.000Z", event: "9" }], setAsideNotReturned: 0,
    consolidation: { requested: true, running: false, failures: 1, stopped: false },
  });
  const { data } = await r.action("notebook.read", {});
  const [shown] = data.subjects;
  assert.equal(shown.title, "Cache never cleared [2J");
  assert.ok(!/[\u0000-\u0008\u000b-\u001f​‮]/.test(shown.text), "no control or invisible character in the text");
  assert.ok(shown.text.startsWith("line one\nline two") && shown.text.length <= 8192);
  assert.equal(shown.files.length, 10);
  assert.ok(shown.files.every((f: string) => !f.includes("\u001b")));
  assert.equal(shown.state, "retained");
  assert.equal(data.subjectsNotReturned, 3);
  assert.deepEqual(data.pending, ["qa-2-0", "qa-3-0"]);
  assert.equal(data.setAside[0].ref, "T-9");
  assert.deepEqual(data.consolidation, { requested: true, running: false, failures: 1, stopped: false });
});

test("a host from before the second floor gives the observations alone", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["notebook.read"]));
  r.put("notebook.read", { entries: [ENTRY], truncated: false });
  const { data } = await r.action("notebook.read", {});
  assert.equal(data.subjects, undefined);
  assert.equal(data.pending, undefined);
});

test("\"Consolider maintenant\" is not sent to a host without the capability, and says to update it", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["notebook.read"]));
  r.put("notebook.consolidate", { pending: 3, running: false, already: false });
  const said = (await r.action("notebook.consolidate", {})).error;
  assert.equal(said.code, "host_outdated");
  assert.match(said.message, /forge update --host/);
  assert.equal(r.calls().filter((c) => c.verb === "notebook.consolidate").length, 0);
});

test("\"Consolider maintenant\" asks the host and gives back what it answered", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["notebook.read", "notebook.consolidate"]));
  r.put("notebook.consolidate", { pending: 3, running: true, already: false });
  const { data } = await r.action("notebook.consolidate", {});
  assert.deepEqual([data.pending, data.running, data.already], [3, true, false]);
  assert.equal(r.calls().filter((c) => c.verb === "notebook.consolidate").length, 1);
});

test("the closed code of a consolidation that cannot start reaches the screen", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["notebook.read"]));
  r.put("notebook.read", { entries: [ENTRY], truncated: false, consolidation: { requested: true, running: false, failures: 0, stopped: false, blocked: "notebook-too-large" } });
  assert.equal((await r.action("notebook.read", {})).data.consolidation.blocked, "notebook-too-large");
});
