// Les sous-tâches dont la PR est fusionnée (conflits et rafraîchissement, tâche 3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergedOf, mergedText } from "../cli/lib/orchestrator/merged.ts";
import type { Comment } from "../cli/lib/tickets/model.ts";

const c = (author: string, text: string, kind: Comment["kind"] = "note"): Comment =>
  ({ id: "000001", ticket: "T-1", author, kind, subtask: null, at: "2026-11-30T10:00:00Z", text, gesture: null, by: null });

test("mergedOf reads the orchestrator's merged lines, two of them, and ignores one written by another author", () => {
  const comments = [c("orchestrator", mergedText(["T-1.1"])), c("orchestrator", "[forge pr] merged: T-1.2 T-1.3\n"), c("pilot", "[forge pr] merged: T-1.4\n")];
  assert.deepEqual([...mergedOf(comments)].sort(), ["T-1.1", "T-1.2", "T-1.3"]);
  assert.equal(mergedText(["T-1.1", "T-1.2"]), "[forge pr] merged: T-1.1 T-1.2\n");
});
