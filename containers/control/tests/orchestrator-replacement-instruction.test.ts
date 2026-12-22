import { test } from "node:test";
import assert from "node:assert/strict";
import type { Subtask, Ticket } from "../../../shared/src/ticket/model.ts";
import { INSTRUCTION_MAX } from "../../../shared/src/container-api/missions.ts";
import { qaCandidates } from "../src/orchestrator/rule.ts";
import { replacementQaInstruction, type HandedBranch } from "../src/orchestrator/instruction.ts";

const ticket: Ticket = {
  id: "T-1", title: "Title", description: "Desc", status: "qa", priority: 2, repositories: [{ name: "web", base: "main" }],
  updatedAt: "2026-12-03T10:00:00.000Z", gesture: null, createdBy: null,
};
const sub: Subtask = {
  id: "T-1.1", ticket: "T-1", repository: "web", position: 1, rank: 1, status: "done", kind: "implementation", fixes: null,
  reason: null, branch: null, pr: null, title: null, text: "text",
};

// Un bug arrivé : la liste n'était bornée que par élément, la mission dépassait INSTRUCTION_MAX et l'hôte la refusait à chaque tour.
test("replacementQaInstruction : une grosse liste de commits changés est coupée, la mission reste sous la limite", () => {
  const [q] = qaCandidates([{ ticket, subtasks: [sub] }]).candidates;
  const files = Array.from({ length: 60 }, (_, i) => `${"d/".repeat(30)}file-${i}.ts`);
  const changed = Array.from({ length: 40 }, (_, i) => ({ change: "changed", old: "a".repeat(40), new: "b".repeat(40), subject: `s${i}`, files }));
  const handed: HandedBranch[] = Array.from({ length: 3 }, (_, i) => ({ branch: `agent/T-1.${i + 1}`, identical: 0, after: 40, cut: false, shared: files, changed }));
  const text = replacementQaInstruction(q!, { handed, files: { spec: null, answers: null, split: null }, ships: [] });
  assert.ok(Buffer.byteLength(text, "utf8") <= INSTRUCTION_MAX, String(Buffer.byteLength(text, "utf8")));
  assert.ok(text.includes("[cut: the rest of the list does not fit here"));
  assert.ok(text.includes("## What to do, and nothing more"));
});
