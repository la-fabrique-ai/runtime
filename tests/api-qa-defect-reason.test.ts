// T-143 : la raison d'un défaut dans le rapport de QA, optionnelle, dans une liste fermée que l'hôte applique au `done`
// (règle 2 : un contrat entre deux côtés, un format qu'un autre programme lit).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseQaReport } from "../host/src/container-api/missions.ts";
import { DEFECT_REASONS } from "../shared/src/container-api/missions.ts";

const parse = (v: object) => parseQaReport({ ticket: "T-1", ...v }, "T-1", []);
const defect = (over: Record<string, unknown> = {}) => ({ subtask: "T-1.1", text: "the list is empty", ...over });

test("a defect carries its reason when the report gives one, and none when it does not", () => {
  assert.deepEqual(parse({ verdict: "ko", defects: [defect()] }).defects, [defect()]);
  for (const reason of DEFECT_REASONS) {
    assert.deepEqual(parse({ verdict: "ko", defects: [defect({ reason })] }).defects, [defect({ reason })]);
  }
});

test("a reason outside the closed list is refused, on a defect and on a finding", () => {
  assert.throws(() => parse({ verdict: "ko", defects: [defect({ reason: "annoying" })] }), /qa\.defects\[0\]\.reason must be one of/);
  assert.throws(() => parse({ verdict: "ko", defects: [defect({ reason: 3 })] }), /qa\.defects\[0\]\.reason must be one of/);
  const finding = { subtask: "T-1.1", file: "a.ts", line: 3, text: "it fails", reason: "whatever" };
  const review = { commit: "a".repeat(40), findings: [finding], notRead: [], deduced: [] };
  assert.throws(() => parse({ verdict: "ko", defects: [], review }), /qa\.review\.findings\[0\]\.reason must be one of/);
});

test("a finding keeps its reason, and the defect made from it too", () => {
  const finding = { subtask: "T-1.1", file: "a.ts", line: 3, text: "it fails", reason: "introduced" };
  const review = { commit: "a".repeat(40), findings: [finding], notRead: [], deduced: [] };
  assert.deepEqual(parse({ verdict: "ko", defects: [], review }).review?.findings, [finding]);
});
