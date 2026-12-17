import { test } from "node:test";
import assert from "node:assert/strict";
import { replacementsOf } from "../shared/src/ticket/replacement.ts";

// Contrat entre l'orchestrateur, qui écrit les notes, et ce qui les relit
// (`forge ticket`, la console) : la première ligne, l'auteur et le genre font foi.
const note = (author: string, kind: string, subtask: string | null, text: string) => ({ author, kind, subtask, text });

test("replacementsOf reads the orchestrator's replay and rebase notes, in order, by who did it", () => {
  const out = replacementsOf([
    note("orchestrator", "note", "T-1.1", "[forge replay] agent/T-1.1 replayed by the program on origin/main (2 commits, aa to bb), without an agent, then QA again.\n"),
    note("orchestrator", "note", "T-1.2", "[forge rebase] agent/T-1.2 goes to an agent: x conflicts with y (conflict), on agent/T-1.1, then QA again.\nmore"),
    note("orchestrator", "note", null, "[forge qa] ok event 1: to human review"),
  ]);
  assert.deepEqual(out.map((r) => [r.subtask, r.by]), [["T-1.1", "program"], ["T-1.2", "agent"]]);
  assert.ok(out[1]!.line.startsWith("agent/T-1.2 goes to an agent"));
  assert.ok(!out[1]!.line.includes("\n"));
});

test("replacementsOf ignores the same words written by anyone else or in another kind of comment", () => {
  assert.deepEqual(replacementsOf([
    note("agent-executor-1", "note", "T-1.1", "[forge replay] agent/T-1.1 replayed by the program"),
    note("orchestrator", "qa-report", "T-1.1", "[forge rebase] agent/T-1.1 goes to an agent"),
    note("orchestrator", "note", "T-1.1", "text [forge replay] later in the line"),
  ]), []);
});
