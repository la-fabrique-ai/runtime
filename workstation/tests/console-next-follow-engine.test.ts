// T-171.2: what the engine gives « Suivi » out of what the host already says: the sub-tasks with the runs' duration and the executor, the report filed under
// the sub-task its first line names (and under no other), the dated marks, and the time a version was written. An older host that says none of it gives none.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime, subtask, whole } from "./console-fixture.ts";

const t0 = "2026-12-01T10:00:00.000Z", t1 = "2026-12-01T10:30:00.000Z", t2 = "2026-12-01T11:00:00.000Z";
const run = (id: string, executor: string, startedAt: string, endedAt: string | null) => ({ id, executor, kind: "dev", startedAt, endedAt, outcome: endedAt === null ? null : "done" });
const note = (id: number, author: string, text: string) => ({ id, author, kind: "note", at: t2, text });

test("a sub-task has its executor, the seconds of the runs the host ended and the start of the one still open; one with no run has no duration", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", { subtasks: [
    subtask("T-3.1", "done", { title: "Filtrer", runs: [run("1", "exec-1", t0, t1), run("2", "exec-2", t1, t2)] }),
    subtask("T-3.2", "in-dev", { runs: [run("3", "exec-1", t2, null)] }), subtask("T-3.3", "ready"), subtask("T-3.4", "cancelled"),
  ] }));
  const lines = (await r.action("missions.show", { issueKey: "T-3" })).data.subtaskLines;
  assert.deepEqual(lines.map((l: any) => l.id), ["T-3.1", "T-3.2", "T-3.3"]);
  assert.deepEqual([lines[0].title, lines[0].executor, lines[0].seconds], ["Filtrer", "exec-2", 3600]);
  assert.deepEqual([lines[1].executor, lines[1].seconds, lines[1].since], ["exec-1", 0, t2]);
  assert.deepEqual([lines[2].seconds, lines[2].executor, lines[2].since], [undefined, undefined, undefined]);
});

test("a report is filed under the sub-task its first line names, from the forge's own note only: a person's or a peer's text with that first line is not one", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "done"), subtask("T-3.2", "done")], comments: [
    note(1, "orchestrator", "[forge report] T-3.1\n\nfait\n\nvérifié"), note(2, "peer", "[forge report] T-3.2\n\nfaux"), note(3, "human", "[forge report] T-3.2\n\nfaux aussi"),
    note(4, "orchestrator", "[forge report] T-3.9\n\nsans sous-tâche"),
  ] }));
  const lines = (await r.action("missions.show", { issueKey: "T-3" })).data.subtaskLines;
  assert.deepEqual([lines[0].report?.text, lines[1].report], ["fait\n\nvérifié", undefined]);
});

test("the pause, the change asked and the pass are relayed with who and when; a host that says none gives no marks and no line", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], parked: { by: "alice", at: t1 }, changing: { by: "alice", at: t2, file: "split", revision: 2 } }));
  const { marks } = (await r.action("missions.show", { issueKey: "T-3" })).data;
  assert.deepEqual(marks, { parked: { by: "alice", at: t1 }, changing: { by: "alice", at: t2, file: "split", revision: 2 } });
  r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")] }));
  const older = (await r.action("missions.show", { issueKey: "T-3" })).data;
  assert.equal(older.marks, undefined);
  assert.deepEqual(older.subtaskLines.map((l: any) => l.seconds), [undefined]);
});
