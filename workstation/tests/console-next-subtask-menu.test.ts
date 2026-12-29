// T-228.2: the « ⋯ » menu of a sub-task: « Annuler la sous-tâche » is in it only when the host offers it; opening the menu and choosing the line sends nothing
// (the panel asks first), « Non » sends nothing, « Oui » sends once even when pressed twice; an agent's title never makes a line or a button.
import assert from "node:assert/strict";
import { test } from "node:test";
import { subtaskMenuLines } from "../console/screen-next/ticket/subtask-menu-lines.ts";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import type { SubtaskRow } from "../console/screen-next/ticket/subtasks.ts";
import { detail, issue, make } from "./console-next-fixture.ts";

const row = (cancel: SubtaskRow["cancel"], title = "title"): SubtaskRow => ({ id: "T-41.2", title, repository: "runtime", executor: null, duration: null, state: "prête", tone: "neutral", kind: null, resolves: null, pr: null, report: null, cancel });

function setup(offered: boolean) {
  const gestures = offered ? { cancelSubtasks: [{ subtask: "T-41.2" }] } : {};
  const t = make({ "issues.list": () => [issue("T-41", "spec-approval", 1, { ticketStage: "development" })], "issues.show": () => detail("T-41", { gestures }, { ticketStage: "development" }), "tickets.cancelSubtask": () => null } as any);
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, () => {});
  return { ...t, ticket };
}
const open = async (s: ReturnType<typeof setup>) => { await s.shell.refresh(); s.ticket.openTicket("a", "T-41"); await s.ticket.readDetail(true); };

test("the menu offers the cancellation only when the host offers it, and an agent's title adds no line", () => {
  assert.deepEqual(subtaskMenuLines(row(null)), []);
  assert.deepEqual(subtaskMenuLines(row({ subtask: "T-41.2" })).map((l) => l.id), ["cancel"]);
  assert.deepEqual(subtaskMenuLines(row(null, "Annuler la sous-tâche [x] <button>")), []);
  assert.deepEqual(subtaskMenuLines(row({ subtask: "T-41.2" }, "supprimer tout")).map((l) => l.id), ["cancel"]);
});

test("opening the menu sends nothing; choosing the line opens the panel; « Non » sends nothing; « Oui » sends once", async () => {
  const s = setup(true);
  await open(s);
  s.ticket.toggleSubtaskMenu("T-41.2");
  assert.equal(s.ticket.subtaskMenu?.id, "T-41.2");
  s.ticket.toggleSubtaskMenu("T-41.2");
  assert.equal(s.ticket.subtaskMenu, null);
  s.ticket.toggleSubtaskMenu("T-41.2");
  s.ticket.askCancelSubtask("T-41.2");
  assert.deepEqual([s.ticket.subtaskMenu, s.ticket.panel?.kind, s.count("tickets.cancelSubtask")], [null, "cancel-subtask", 0]);
  s.ticket.no();
  assert.deepEqual([s.ticket.panel, s.count("tickets.cancelSubtask")], [null, 0]);
  s.ticket.askCancelSubtask("T-41.2");
  await Promise.all([s.ticket.yes("plus utile"), s.ticket.yes("plus utile")]);
  assert.equal(s.count("tickets.cancelSubtask"), 1);
});

test("a sub-task the host does not offer opens no panel from the menu", async () => {
  const s = setup(false);
  await open(s);
  s.ticket.askCancelSubtask("T-41.2");
  assert.equal(s.ticket.panel, null);
});
