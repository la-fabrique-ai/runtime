// La sous-tâche de chaque commentaire, relue dans le ticket (#240, lot 2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { commentSubtasks, reportText } from "../cli/lib/orchestrator/comment-subtasks.ts";
import { mergedText } from "../cli/lib/orchestrator/merged.ts";
import { verdictText } from "../cli/lib/orchestrator/verdicts.ts";
import type { Comment } from "../cli/lib/tickets/model.ts";

let n = 0;
const c = (author: string, kind: Comment["kind"], text: string): Comment =>
  ({ id: String(++n).padStart(6, "0"), ticket: "T-1", author, kind, subtask: null, at: "2026-12-02T10:00:00Z", text });
const IDS = new Set(["T-1.1", "T-1.2", "T-1.3"]);

test("each comment names its sub-task from what forge wrote in it, and null for the ticket's own", () => {
  const qaReport = c("agent-executor-1", "qa-report", "All good.");
  const comments = [
    c("agent-executor-1", "note", reportText("T-1.1", "Did x.")),
    qaReport,
    c("orchestrator", "note", verdictText(3, { verdict: "ok", defects: [], ran: [] }, "to human review", 2, "T-1.2", [], qaReport.id)),
    c("orchestrator", "note", "[forge rebase] agent/T-1.1 conflicts with main: rebased, then QA again.\n"),
    c("orchestrator", "note", mergedText(["T-1.1"])),
    c("orchestrator", "note", mergedText(["T-1.1", "T-1.2"])),
    c("peer", "note", "[github c-1]\nFrom octo, on sub-task T-1.2 (https://github.com/o/web/pull/2):\n\nNit."),
    c("peer", "note", "[github c-2]\nFrom octo:\n\nGeneral."),
    c("pilot", "note", "A note from the Pilot."),
    c("agent-executor-1", "note", "An older report, before the marker."),
  ];
  assert.deepEqual(commentSubtasks(comments, IDS), ["T-1.1", "T-1.2", "T-1.2", "T-1.1", "T-1.1", null, "T-1.2", null, null, null]);
});

test("a sub-task the ticket does not have, or a marker in someone else's text, gives null", () => {
  const comments = [
    c("agent-executor-1", "note", reportText("T-9.9", "Elsewhere.")),
    c("pilot", "note", reportText("T-1.1", "The Pilot quoting a marker.")),
    c("peer", "note", "[github c-3]\nFrom octo, on sub-task T-7.1:\n\nGone."),
  ];
  assert.deepEqual(commentSubtasks(comments, IDS), [null, null, null]);
});
