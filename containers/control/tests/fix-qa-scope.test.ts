// T-148 : la portée d'une QA après un correctif ne vient que de l'hôte (la pile notée au départ de la QA d'avant, comparée aux
// commits d'après) ; chaque doute donne la QA entière, avec sa raison. Règle 1 (la portée ne vient que de l'hôte), règle 3
// (la machine à états de la QA) et règle 7 (la comparaison après un correctif, avec une branche du dessus rejouée).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixScopeOf, stackNoteText, DELTA_MAX_COMMITS, DELTA_MAX_FILES, type FixScopeInput } from "../src/orchestrator/fix-qa-scope.ts";
import { verdictText } from "../../../shared/src/ticket/verdicts.ts";
import type { Comment, Run } from "../../../shared/src/ticket/model.ts";
import type { StackComparison } from "../../../shared/src/ticket/stack-comparison.ts";

const sha = (c: string) => c.repeat(40);
const [BASE, TIP1, TIP2, NEW1] = [sha("a"), sha("b"), sha("c"), sha("d")];
let n = 0;
const at = (m: number) => `2026-12-21T10:${String(m).padStart(2, "0")}:00Z`;
const note = (text: string, m: number, subtask: string | null = null): Comment =>
  ({ id: String(++n).padStart(6, "0"), ticket: "T-1", author: "orchestrator", kind: "note", subtask, at: at(m), text, gesture: null, by: null });
const stack = [{ subtask: "T-1.1", branch: "agent/T-1.1" }, { subtask: "T-1.2", branch: "agent/T-1.2" }];
const started = (m = 1) => note(stackNoteText(stack, [{ branch: "agent/T-1.1", builtOn: BASE, tip: TIP1 }, { branch: "agent/T-1.2", builtOn: TIP1, tip: TIP2 }])!, m);
const verdict = (m = 5, commit: string | null = TIP2): Comment =>
  note(verdictText(1, { verdict: "ko", defects: [{ subtask: null, text: "x" }], ran: [], ...(commit === null ? {} : { review: { commit, findings: [], notRead: [], deduced: [] } }) }, "fixes", 2), m);
const run = (subtask: string, m: number, kind: Run["kind"] = "dev"): Run =>
  ({ id: `r${++n}`, ticket: "T-1", subtask, executor: "e", kind, startedAt: at(m), endedAt: null, outcome: null });
const subtasks = [
  { id: "T-1.1", kind: "implementation" as const, fixes: null }, { id: "T-1.2", kind: "implementation" as const, fixes: null },
  { id: "T-1.3", kind: "fix" as const, fixes: "T-1.1" },
];
const known = (changed: StackComparison extends infer K ? (K extends { kind: "known" } ? K["changed"] : never) : never = [], reread: { old: string; new: string; subject: string; files: string[] }[] = []): StackComparison =>
  ({ kind: "known", before: 1, after: 1 + changed.length, identical: 1, changed, reread, shared: [] });
const added = (files = ["src/a.ts"]) => ({ change: "added" as const, old: null, new: NEW1, subject: "fix: a", files });
const input = (over: Partial<FixScopeInput> & { compare?: FixScopeInput["compare"] } = {}): FixScopeInput => ({
  comments: [started(), verdict()], runs: [run("T-1.3", 8)], subtasks, stack,
  compare: async (b) => (b === "agent/T-1.1" ? known([added()]) : known()), ...over,
});

test("after a fix the scope is the delta, compared with the stack noted at the start of the last QA", async () => {
  const seen: { b: string; base: string; tip: string }[] = [];
  const s = await fixScopeOf(input({ compare: async (b, before) => { seen.push({ b, base: before.oldBase, tip: before.oldTip }); return b === "agent/T-1.1" ? known([added()]) : known(); } }));
  assert.equal(s.kind, "fix");
  assert.deepEqual(seen, [{ b: "agent/T-1.1", base: BASE, tip: TIP1 }, { b: "agent/T-1.2", base: TIP1, tip: TIP2 }]);
  if (s.kind === "fix") assert.equal(s.since, TIP2);
});

