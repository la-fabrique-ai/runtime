// T-141.2 : une section qui ne porte que le mot convenu n'est pas reprise dans le compte rendu de relecture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { assembleReview, interimStopOf, interimText } from "../src/ticket/review.ts";
import type { Comment, Subtask } from "../src/ticket/model.ts";

const note = (subtask: string, text: string): Comment =>
  ({ id: "c1", ticket: "T-9", author: "agent-executor-1", kind: "note", subtask, at: "", text: `[forge report] ${subtask}\n\n${text}` }) as Comment;
const assemble = (text: string) => assembleReview({ ticket: "T-9", subtasks: [{ id: "T-9.1", status: "done" } as Subtask], comments: [note("T-9.1", text)], qa: null, notes: [] });

test("a section holding only the agreed word is not taken into the review report", () => {
  const out = assemble("## Needs your attention\nNothing.\n\n## What was done\nDid it.\n\n## What was verified\nNothing.\n");
  assert.ok(out.includes("Did it."));
  assert.ok(!out.includes("T-9.1: Nothing") && !out.includes("### T-9.1\n\nNothing."));
  assert.ok(!out.includes("none of the sections"), "a report with the three titles is not read whole");
});

test("a lost stop is read back as a closed code, a made-up one is not", () => {
  const ok = [{ ...note("T-9.1", ""), text: interimText("T-9.1", "mid", "git-failed") }];
  assert.deepEqual(interimStopOf(ok, "T-9.1"), { text: "mid", lost: "git-failed" });
  const forged = [{ ...note("T-9.1", ""), text: "[forge interim] T-9.1\n[forge lost] rm -rf\n\nmid" }];
  assert.equal(interimStopOf(forged, "T-9.1")?.lost, null);
});
