// T-233.2: the capture next to the brief's mock-up, and the mark « écran non regardé » (rule 3, state machines on the view models; rule 2 for the field of the host).
// The link is the name the QA declares, found among the ticket's own brief files by the engine; a name that is none of them leaves the capture alone. The mark is shown
// only when the host gives it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mockupOf } from "../console/engine/captures-view.ts";
import { issueOf } from "../console/engine/from-runtime.ts";
import { QaStore } from "../console/screen-next/store/qa-store.ts";
import { qaModel } from "../console/screen-next/ticket/tab-qa.ts";
import { buildRows } from "../console/screen-next/you/rows.ts";
import { detail, engine, issue, T0 } from "./console-next-fixture.ts";

const REF = { name: "home.png", set: "notes", entry: "ui", path: "ui/home.png" };

test("the mock-up is found by the name the QA declared among the ticket's brief files; a path, an unknown name or a file that is no image leaves none", () => {
  const briefs = ["notes/ui/home.png", "notes/ui/brief.md", "notes/other.png"];
  assert.deepEqual(mockupOf("home.png", briefs), REF);
  assert.deepEqual(mockupOf("other.png", briefs), { name: "other.png", set: "notes", entry: "other.png", path: "other.png" });
  for (const bad of ["ui/home.png", "../home.png", "/etc/passwd", "gone.png", "brief.md", ".home.png", "", 3, null, undefined]) assert.equal(mockupOf(bad, briefs), undefined, String(bad));
  assert.equal(mockupOf("home.png", undefined), undefined, "a host that does not name the brief files gives no mock-up");
});

const item = { id: "a", caption: "c", subtask: "T-1.1", bytes: 1, width: 10, height: 10, image: "/cache/a.png" };
const shown = (mockup?: typeof REF) => ({ state: "shown" as const, items: [{ ...item, ...(mockup === undefined ? {} : { mockup }) }], missing: 0, refused: [] });
const open = (captures: unknown, store: QaStore) => qaModel(undefined, detail("T-1", { qaRuns: [{ at: "b", verdict: "ok" }], captures }), store, "a/T-1").viewer!;
const settle = () => new Promise((r) => setImmediate(r));

test("a capture with a valid mock-up link shows it beside; without a link, or when the host gives no image, it shows alone", async () => {
  const e = engine({ "briefs.pageFile": () => ({ host: "a", set: "notes", path: "ui/home.png", shown: "home.png", bytes: 3, kind: "image", image: "briefs/a/x.png", format: "png", width: 800, height: 600 }) });
  const store = new QaStore({}, () => {}, () => {}, e.reader);
  store.openCapture("a/T-1", "a", REF);
  await settle();
  assert.deepEqual(open(shown(REF), store).mockup, { image: "briefs/a/x.png", width: 800, height: 600 });
  assert.deepEqual(e.calls.filter((c) => c.action === "briefs.pageFile").map((c) => c.payload), [{ host: "a", set: "notes", entry: "ui", path: "ui/home.png" }], "read by the action that reads a brief file, with the engine's own parts");

  const alone = new QaStore({}, () => {}, () => {}, e.reader);
  alone.openCapture("a/T-1", "a");
  assert.equal(open(shown(), alone).mockup, null, "no link: alone");
  assert.equal(e.count("briefs.pageFile"), 1, "nothing is read without a link");

  for (const reply of [{ kind: "image", image: null }, { kind: "other", why: "image-refused" }, new Error("no")]) {
    const none = engine({ "briefs.pageFile": () => reply });
    const s = new QaStore({}, () => {}, () => {}, none.reader);
    s.openCapture("a/T-1", "a", REF);
    await settle();
    assert.equal(open(shown(REF), s).mockup, null, "the host gives no image: the capture is alone");
  }
  const bare = new QaStore({}, () => {}, () => {});
  bare.openCapture("a/T-1", "a", REF);
  await settle();
  assert.equal(open(shown(REF), bare).mockup, null, "no reader: alone");
});

test("« écran non regardé » shows in « À vous » and in the QA head when the host gives the mark, and nowhere when it does not", () => {
  const line = { id: "T-1", title: "t", status: "human-review" };
  assert.equal(issueOf({ ...line, screenUnseen: true } as any).screenUnseen, true);
  assert.equal("screenUnseen" in issueOf({ ...line, screenUnseen: false } as any), false, "only the host's true is the mark");
  assert.equal("screenUnseen" in issueOf(line as any), false);
  const rows = (extra: Record<string, unknown>) => buildRows([issue("T-1", "review", 2, extra) as any], new Map(), T0, { asked: [], held: [] });
  assert.equal([...rows({ screenUnseen: true }).asked, ...rows({ screenUnseen: true }).held][0]!.screenUnseen, true);
  assert.equal([...rows({}).asked, ...rows({}).held][0]!.screenUnseen, false);
  const head = (extra: Record<string, unknown>) => qaModel(undefined, detail("T-1", {}, extra)).head.screenUnseen;
  assert.equal(head({ screenUnseen: true }), true);
  assert.equal(head({}), false);
});
