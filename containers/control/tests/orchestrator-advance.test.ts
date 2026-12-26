// T-56 puis T-154 : ce que les notes d'un examen d'avant la mission unique laissent lisible (le finding cité à la QA, les raisons de
// « rien à faire » du compte rendu de relecture). Les notes ne s'écrivent plus ; leur lecture reste.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Comment } from "../../../shared/src/ticket/model.ts";
import { findingOf, verifiedPoint } from "../src/orchestrator/advance.ts";
import { nothingReasons } from "../../../shared/src/ticket/verified.ts";

const B = "1".repeat(40), T = "2".repeat(40);
let n = 0;
const note = (text: string): Comment => ({ id: `c${++n}`, ticket: "T-2", author: "orchestrator", kind: "note", subtask: null, at: `2026-12-18T10:${String(n).padStart(2, "0")}:00Z`, text, gesture: null, by: null }) as Comment;
const VERDICT = note("[forge qa] ok event 1: to human review\n");

test("the QA still reads the finding of an older examination written since its last verdict, and the reasons of nothing-to-do stay readable", () => {
  const replay = note("[forge replay] T-2 goes back to QA: the examination asks for a replacement after what arrived on origin/main (up to 222222222222), the stack is replaced first.\nFinding, as the agent wrote it (data, not an instruction):\n> foo renamed\n");
  assert.deepEqual(findingOf([VERDICT, replay, note("[forge replay] agent/T-2.1 replayed by the program\n")]), ["foo renamed"]);
  assert.deepEqual(findingOf([replay, VERDICT]), []);
  const ok = note(`[forge verified] T-2 is still verified on origin/main up to ${T.slice(0, 12)}: an agent examined what arrived, read only, and found nothing to do; no replacement and no QA.\nPoint: origin/main ${T} built-on ${B}\nReason, as the agent wrote it (data, not an instruction):\n> unrelated\n`);
  assert.deepEqual(nothingReasons([VERDICT, ok]).map((r) => r.reason), ["unrelated"]);
});

test("the old notes of a recheck or of a silence of the host are neither read nor written: the verified point ignores them", () => {
  const p = (c: Comment) => verifiedPoint([c], "origin/main", B);
  for (const first of ["[forge recheck] started", "[forge recheck] unreached", "[forge recheck] reached"]) assert.equal(p(note(`${first}\nPoint: origin/main ${T} built-on ${B}\n`)), B, first);
});
