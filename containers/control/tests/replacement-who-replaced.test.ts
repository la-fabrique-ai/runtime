// T-125 : qui a replacé une branche se lit dans les notes de l'orchestrateur, jamais dans un compte rendu d'agent ; une note
// absente ou ambiguë compte comme un agent. Règle 1 (frontière de sécurité) : ce que `scopeOf` dit à l'hôte (`byProgram`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { scopeOf, startedText, handed } from "../src/orchestrator/replacement-qa.ts";
import { replacementQaInstruction } from "../src/orchestrator/instruction.ts";
import { verdictText } from "../../../shared/src/ticket/verdicts.ts";
import type { Comment } from "../../../shared/src/ticket/model.ts";
import type { StackComparison } from "../../../shared/src/ticket/stack-comparison.ts";

const A = "a".repeat(40), B = "b".repeat(40), C = "c".repeat(40);
let n = 0;
const note = (text: string, subtask: string | null = null): Comment =>
  ({ id: String(++n).padStart(6, "0"), ticket: "T-1", author: "orchestrator", kind: "note", subtask, at: "2026-12-21T10:00:00Z", text, gesture: null, by: null });
const verdict = (): Comment => note(verdictText(1, { verdict: "ok", defects: [], ran: [], review: { commit: A, findings: [], notRead: [], deduced: [] } }, "to human review", 1));
const before = `\nBefore: ${B} ${A}`;
const program = (sub = "T-1.1"): Comment => note(`[forge replay] agent/${sub} replayed by the program on origin/main (1 commit, x to y), without an agent, then QA again.${before}`, sub);
const agent = (sub = "T-1.1"): Comment => note(`[forge rebase] agent/${sub} goes to an agent: conflict (x), on origin/main, then QA again.${before}`, sub);
const stands = (sub = "T-1.1"): Comment => note(`[forge replay] agent/${sub} already stands on origin/main (abc): nothing to replay, then QA again.`, sub);
const known = (): StackComparison => ({ kind: "known", before: 2, after: 2, identical: 1, changed: [], reread: [{ old: A, new: C, subject: "feat: x", files: ["src/a.ts"] }], shared: ["src/a.ts"] });

async function who(comments: Comment[]): Promise<boolean[]> {
  const seen: boolean[] = [];
  const scope = await scopeOf({
    comments: [verdict(), ...comments], runs: [], stack: [{ subtask: "T-1.1", branch: "agent/T-1.1" }],
    compare: async (_b, b) => { seen.push(b.byProgram === true); return known(); },
  });
  assert.equal(scope.kind, "replacement", JSON.stringify(scope));
  return seen;
}

test("only a program note says the program replaced the branch", async () => {
  assert.deepEqual(await who([program()]), [true]);
});

test("an agent note, a note that does not say by whom, or a mix, counts as an agent", async () => {
  assert.deepEqual(await who([agent()]), [false]);
  assert.deepEqual(await who([program(), agent()]), [false]);
  assert.deepEqual(await who([agent(), program()]), [false]);
  assert.deepEqual(await who([program(), stands()]), [false]);
});

test("the mission and the start note tell who replaced the branch, and never call an agent's branch replayed identically", () => {
  const mk = (byProgram: boolean) => ({ kind: "replacement" as const, branches: [{ subtask: "T-1.1", branch: "agent/T-1.1", comparison: known() as Extract<StackComparison, { kind: "known" }>, byProgram }] });
  assert.match(startedText("T-1", mk(true)), /replaced by the program; 1 of 2 commits replayed identically, 0 changed, 1 to re-read/);
  const text = startedText("T-1", mk(false));
  assert.match(text, /replaced by an agent; 1 of 2 commits proven identical by their content/);
  assert.ok(!text.includes("replayed identically"), text);
  const q = { ticket: { id: "T-1", title: "t" }, subtasks: [{ id: "T-1.1", text: "x" }], top: { repository: "r" } } as never;
  const m = replacementQaInstruction(q, { handed: handed(mk(false)), files: { spec: null, answers: null, split: null }, ships: [] });
  assert.match(m, /replaced by an agent\. 1 of 2 commits proven identical/);
  assert.match(m, /to re-read, in these files only: .*"feat: x"/);
});
