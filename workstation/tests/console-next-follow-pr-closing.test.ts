// T-221.3: the page of a ticket keeps a cancelled sub-task only when its pull request has no object (to close, or closed), with that state; a cancelled one with no
// pull request is not shown; a host without the field says nothing more.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime, subtask, whole } from "./console-fixture.ts";
import { subtaskRows } from "../console/screen-next/ticket/subtasks.ts";

const url = (n: number) => `https://github.com/example/web/pull/${n}`;
const note = (text: string, author = "orchestrator") => ({ id: 1, author, kind: "note", at: "2026-12-01T11:00:00.000Z", text });
const toClose = (id: string, n: number) => ({ subtask: id, url: url(n), branch: `agent/${id}`, reason: "subtask-cancelled" });

test("a cancelled sub-task whose pull request is to close or closed is shown with its state; one with no pull request is not", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", {
    subtasks: [subtask("T-3.1", "done"), subtask("T-3.2", "cancelled", { pr: url(2) }), subtask("T-3.3", "cancelled", { pr: url(3) }), subtask("T-3.4", "cancelled"), subtask("T-3.5", "cancelled", { pr: url(5) })],
    prsToClose: [toClose("T-3.2", 2)],
    comments: [note(`[forge pr] closed: T-3.3 ${url(3)} subtask-cancelled\nstate already-closed\n`), note(`[forge pr] closed: T-3.5 ${url(5)} subtask-cancelled\nstate merged\n`)],
  }));
  const lines = (await r.action("missions.show", { issueKey: "T-3" })).data.subtaskLines;
  assert.deepEqual(lines.map((l: any) => [l.id, l.pr]), [["T-3.1", undefined], ["T-3.2", "to-close"], ["T-3.3", "closed"]]);
});

test("a note of a person or of an agent never says a pull request is closed", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "cancelled", { pr: url(1) })], comments: [note(`[forge pr] closed: T-3.1 ${url(1)} subtask-cancelled\n`, "peer")] }));
  assert.deepEqual((await r.action("missions.show", { issueKey: "T-3" })).data.subtaskLines, []);
});

test("an older host, which says no field and no note, shows no cancelled sub-task and no state", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev"), subtask("T-3.2", "cancelled", { pr: url(2) })] }));
  const lines = (await r.action("missions.show", { issueKey: "T-3" })).data.subtaskLines;
  assert.deepEqual(lines.map((l: any) => [l.id, l.pr]), [["T-3.1", undefined]]);
});

test("the screen's row carries the state, and none without it", () => {
  const line = (id: string, pr?: string) => ({ id, title: id, repository: "web", kind: "implementation", status: "cancelled", ...(pr ? { pr } : {}) });
  const rows = subtaskRows({ mission: { subtaskLines: [line("T-3.1", "to-close"), line("T-3.2", "closed"), line("T-3.3")] } } as any, 0);
  assert.deepEqual(rows.map((x) => x.pr === null), [false, false, true]);
  assert.notEqual(rows[0]!.pr, rows[1]!.pr);
});
