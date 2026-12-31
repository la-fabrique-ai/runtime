// T-233.1: the QA's captures at the head of the « QA » tab and in large (rule 3, a state machine on the view model): the block goes up only when the ticket changes a screen,
// opening, next and previous change the capture without closing, and Escape closes without touching anything of the ticket.
import assert from "node:assert/strict";
import { test } from "node:test";
import { QaStore } from "../console/screen-next/store/qa-store.ts";
import { viewerKey } from "../console/screen-next/ticket/qa-viewer.ts";
import { qaModel } from "../console/screen-next/ticket/tab-qa.ts";
import { detail } from "./console-next-fixture.ts";

const item = (id: string, image: string | null = `/cache/${id}.png`) => ({ id, caption: `caption ${id}`, subtask: "T-1.1", bytes: 10, width: 1440, height: 900, image });
const shown = (...items: ReturnType<typeof item>[]) => ({ state: "shown" as const, items, missing: 0, refused: [] });
const model = (captures: unknown, store = new QaStore({}, () => {}, () => {})) => qaModel(undefined, detail("T-1", { qaRuns: [{ at: "b", verdict: "ok" }], captures }), store, "a/T-1");

test("the block « Captures » goes to the head only when the ticket changes a screen", () => {
  assert.equal(model(shown(item("a"))).capturesAtHead, true);
  assert.equal(model({ state: "none", reason: "no-tool", note: "", refused: [] }).capturesAtHead, true, "a capture due and not taken is a screen changed");
  assert.equal(model({ state: "none", reason: "failed", note: "", refused: [] }).capturesAtHead, true);
  assert.equal(model({ state: "none", reason: "no-interface", note: "", refused: [] }).capturesAtHead, false);
  assert.equal(model({ state: "none", reason: "not-given", note: "", refused: [] }).capturesAtHead, false);
  assert.equal(model({ state: "unread", why: "old-host" }).capturesAtHead, false);
  assert.equal(model(undefined).capturesAtHead, false);
});

test("opening a capture, then next and previous, change the capture without closing; one not yet received cannot be opened", () => {
  const store = new QaStore({}, () => {}, () => {});
  const captures = shown(item("a"), item("b", null), item("c"));
  assert.equal(model(captures, store).viewer, null);
  store.openCapture("a/T-1", "a");
  let v = model(captures, store).viewer!;
  assert.deepEqual([v.item.id, v.index, v.total, v.prev, v.next], ["a", 0, 2, null, "c"], "the pending image is not part of the walk");
  store.openCapture("a/T-1", v.next!);
  v = model(captures, store).viewer!;
  assert.deepEqual([v.item.id, v.index, v.prev, v.next], ["c", 1, "a", null]);
  store.openCapture("a/T-1", "b");
  assert.equal(model(captures, store).viewer, null, "no image in the cache: nothing to open");
  store.openCapture("a/T-1", "zz");
  assert.equal(model(captures, store).viewer, null, "an id the host does not list opens nothing");
});

test("Escape closes the capture and changes nothing of the ticket; the arrows step; other keys do nothing", () => {
  const kept: unknown[] = [];
  const store = new QaStore({}, (k) => kept.push(k), () => {});
  const captures = shown(item("a"), item("b"));
  store.openCapture("a/T-1", "a");
  const v = model(captures, store).viewer!;
  assert.deepEqual(viewerKey("escape", v), { close: true });
  assert.deepEqual(viewerKey("right", v), { go: "b" });
  assert.equal(viewerKey("left", v), null, "the first has no previous");
  assert.equal(viewerKey("enter", v), null);
  store.closeCapture();
  assert.equal(model(captures, store).viewer, null);
  assert.deepEqual(kept, [], "nothing is written: the viewer is in memory and leaves no state of the ticket");
  assert.equal(store.viewing("a/T-2"), null, "another ticket never sees it");
});
