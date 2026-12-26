// T-176: the console offers « Annuler une sous-tâche » for what the host offers (`ticket.cancel-subtask`, one action per
// sub-task), at any step of a ticket in development (a ticket with a problem included), and not without the action.
// A fix placed for a merged sub-task carries what the host reads of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime, subtask, whole } from "./console-fixture.ts";

const cancel = (id: string) => ({ verb: "ticket.cancel-subtask", params: { subtask: id } });

test("the engine reads the sub-tasks the host offers to cancel, a ticket with a problem included, and none without the action", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev"), subtask("T-3.2", "ready")], problems: ["T-3.2 fixes T-3.1: refused"], actions: [cancel("T-3.1"), cancel("T-3.2"), { verb: "ticket.comment", params: {} }] }));
  assert.deepEqual((await r.action("missions.show", { issueKey: "T-3" })).data.ticketOffers, { comment: true, cancelSubtasks: ["T-3.1", "T-3.2"] });
  const old = runtime(t);
  old.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], actions: [] }));
  assert.equal((await old.action("missions.show", { issueKey: "T-3" })).data.ticketOffers.cancelSubtasks, undefined);
});

test("the plan carries what the host says of a fix placed for a merged sub-task", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "ready"), subtask("T-3.5", "ready", { kind: "fix", fixes: "T-3.1", repairsMerged: { repairs: "T-3.0", branch: "agent/T-3.1" } })] }));
  const plan = (await r.action("missions.show", { issueKey: "T-3" })).data.plan;
  assert.deepEqual(plan.tickets.map((x: any) => x.repairsMerged), [undefined, { repairs: "T-3.0", branch: "agent/T-3.1" }]);
});
