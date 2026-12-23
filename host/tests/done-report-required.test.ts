import { test } from "node:test";
import assert from "node:assert/strict";
import { CodedRefusal, parseMissionRequest, REPORT_REQUIRED, requireReport } from "../src/container-api/missions.ts";
import type { MissionKind } from "../../shared/src/container-api/missions.ts";

// T-141 : `done` d'un développement, d'un correctif et d'un replacement porte un compte rendu ; un refus a un code
// que l'orchestrateur et l'agent reconnaissent sans lire la phrase (contrat), et la barrière ne touche que ces genres.
const done = (report: string | null) => ({ op: "done", report });

test("un développement, un correctif et un replacement sans compte rendu : refus codé", () => {
  // Un correctif est une mission `dev` sur la branche d'une autre sous-tâche : même genre pour l'hôte.
  for (const kind of ["dev", "rebase"] as MissionKind[]) {
    assert.throws(() => requireReport(kind, done(null)), (e) => e instanceof CodedRefusal && e.code === REPORT_REQUIRED && /--report-file/.test(e.message));
    requireReport(kind, done("## What was done\nx"));
  }
});

test("la QA, l'examen, la consolidation, `ask` et `no-object` ne sont pas atteints", () => {
  for (const kind of ["qa", "recheck", "consolidate"] as MissionKind[]) requireReport(kind, done(null));
  for (const op of ["ask", "no-object", "interim"]) requireReport("dev", { op });
});

test("un compte rendu qui porte un secret est refusé comme avant, vide il reste absent", () => {
  const secret = "s3cr3t-token-value-123456";
  assert.throws(() => parseMissionRequest(JSON.stringify({ op: "done", report: `token ${secret}` }), "executor", [secret]), (e: Error) => /secret/.test(e.message) && !e.message.includes(secret));
  assert.deepEqual(parseMissionRequest(JSON.stringify({ op: "done", report: "  " }), "executor", []), { op: "done", report: null, qa: null });
});
