// Les passages de QA relus dans les verdicts (#240, relecture de la #241).
import { test } from "node:test";
import assert from "node:assert/strict";
import { heldReason, qaPasses, verdictText } from "../cli/lib/orchestrator/verdicts.ts";
import type { Comment, Ticket } from "../cli/lib/tickets/model.ts";

const note = (text: string): Comment => ({ id: "000001", ticket: "WEB-1", author: "orchestrator", kind: "note", subtask: null, at: "2026-12-02T10:00:00Z", text, gesture: null, by: null });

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

// Le complément de la relecture (points 4 et 5) : reportId et heldReason.
const report = (id: string, at = "2026-12-02T09:59:00Z"): Comment => ({ id, ticket: "WEB-1", author: "agent-executor-1", kind: "qa-report", subtask: null, at, text: "ran it", gesture: null, by: null });

test("each QA pass names the qa-report of the same pass, written in the verdict", () => {
  const text = verdictText(4, { verdict: "ok", defects: [], ran: [] }, "to human review", 2, "WEB-1.2", [], "000007");
  const [p] = qaPasses([report("000003"), report("000007"), note(text)]);
  assert.equal(p.reportId, "000007");
});

test("an older verdict takes the last qa-report since the previous verdict, or null", () => {
  const old = (ev: number) => ({ ...note(`[forge qa] ko event ${ev}: fixes\nSub-tasks done when decided: 1.\n`), id: `00010${ev}` });
  const passes = qaPasses([report("000001"), old(1), old(2), report("000004"), old(3)]);
  assert.deepEqual(passes.map((p) => p.reportId), ["000001", null, "000004"]);
});

test("heldReason: two kos in a row, a ko without a named defect, null otherwise", () => {
  const held = { id: "WEB-1", status: "human-review" } as unknown as Ticket;
  const second = verdictText(5, { verdict: "ko", defects: [{ subtask: "WEB-1.1", text: "x" }], ran: [] }, "held for the human", 2);
  const none = verdictText(6, { verdict: "ko", defects: [], ran: [] }, "held for the human", 2);
  const ok = verdictText(7, { verdict: "ok", defects: [], ran: [] }, "to human review", 2);
  assert.deepEqual([heldReason(held, [note(second)]), heldReason(held, [note(none)]), heldReason(held, [note(ok)]),
    heldReason({ ...held, status: "dev" } as Ticket, [note(none)])], ["two-kos", "no-defect", null, null]);
});
