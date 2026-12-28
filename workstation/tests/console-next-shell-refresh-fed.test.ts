// A gesture's refresh decides on what it reads (T-209.1): while the page « Tickets » feeds the frame, the timer's turn leaves the list to the page, a gesture's refresh reads it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ShellStore } from "../console/screen-next/store/shell-store.ts";

const make = () => {
  const calls: string[] = [];
  const read = (async (action: string) => {
    calls.push(action);
    if (action === "projects.list") return { data: [{ host: "a" }] };
    if (action === "issues.list") return { data: [{ key: "T-1", host: "a", priority: 3 }] };
    return { data: { pending: [] } };
  }) as any;
  const store = new ShellStore(read, () => 0, () => {}, "a");
  store.feedFrom(() => true);
  return { store, calls };
};

test("while the page feeds the frame, the timer's refresh reads no list, and a gesture's refresh reads it", async () => {
  const { store, calls } = make();
  await store.refresh(true);
  assert.equal(calls.filter((c) => c === "issues.list").length, 0);
  await store.refresh();
  assert.equal(calls.filter((c) => c === "issues.list").length, 1);
  assert.equal((store.issues.get("a") as any).value[0].priority, 3);
});
