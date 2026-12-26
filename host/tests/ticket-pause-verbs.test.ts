// La pause d'un ticket (T-145) est un geste de l'humain : l'API des missions, que parlent le contrôle et un exécuteur,
// n'a aucun verbe qui la pose ou la lève (règle 1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMissionRequest } from "../src/container-api/missions.ts";

test("neither the control nor an executor can pause or resume a ticket", () => {
  for (const kind of ["control", "executor"] as const) {
    for (const op of ["pause-ticket", "resume-ticket", "ticket-pause", "pause", "resume", "ticket.pause", "ticket.resume"]) {
      assert.throws(() => parseMissionRequest(JSON.stringify({ op, id: "T-1" }), kind, []), /is not a verb/, `${kind} ${op}`);
    }
  }
});
