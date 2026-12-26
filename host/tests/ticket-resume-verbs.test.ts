// Reprendre un ticket annulé (T-146, sous-tâche 5), côté hôte : la capacité de hello, le verbe, le geste, ce que l'hôte offre, son
// absence dans l'API des missions (règle 1), et la lecture du lien que le poste accepte (règle 2). Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { actionsOf } from "../src/workstation-api/actions.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { GESTURE_OPS } from "../src/workstation-api/ticket-workflow.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { parseMissionRequest } from "../src/container-api/missions.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";

const reading = (status: string) => ({ ticket: { status }, changing: null, subtasks: [], requests: [], problems: [], preparation: null } as unknown as Parameters<typeof actionsOf>[0]);

test("the host announces the resumption of a cancelled ticket by a named capability, a verb, a gesture and a handler", async () => {
  assert.ok((await declaredCapabilities()).includes("ticket.resume-cancelled"));
  const p = VERBS["ticket.resume-cancelled"].params;
  assert.equal(p.safeParse({ id: "T-1", gesture: "g1" }).success, true);
  assert.equal(p.safeParse({ id: "T-1" }).success, false);
  assert.equal(p.safeParse({ id: "T-1", gesture: "g1", extra: 1 }).success, false);
  assert.ok((GESTURE_OPS as readonly string[]).includes("resume-cancelled"));
  assert.equal(typeof HANDLERS["ticket.resume-cancelled"], "function");
});

test("only a cancelled ticket is offered its resumption", () => {
  assert.ok(actionsOf(reading("cancelled")).some((a) => a.verb === "ticket.resume-cancelled"));
  for (const status of ["todo", "dev", "qa", "human-review", "pr-review", "done"]) {
    assert.ok(!actionsOf(reading(status)).some((a) => a.verb === "ticket.resume-cancelled"), status);
  }
});

test("neither the control nor an executor can resume a ticket", () => {
  for (const kind of ["control", "executor"] as const) {
    assert.throws(() => parseMissionRequest(JSON.stringify({ op: "resume-cancelled", id: "T-1" }), kind, []), /is not a verb/, kind);
  }
});
