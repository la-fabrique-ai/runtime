// L'étape « prêt » (T-133) : la spec et le plan en cours approuvés, la phase pas `launched`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stageAndState, type StateInput } from "../src/ticket/stage-state.ts";
import { isReady } from "../src/ticket/preparation.ts";
import type { Preparation, Revision } from "../src/ticket/model.ts";

const prep = (phase: Preparation["phase"]): Preparation =>
  ({ ticket: "T-1", phase, at: "2026-12-01T10:00:00Z", openedBy: null, interviewEndedAt: null, pilotReadAt: null, pilotWroteAt: null });
const rev = (file: "spec" | "split", revision: number, approvedAt: string | null): Revision =>
  ({ ticket: "T-1", file, revision, at: "2026-12-01T09:00:00Z", note: "", text: file === "spec" ? "s" : null, items: file === "split" ? [] : null, approvedAt, approvedBy: approvedAt === null ? null : "Ada" }) as Revision;
const input = (phase: Preparation["phase"], revisions: Revision[]): StateInput => ({
  status: "spec", prep: prep(phase), held: false, requests: [], revisions, comments: [], refusedFixes: 0, problems: [],
  dependsOn: [], retained: false, subtasks: [], paused: [], ready: 0, working: 0,
});
const APPROVED = "2026-12-02T10:00:00Z";

test("spec and plan approved, phase not launched: ready, to you, reason launch, since the plan's approval", () => {
  const r = stageAndState(input("split-review", [rev("spec", 1, APPROVED), rev("split", 1, APPROVED)]));
  assert.deepEqual(r, { stage: "ready", state: "you", reason: { code: "launch" }, since: APPROVED });
});

test("a plan or a spec in progress not approved is not ready: the plan stage waits for its approval", () => {
  assert.equal(stageAndState(input("split-review", [rev("spec", 1, APPROVED), rev("split", 1, null)])).reason?.code, "split-approval");
  // Le plan v1 approuvé, la spec v2 en cours : la dernière version de la spec n'est pas approuvée.
  assert.equal(isReady(prep("split-review"), [rev("spec", 1, APPROVED), rev("spec", 2, null), rev("split", 1, APPROVED)]), false);
  // Une demande de changement ramène la phase en arrière : plus prêt, même si la version gardait son approbation.
  assert.equal(isReady(prep("splitting"), [rev("spec", 1, APPROVED), rev("split", 1, APPROVED)]), false);
  assert.equal(isReady(null, []), false);
});

test("a launched ticket is no longer ready", () => {
  const r = stageAndState({ ...input("launched", [rev("spec", 1, APPROVED), rev("split", 1, APPROVED)]), status: "dev" });
  assert.equal(r.stage, "development");
});
