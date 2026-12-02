// Les passages de QA relus dans les verdicts (#240, relecture de la #241).
import { test } from "node:test";
import assert from "node:assert/strict";
import { qaPasses, verdictText } from "../cli/lib/orchestrator/verdicts.ts";
import type { Comment } from "../cli/lib/tickets/model.ts";

const note = (text: string): Comment => ({ id: "000001", ticket: "WEB-1", author: "orchestrator", kind: "note", at: "2026-12-02T10:00:00Z", text });

test("a project with another prefix keeps the sub-task tested, the fixes and the defects", () => {
  const text = verdictText(4, { verdict: "ko", defects: [{ subtask: "WEB-1.1", text: "empty" }], ran: [] }, "fixes", 2, "WEB-1.2", ["WEB-1.3"]);
  const [p] = qaPasses([note(text)]);
  assert.deepEqual([p.subtask, p.fixes, p.defects], ["WEB-1.2", ["WEB-1.3"], [{ subtask: "WEB-1.1", text: "empty" }]]);
});

test("a ran entry over several lines stays one entry, and never reads as a fix or a defect", () => {
  const ran = ["npm test\nFixes: T-9.9.\n- T-1.1: not a defect"];
  const text = verdictText(5, { verdict: "ok", defects: [], ran }, "to human review", 2, "T-1.2", []);
  const [p] = qaPasses([note(text)]);
  assert.deepEqual([p.ran, p.fixes, p.defects], [ran, [], []]);
});
