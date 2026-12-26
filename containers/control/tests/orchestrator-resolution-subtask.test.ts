// T-154.3 : la sous-tâche de résolution d'un replacement, créée par l'orchestrateur (règle 3 : machine à états ; règle 1 : un agent
// ne crée pas de sous-tâche et ne touche pas une autre pile).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Connector } from "../src/tickets/connector.ts";
import { HostError } from "../src/orchestrator/host-client.ts";
import { resolutionOf, resolutionsOf } from "../../../shared/src/ticket/resolution.ts";
import { fixText } from "../src/orchestrator/ci-check.ts";
import { FakeHost, finished, turn } from "./orchestrator-tick-helpers.ts";

const REPORT = "## Needs your attention\nNothing.\n\n## What was done\nResolved the conflict in a.txt.\n\n## What was verified\nnpm test: passed.\n";
const DEV_REPORT = "## What was done\nThe developer's own report of T-2.2.\n";

// T-2.2, le sommet, part chez un agent (un conflit de lignes) ; l'agent la rend avec `onTop` commits par-dessus.
async function replaced(onTop: number | undefined) {
  const c = await finished("human-review");
  await c.tickets.addComment({ ticket: "T-2", author: "a", kind: "note", subtask: "T-2.2", text: `[forge report] T-2.2\n\n${DEV_REPORT}` });
  c.host.stackStates.set("agent/T-2.2", { current: false, builtOn: "1".repeat(40), behind: true });
  c.host.replies.set("agent/T-2.2", { kind: "needs-agent", reason: "conflict", detail: "a.txt" });
  await turn(c);
  await turn(c);
  const given = c.host.assigned.find((a) => a.mission.kind === "rebase" && a.mission.subtask === "T-2.2")!;
  assert.ok(given !== undefined);
  c.host.stackStates.clear();
  c.host.finish(given.to, { report: REPORT, ...(onTop === undefined ? {} : { onTop }) });
  await turn(c);
  const subtasks = await c.tickets.listSubtasks({ ticket: "T-2" });
  return { ...c, subtasks, resolution: resolutionsOf(subtasks) };
}
const reportsOf = async (tickets: Connector, id: string) =>
  (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.subtask === id && c.text.startsWith("[forge report]"));

test("a replacement with commits on top: the orchestrator creates the resolution sub-task, splits the branch, ships it as a sub-task at the top", async () => {
  const { tickets, host, resolution, subtasks } = await replaced(2);
  assert.equal(resolution.length, 1);
  const r = resolution[0]!;
  assert.equal(r.kind, "implementation"); // never a new kind: an older console refuses it
  assert.equal(r.status, "done");
  assert.equal(r.branch, `agent/${r.id}`);
  assert.equal(r.position, Math.max(...subtasks.map((s) => s.position)));
  assert.equal(resolutionOf(r)?.replaced, "T-2.2");
  assert.deepEqual(host.splits, [{ repository: "web", branch: "agent/T-2.2", to: `agent/${r.id}`, onTop: 2 }]);
  // The report is under the resolution; the developer's stays under the replaced sub-task.
  assert.equal((await reportsOf(tickets, r.id)).length, 1);
  assert.equal((await reportsOf(tickets, "T-2.2")).length, 1);
  assert.ok((await reportsOf(tickets, "T-2.2"))[0]!.text.includes("The developer's own report"));
  // Finished, the ticket goes to QA again, and the stack to ship has one more branch.
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
});

test("a replayed event does not create a second resolution sub-task nor split twice", async () => {
  const c = await replaced(1);
  c.cursor.value = 0;
  c.cursor.seen.length = 0;
  await turn(c);
  assert.equal((await c.tickets.listSubtasks({ ticket: "T-2" })).filter((s) => resolutionOf(s) !== null).length, 1);
  assert.equal(c.host.splits.length, 1);
});

test("a replacement without a commit on top: the resolution is cancelled with a note and its report still reaches the QA", async () => {
  const { tickets, host, cursor, resolution } = await replaced(0);
  assert.equal(resolution.length, 1);
  const r = resolution[0]!;
  assert.equal(r.status, "cancelled");
  assert.equal(r.branch, null);
  assert.deepEqual(host.splits, []);
  const { comments } = await tickets.listComments({ ticket: "T-2" });
  assert.equal(comments.filter((c) => c.text.startsWith(`[forge no-commit] ${r.id}`)).length, 1);
  assert.equal((await reportsOf(tickets, r.id)).length, 1);
  // The next mission (the QA) receives it, quoted as data, next to the developer's.
  await turn({ tickets, host, cursor });
  const qa = host.assigned.find((a) => a.mission.kind === "qa");
  assert.ok(qa !== undefined);
  assert.ok(qa.mission.files.reports?.includes(`## ${r.id}`) && qa.mission.files.reports.includes("Resolved the conflict in a.txt."));
  assert.ok(qa.mission.files.reports?.includes("The developer's own report"));
});

