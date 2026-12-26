// La décision sur un brief changé (T-146, sous-tâche 3), côté hôte : la capacité de hello, le verbe, ce que l'hôte offre, et son
// absence dans l'API des missions (règle 1). Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { actionsOf } from "../src/workstation-api/actions.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { GESTURE_OPS } from "../src/workstation-api/ticket-workflow.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { parseMissionRequest } from "../src/container-api/missions.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";

const reading = (status: string, phase: string, changing: { file: string } | null) => ({
  ticket: { status }, changing, subtasks: [], requests: [], problems: [],
  preparation: { phase, interviewEnded: true, questions: [], spec: { revisions: [{ revision: 2, approvedAt: "2026-12-23T10:00:00.000Z" }] }, split: { revisions: [{ revision: 1, approvedAt: "2026-12-23T10:00:00.000Z" }] } },
} as unknown as Parameters<typeof actionsOf>[0]);

test("the host announces the decision on a changed brief by a named capability, a verb, a gesture and a handler", async () => {
  assert.ok((await declaredCapabilities()).includes("ticket.brief-change"));
  const p = VERBS["ticket.decide-brief"].params;
  assert.equal(p.safeParse({ id: "T-1", decision: "continue" }).success, true);
  assert.equal(p.safeParse({ id: "T-1", decision: "change", file: "spec", revision: 1, text: "x", gesture: "g" }).success, true);
  assert.equal(p.safeParse({ id: "T-1", decision: "maybe" }).success, false);
  assert.equal(p.safeParse({ id: "T-1", decision: "continue", extra: 1 }).success, false);
  assert.ok((GESTURE_OPS as readonly string[]).includes("decide-brief"));
  assert.equal(typeof HANDLERS["ticket.decide-brief"], "function");
});

test("a changed brief offers its decision, before and after the launch: continue, a change of the last versions; not the withdrawal", () => {
  const after = actionsOf(reading("dev", "launched", { file: "brief" }));
  assert.ok(after.some((a) => a.verb === "ticket.decide-brief" && a.params.decision === "continue"));
  assert.deepEqual(after.filter((a) => a.verb === "ticket.request-change").map((a) => a.params), [{ file: "spec", revision: 2 }, { file: "split", revision: 1 }]);
  assert.ok(!after.some((a) => a.verb === "ticket.withdraw-change"));
  const before = actionsOf(reading("spec", "spec-review", { file: "brief" }));
  assert.ok(before.some((a) => a.verb === "ticket.decide-brief"));
  assert.ok(!actionsOf(reading("dev", "launched", { file: "spec" })).some((a) => a.verb === "ticket.decide-brief"));
  assert.ok(!actionsOf(reading("done", "launched", { file: "brief" })).some((a) => a.verb === "ticket.decide-brief"));
});

test("neither the control nor an executor can decide or announce a changed brief", () => {
  for (const kind of ["control", "executor"] as const) {
    for (const op of ["decide-brief", "brief-changed"]) assert.throws(() => parseMissionRequest(JSON.stringify({ op, id: "T-1" }), kind, []), /is not a verb/, `${kind} ${op}`);
  }
});

// T-188: the schema lets `gesture` through for every decision; the channel ignores it outside "change".
test("the schema takes a gesture with continue and cancel too", () => {
  const p = VERBS["ticket.decide-brief"].params;
  for (const decision of ["continue", "cancel"]) assert.equal(p.safeParse({ id: "T-1", decision, gesture: "g" }).success, true, decision);
});
