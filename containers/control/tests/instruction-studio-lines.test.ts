// Décision D9 du format d'échange (spec 2026-12-25-studio-exchange-format-design.md), règle 2 : la consigne d'un
// exécuteur ne change pas. Ce que le Studio dit d'une tâche (sa clé, son sprint, son rang, son état là-bas) est
// pour le Pilote seul : une mission d'un ticket qui en vient est, à l'octet, celle du même ticket sans ces lignes.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Subtask, Ticket } from "../../../shared/src/ticket/model.ts";
import { qaCandidates } from "../src/orchestrator/rule.ts";
import { devInstruction, qaInstruction, rebaseInstruction } from "../src/orchestrator/instruction.ts";

const plain: Ticket = {
  id: "T-1", title: "Paginate", description: "Twenty rows a page.", status: "dev", priority: 2, repositories: [{ name: "web", base: "main" }],
  updatedAt: "2026-12-25T10:00:00.000Z", gesture: null, createdBy: null,
};
const fromStudio: Ticket = {
  ...plain, sprint: { name: "Sprint 12", state: "active" }, rank: "0|hzzzzz:",
  studio: { key: "PLAN-14", title: "Paginer la liste", priority: 4, status: { name: "En cours", category: "in_progress" } },
};
const sub: Subtask = {
  id: "T-1.1", ticket: "T-1", repository: "web", position: 1, rank: 1, status: "done", kind: "implementation", fixes: null,
  reason: null, branch: "agent/T-1.1", pr: null, title: "The list", text: "Do it.",
};
const files = { spec: "# Spec\n", answers: null, split: null };

test("the executor's instructions are the same, byte for byte, whether or not the ticket carries what the Studio says of it", () => {
  const texts = (ticket: Ticket): string[] => {
    const c = { ticket, subtask: sub, base: "origin/main", kind: "dev" as const, branch: "agent/T-1.1" };
    const [q] = qaCandidates([{ ticket: { ...ticket, status: "qa" }, subtasks: [sub] }]).candidates;
    return [
      devInstruction(c, false, { answered: [], files }),
      rebaseInstruction({ ...c, kind: "rebase" }, null, false),
      qaInstruction(q!, { answered: [], files }),
    ];
  };
  const mine = texts(plain);
  assert.deepEqual(texts(fromStudio), mine);
  // Et ce qu'elle dit du ticket reste la copie du runtime.
  assert.ok(mine[0]!.includes("## Ticket\nPaginate\n\nTwenty rows a page.\n"));
  for (const text of texts(fromStudio)) for (const word of ["PLAN-14", "Sprint 12", "Paginer la liste", "0|hzzzzz:"]) assert.ok(!text.includes(word), word);
});
