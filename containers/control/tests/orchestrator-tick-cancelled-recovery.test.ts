import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeHost, memCursor, setup, status, turn } from "./orchestrator-tick-helpers.ts";

// T-135, règle 6 : l'annulation de l'humain tient face à la reprise d'une session perdue.
test("T-135: a lost session on a cancelled sub-task is released, never resumed, and the sub-task keeps its status", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  await tickets.setSubtaskStatus({ id: "T-1.1", status: "cancelled" });
  host.executors[1].session = "lost"; // b tient T-1.1
  host.calls = [];
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(r.recovered, []);
  assert.ok(!host.calls.some((c) => c === "assign b T-1.1"), host.calls.join("\n"));
  assert.ok(host.calls.includes("release b"), host.calls.join("\n"));
  assert.equal(await status(tickets, "T-1.1"), "cancelled");
  assert.equal(host.executors[1].mission, null);
});

test("T-135: the sub-task that is not cancelled comes back ready and is handed out again", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  host.executors[1].session = "lost";
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "cancelled" });
  host.executors[0].session = "lost";
  host.calls = [];
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(r.recovered, ["T-1.1"]);
  assert.equal(await status(tickets, "T-2.1"), "cancelled");
  assert.equal(await status(tickets, "T-1.1"), "in-dev");
});

test("T-135: a lost session on the fix of a cancelled sub-task is released, not resumed", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "done" });
  const fix = await tickets.createSubtask({ ticket: "T-2", repository: "web", position: 1, rank: 9, kind: "fix", fixes: "T-2.1", title: "A fix", text: "f" });
  await tickets.setSubtaskStatus({ id: fix.id, status: "in-dev" });
  host.executors[0].mission = { kind: "dev", ticket: "T-2", subtask: fix.id, repository: "web", branch: "agent/T-2.1", base: "origin/main" };
  host.executors[0].session = "lost";
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "cancelled" });
  host.calls = [];
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(r.recovered, []);
  assert.ok(!host.calls.includes(`assign a ${fix.id}`), host.calls.join("\n"));
  assert.ok(host.calls.includes("release a"), host.calls.join("\n"));
  assert.notEqual(host.executors[0].mission?.subtask, fix.id);
});

test("T-135: a release that fails is not a resume", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  await tickets.setSubtaskStatus({ id: "T-1.1", status: "cancelled" });
  host.executors[1].session = "lost";
  host.failRelease = true;
  host.calls = [];
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(r.recovered, []);
  assert.ok(!host.calls.includes("assign b T-1.1"));
  assert.equal(await status(tickets, "T-1.1"), "cancelled");
  assert.equal(host.executors[1].mission?.subtask, "T-1.1", "still held, nothing resumed");
});