test("a branch above the fixed one, replayed by the program, stays in the delta with its own comparison", async () => {
  const replay = note(`[forge replay] agent/T-1.2 replayed by the program on agent/T-1.1 (1 commit, x to y), without an agent, then QA again.\nBefore: ${TIP1} ${TIP2}`, 9, "T-1.2");
  const flags: Record<string, boolean | undefined> = {};
  const s = await fixScopeOf(input({
    comments: [started(), verdict(), replay],
    compare: async (b, before) => { flags[b] = before.byProgram; return b === "agent/T-1.1" ? known([added()]) : known([], [{ old: TIP2, new: NEW1, subject: "x", files: ["src/b.ts"] }]); },
  }));
  assert.equal(s.kind, "fix");
  assert.deepEqual(flags, { "agent/T-1.1": undefined, "agent/T-1.2": true });
});

test("not a fix: no verdict, or no fix since it, leaves the path of before", async () => {
  assert.equal((await fixScopeOf(input({ comments: [started()] }))).kind, "not-a-fix");
  assert.equal((await fixScopeOf(input({ runs: [run("T-1.3", 3)] }))).kind, "not-a-fix");
  assert.equal((await fixScopeOf(input({ runs: [run("T-1.3", 8, "rebase")] }))).kind, "not-a-fix");
});

const why = async (over: Partial<FixScopeInput>): Promise<string> => {
  const s = await fixScopeOf(input(over));
  assert.equal(s.kind, "full", JSON.stringify(s));
  return s.kind === "full" ? s.why : "";
};

test("every doubt is the full QA, with its reason", async () => {
  assert.match(await why({ comments: [verdict()] }), /no stack was noted/);
  assert.match(await why({ comments: [note("[forge qa] stack at start\nStack: nonsense", 1), verdict()] }), /cannot be read/);
  assert.match(await why({ stack: [stack[0]!] }), /not the one the last QA covered/);
  assert.match(await why({ comments: [started(), verdict(5, NEW1)] }), /another commit/);
  assert.match(await why({ runs: [run("T-1.3", 8), run("T-1.2", 9)] }), /developed again/);
  assert.match(await why({ compare: async () => ({ kind: "unknown", reason: "gone" }) }), /could not establish/);
  assert.match(await why({ compare: async () => { throw new Error("down"); } }), /could not compare/);
  assert.match(await why({ compare: async () => known() }), /no changed commit/);
});

test("a branch rewritten without a noted replacement, or changed by nobody, is the full QA", async () => {
  const removed = { change: "removed" as const, old: TIP1, new: null, subject: "old", files: ["src/a.ts"] };
  assert.match(await why({ compare: async (b) => (b === "agent/T-1.1" ? known([added(), removed]) : known()) }), /rewritten/);
  assert.match(await why({ compare: async (b) => (b === "agent/T-1.2" ? known([added()]) : known([added()])) }), /neither a fix nor a replacement/);
});

test("a delta past the bound is the full QA", async () => {
  const many = Array.from({ length: DELTA_MAX_COMMITS + 1 }, () => added());
  assert.match(await why({ compare: async (b) => (b === "agent/T-1.1" ? known(many) : known()) }), /commits changed/);
  const files = Array.from({ length: DELTA_MAX_FILES + 1 }, (_, i) => `f${i}.ts`);
  assert.match(await why({ compare: async (b) => (b === "agent/T-1.1" ? known([added(files)]) : known()) }), /files changed/);
});

test("the note of the stack is written only when the host gives every base and tip", () => {
  assert.equal(stackNoteText(stack, [{ branch: "agent/T-1.1", builtOn: BASE, tip: TIP1 }, { branch: "agent/T-1.2", builtOn: null, tip: TIP2 }]), null);
  assert.equal(stackNoteText(stack, [{ branch: "agent/T-1.1", builtOn: BASE }, { branch: "agent/T-1.2", builtOn: TIP1, tip: TIP2 }]), null);
});
