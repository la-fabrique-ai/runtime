// Le changement d'un ticket parti (T-146, sous-tâche 1), côté hôte : la capacité de hello, le verbe du protocole qui retire la demande,
// ce que l'hôte offre à l'humain, et l'absence de ces verbes dans l'API des missions (règle 1). Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { actionsOf } from "../src/workstation-api/actions.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { GESTURE_OPS } from "../src/workstation-api/ticket-workflow.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { parseMissionRequest } from "../src/container-api/missions.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";

const rev = (n: number, approved = true) => ({ revision: n, approvedAt: approved ? "2026-12-23T10:00:00.000Z" : null });
function launched(status: string, changing: { file: string } | null = null) {
  return {
    ticket: { status }, changing, subtasks: [], requests: [], problems: [],
    preparation: { phase: "launched", interviewEnded: true, questions: [], spec: { revisions: [rev(1), rev(2, false)] }, split: { revisions: [rev(1)] } },
  } as unknown as Parameters<typeof actionsOf>[0];
}

test("the host announces the change of a launched ticket by a named capability of hello", async () => {
  assert.ok((await declaredCapabilities()).includes("ticket.change"));
});

test("withdrawing a change is a verb of the protocol, a gesture of the host, with a handler", () => {
  assert.deepEqual(VERBS["ticket.withdraw-change"].params.safeParse({ id: "T-1" }).success, true);
  assert.deepEqual(VERBS["ticket.withdraw-change"].params.safeParse({ id: "T-1", extra: 1 }).success, false);
  assert.ok((GESTURE_OPS as readonly string[]).includes("withdraw-change"));
  assert.equal(typeof HANDLERS["ticket.withdraw-change"], "function");
});

test("a launched ticket is offered a change of the last spec and of the last plan, at every stage after the launch; with one open, only its withdrawal", () => {
  for (const status of ["dev", "qa", "human-review", "pr-review"]) {
    const offered = actionsOf(launched(status)).filter((a) => a.verb === "ticket.request-change");
    assert.deepEqual(offered.map((a) => a.params), [{ file: "spec", revision: 2 }, { file: "split", revision: 1 }], status);
    const open = actionsOf(launched(status, { file: "spec" })).map((a) => a.verb);
    assert.ok(open.includes("ticket.withdraw-change") && !open.includes("ticket.request-change"), status);
  }
  for (const status of ["done", "cancelled"]) {
    assert.ok(!actionsOf(launched(status)).some((a) => a.verb === "ticket.request-change"), status);
  }
});

test("neither the control nor an executor can ask or withdraw a change of a ticket", () => {
  for (const kind of ["control", "executor"] as const) {
    for (const op of ["withdraw-change", "request-change", "change-ticket"]) {
      assert.throws(() => parseMissionRequest(JSON.stringify({ op, id: "T-1" }), kind, []), /is not a verb/, `${kind} ${op}`);
    }
  }
});
