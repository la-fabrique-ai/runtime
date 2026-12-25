import { test } from "node:test";
import assert from "node:assert/strict";
import { TELL_PILOT_MS } from "../src/container-api/missions.ts";

// Contrat entre l'hôte et l'orchestrateur : l'attente d'un `tell` vers le Pilote (la ligne de demande de dépôt) est sous les 30 s de
// l'orchestrateur. Les autres lignes de forge n'attendent plus rien : elles entrent dans la file des lignes (T-161.3).
test("the host's wait for the Pilot is under the orchestrator's 30 s", () => {
  assert.ok(TELL_PILOT_MS < 30_000);
});
