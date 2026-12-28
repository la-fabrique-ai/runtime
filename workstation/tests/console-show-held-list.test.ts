// T-207.1: the page of a ticket (`issues.show`) takes its effective priority from the list the engine already holds, and never reads the list itself.
// A live engine is one process for several gestures: `actionKeeping` does not forget the memory between two of them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime, whole } from "./console-fixture.ts";

const line = (id: string, priority: number, more: object = {}) => ({ id, title: id, status: "dev", priority, waiting: 0, held: false, lastQa: null, prs: [], problems: [],
  subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 }, dependsOn: [], ...more });
// T-3 (priority 2) is awaited by T-9 (priority 1, more urgent).
const LIST = { problems: [], tickets: [line("T-3", 2), line("T-9", 1, { dependsOn: [{ id: "T-3" }] })] };
const lists = (r: ReturnType<typeof runtime>) => r.calls().filter((c) => c.verb === "tickets.list");

test("issues.show reads no list (the defect: one list per opened ticket)", async (t) => {
  const r = runtime(t);
  r.put("tickets", LIST);
  r.put("ticket-T-3", whole("dev"));
  const { data } = await r.action("issues.show", { key: "T-3" });
  assert.equal(lists(r).length, 0);
  assert.equal(data.effectivePriority, undefined);
});

for (const all of [false, true]) {
  test(`the effective priority comes from the list issues.list read earlier (all: ${all}), without reading it`, async (t) => {
    const r = runtime(t);
    r.put("tickets", LIST);
    r.put("ticket-T-3", whole("dev"));
    await r.actionKeeping("issues.list", { all });
    assert.equal(lists(r).length, 1);
    const { data } = await r.actionKeeping("issues.show", { key: "T-3" });
    assert.equal(lists(r).length, 1);
    assert.deepEqual(data.effectivePriority, { priority: 1, for: "T-9" });
  });
}

test("a list older than the bound is ignored", async (t) => {
  const r = runtime(t);
  r.put("tickets", LIST);
  r.put("ticket-T-3", whole("dev"));
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  await r.actionKeeping("issues.list", {});
  now += 61_000;
  const { data } = await r.actionKeeping("issues.show", { key: "T-3" });
  assert.equal(data.effectivePriority, undefined);
  assert.equal(lists(r).length, 1);
  now = 1_000_000 + 60_000; // exactly at the bound: still used
  const again = await r.actionKeeping("issues.show", { key: "T-3" });
  assert.deepEqual(again.data.effectivePriority, { priority: 1, for: "T-9" });
});

test("a list read that fails is not kept", async (t) => {
  const r = runtime(t);
  r.put("tickets", { exit: 1, stderr: "boom" });
  r.put("ticket-T-3", whole("dev"));
  const failed = await r.actionKeeping("issues.list", {});
  assert.ok(failed.error);
  const before = lists(r).length; // the engine may retry a failed read: what counts is that the page adds none
  const { data } = await r.actionKeeping("issues.show", { key: "T-3" });
  assert.equal(data.effectivePriority, undefined);
  assert.equal(lists(r).length, before);
});

test("what the engine holds is forgotten with the rest of its memory", async (t) => {
  const r = runtime(t);
  r.put("tickets", LIST);
  r.put("ticket-T-3", whole("dev"));
  await r.actionKeeping("issues.list", {});
  const { data } = await r.action("issues.show", { key: "T-3" }); // r.action starts from a forgotten engine
  assert.equal(data.effectivePriority, undefined);
});