test("the host refusing to split leaves the sub-task to do again: no sub-task is finished on a branch that does not exist", async () => {
  const c = await finished("human-review");
  c.host.stackStates.set("agent/T-2.2", { current: false, builtOn: "1".repeat(40), behind: true });
  c.host.replies.set("agent/T-2.2", { kind: "needs-agent", reason: "conflict", detail: "a.txt" });
  await turn(c);
  await turn(c);
  const given = c.host.assigned.find((a) => a.mission.kind === "rebase")!;
  c.host.failSplit = new HostError("split agent/T-2.2: another branch stands on it");
  c.host.finish(given.to, { report: REPORT, onTop: 1 });
  await turn(c);
  const r = resolutionsOf(await c.tickets.listSubtasks({ ticket: "T-2" }));
  assert.ok(r.every((x) => x.status !== "done" && x.branch === null));
  // The resolution left `ready` by the stop is never given to a developer.
  c.host.failSplit = null;
  await turn(c);
  assert.ok(!c.host.assigned.some((a) => a.mission.kind === "dev" && resolutionsOf(r).some((x) => x.id === a.mission.subtask)));
});

test("a split refused once after the release: the replayed event settles the resolution, no second resolution, no second rebase mission", async () => {
  const c = await finished("human-review");
  c.host.stackStates.set("agent/T-2.2", { current: false, builtOn: "1".repeat(40), behind: true });
  c.host.replies.set("agent/T-2.2", { kind: "needs-agent", reason: "conflict", detail: "a.txt" });
  await turn(c);
  await turn(c);
  const given = c.host.assigned.find((a) => a.mission.kind === "rebase")!;
  c.host.stackStates.clear();
  c.host.failSplit = new HostError("split agent/T-2.2: transient");
  c.host.finish(given.to, { report: REPORT, onTop: 1 });
  await turn(c);
  // The executor is free, yet the sub-task stays in-dev: the event is replayed.
  assert.equal((await c.tickets.listSubtasks({ ticket: "T-2" })).find((x) => x.id === "T-2.2")!.status, "in-dev");
  c.host.failSplit = null;
  await turn(c);
  const subtasks = await c.tickets.listSubtasks({ ticket: "T-2" });
  const r = resolutionsOf(subtasks);
  assert.equal(r.length, 1);
  assert.equal(r[0]!.status, "done");
  assert.equal(subtasks.find((x) => x.id === "T-2.2")!.status, "done");
  assert.equal(c.host.splits.length, 1);
  assert.equal(c.host.assigned.filter((a) => a.mission.kind === "rebase").length, 1);
});

test("the fix of a red CI after a replacement says that the base moved", () => {
  const red = { outcome: "red", tip: "f".repeat(40), exitCode: 1, output: "failed", reason: null } as never;
  assert.ok(fixText("agent/T-2.2", red, true).includes("base of this ticket moved"));
  assert.ok(!fixText("agent/T-2.2", red).includes("base of this ticket moved"));
});

test("an executor cannot create a sub-task: the sub-task of resolution is the orchestrator's alone", async () => {
  // The only way in is a `done` event of a rebase mission of the replaced sub-task: no sub-task is created for another kind of mission.
  const c = await finished("human-review");
  c.host.executors[0]!.mission = { kind: "dev", ticket: "T-2", subtask: "T-2.2", repository: "web", branch: "agent/T-2.2", base: "agent/T-2.1" };
  await c.tickets.setSubtaskStatus({ id: "T-2.2", status: "in-dev" });
  c.host.finish("a", { report: REPORT, onTop: 3 });
  await turn(c);
  assert.equal(resolutionsOf(await c.tickets.listSubtasks({ ticket: "T-2" })).length, 0);
  assert.deepEqual(c.host.splits, []);
});

test("a resolution sub-task sent back by a second replacement is offered as a rebase; one left ready by a stop is not", async () => {
  const c = await replaced(2);
  const r = c.resolution[0]!;
  const all = await c.tickets.listSubtasks({ ticket: "T-2" });
  const { activeSubtask, finished: allDone } = await import("../src/orchestrator/rule.ts");
  const as = (reason: "rebase" | null) => all.map((s) => (s.id === r.id ? { ...s, status: "ready" as const, reason } : s));
  assert.equal(activeSubtask(as("rebase"))?.id, r.id);
  assert.equal(allDone(as("rebase")), false);
  assert.equal(activeSubtask(as(null)), null);
});
