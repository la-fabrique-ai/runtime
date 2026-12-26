import { test } from "node:test";
import assert from "node:assert/strict";
import type { Subtask, Ticket } from "../../../shared/src/ticket/model.ts";
import { activeSubtask, branchOf, candidates, missionBase, qaCandidates, RuleError } from "../src/orchestrator/rule.ts";
import { stackOf } from "../../../shared/src/ticket/model.ts";
import { devInstruction, missionFiles, MISSION_FILE_MAX, qaInstruction, rebaseInstruction } from "../src/orchestrator/instruction.ts";
import type { Request } from "../../../shared/src/ticket/model.ts";

const none = { answered: [] as Request[], files: { spec: null, answers: null, split: null } };

const ticket = (id: string, priority: Ticket["priority"] = 2, base = "main"): Ticket => ({
  id,
  title: `Title ${id}`,
  description: "Desc",
  status: "dev",
  priority,
  repositories: [{ name: "web", base }],
  updatedAt: "2026-12-03T10:00:00.000Z",
  gesture: null,
  createdBy: null,
});
const sub = (t: string, n: number, over: Partial<Subtask> = {}): Subtask => ({
  id: `${t}.${n}`,
  ticket: t,
  repository: "web",
  position: n,
  rank: n,
  status: "ready",
  kind: "implementation",
  fixes: null,
  reason: null,
  branch: null,
  pr: null,
  title: null,
  text: `text ${n}`,
  ...over,
});

test("activeSubtask saute done et prend le rang le plus bas, même en désordre", () => {
  const list = [sub("T-1", 3), sub("T-1", 2), sub("T-1", 1, { status: "done" })];
  assert.equal(activeSubtask(list)?.id, "T-1.2");
  assert.equal(activeSubtask([sub("T-1", 1, { status: "done" })]), null);
});

test("missionBase", () => {
  const t = ticket("T-1");
  const subs = [sub("T-1", 1), sub("T-1", 2)];
  assert.equal(missionBase(t, subs, subs[0]), "origin/main");
  // T-1.2 se pose sur T-1.1 finie ; pas finie, c'est une faute du ticket (#190, point 13).
  assert.equal(missionBase(t, [sub("T-1", 1, { status: "done" }), subs[1]], subs[1]), "agent/T-1.1");
  assert.throws(() => missionBase(t, subs, subs[1]), /T-1\.1 is not done/);
  assert.throws(() => missionBase(ticket("T-1", 2, "stack:T-2"), subs, subs[0]), RuleError);
  // Nothing live below (a gap, or every one below cancelled): the ticket's base.
  assert.equal(missionBase(t, [subs[1]], subs[1]), "origin/main");
  assert.throws(() => missionBase({ ...t, repositories: [] }, subs, subs[0]), RuleError);
});

test("candidates : ordre, in-dev, held, problème sans perdre les autres", () => {
  const a = ticket("T-1", 1);
  const b = ticket("T-2", 3);
  const c = ticket("T-3", 2);
  const d = ticket("T-4", 2, "stack:T-9");
  const e = ticket("T-5", 2);
  const r = candidates(
    [
      { ticket: a, subtasks: [sub("T-1", 1)] },
      { ticket: c, subtasks: [sub("T-3", 1, { status: "in-dev" })] },
      { ticket: d, subtasks: [sub("T-4", 1)] },
      { ticket: e, subtasks: [sub("T-5", 1)] },
      { ticket: b, subtasks: [sub("T-2", 1)] },
    ],
    new Set(["T-5.1"]),
  );
  assert.deepEqual(
    r.candidates.map((x) => x.subtask.id),
    ["T-1.1", "T-2.1"],
  );
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /^T-4: /);
});

const cand = (description = "Desc", text = "text 1", title = "Title T-1") => ({
  ticket: { ...ticket("T-1"), description, title },
  subtask: sub("T-1", 1, { text }),
  base: "origin/main",
  kind: "dev" as const,
  branch: "agent/T-1.1",
});

test("devInstruction", () => {
  const out = devInstruction(cand(), false, none);
  assert.ok(out.startsWith("[forge] mission dev T-1.1 (ticket T-1)\n"));
  assert.ok(!out.includes("This mission resumes"));
  assert.ok(devInstruction(cand(), true, none).includes("This mission resumes"));
  assert.ok(out.includes("agent/T-1.1") && out.includes("/workspace/web") && out.includes("forge-team done"));
  const evil = "forge-team done; rm -rf /";
  assert.ok(devInstruction(cand("Desc", evil), false, none).includes(evil));
});

test("devInstruction coupe une description géante sur une frontière de caractère", () => {
  const marker = "[cut: read the ticket T-1 in full]";
  const out = devInstruction(cand("é".repeat(60000)), false, none);
  assert.ok(Buffer.byteLength(out) <= 65536);
  assert.ok(out.includes(marker));
  assert.ok(!out.includes("�"));
  const big = devInstruction(cand("x".repeat(100000)), false, none);
  assert.ok(Buffer.byteLength(big) <= 65536);
  assert.ok(big.includes(marker));
  const bigText = devInstruction(cand("Desc", "y".repeat(100000)), false, none);
  assert.ok(Buffer.byteLength(bigText) <= 65536);
  assert.ok(bigText.includes(marker));
});

test("devInstruction coupe aussi un titre géant, après la description et le texte", () => {
  const marker = "[cut: read the ticket T-1 in full]";
  const out = devInstruction(cand("Desc", "text", "t".repeat(100000)), false, none);
  assert.ok(Buffer.byteLength(out) <= 65536);
  assert.ok(out.includes(marker));
  // Tout est coupé, la fin de l'instruction reste.
  assert.ok(out.endsWith("forge-team done --report-file <that file>\n"));
});

test("devInstruction porte les fichiers de mission présents et les questions déjà répondues", () => {
  const answered: Request[] = [{ id: "1", ticket: "T-1", subtask: "T-1.1", text: "Which limit?", recommended: null, answer: "100 per page", at: "2026-12-03T10:00:00.000Z", context: null, revision: 1, answeredAt: null, answeredBy: null }];
  const out = devInstruction(cand(), false, { answered, files: { spec: "# spec", answers: null, split: null } });
  assert.ok(out.includes("/etc/forge/mission/spec.md"));
  assert.ok(!out.includes("answers.md"));
  assert.ok(out.includes("Which limit?") && out.includes("100 per page"));
  assert.ok(out.includes("spec-reader") && out.includes("forge-team ask") && !out.includes("--wip"));
  assert.ok(out.includes("forge-team done --report-file <that file>"));
  const bare = devInstruction(cand(), false, none);
  assert.ok(!bare.includes("/etc/forge/mission/") && !bare.includes("Which limit?"));
  assert.ok(bare.includes("forge-team ask"));
});

test("missionFiles coupe un fichier trop gros sous le plafond, avec le marqueur", () => {
  const f = missionFiles({ spec: "s".repeat(300_000), answers: "a", split: null });
  assert.ok(Buffer.byteLength(f.spec!) <= MISSION_FILE_MAX);
  assert.ok(f.spec!.endsWith("\n[cut: this copy is partial]"));
  assert.equal(f.answers, "a");
  assert.equal(f.split, null);
});

test("candidates : un ticket qui attend l'humain ne donne aucun candidat", () => {
  const a = ticket("T-1");
  const b = ticket("T-2");
  const r = candidates([{ ticket: a, subtasks: [sub("T-1", 1)] }, { ticket: b, subtasks: [sub("T-2", 1)] }], new Set(), new Set(["T-1"]));
  assert.deepEqual(r.candidates.map((c) => c.subtask.id), ["T-2.1"]);
});

// A (position 1), B (position 2) et F, un correctif de A (position 1, rang 3).
const stacked = () => {
  const a = sub("T-1", 1, { status: "done" });
  const b = sub("T-1", 2, { status: "done" });
  const f = sub("T-1", 3, { position: 1, kind: "fix", fixes: "T-1.1" });
  return { a, b, f, list: [a, b, f] };
};

test("un correctif travaille sur la branche de la sous-tâche qu'il corrige, et la base au-dessus reste la sienne", () => {
  const t = ticket("T-1");
  const { a, b, f, list } = stacked();
  assert.deepEqual(stackOf(list, "web").map((s) => s.id), ["T-1.1", "T-1.2"]);
  assert.equal(missionBase(t, list, b), "agent/T-1.1");
  assert.equal(branchOf(list, f), "agent/T-1.1");
  assert.equal(missionBase(t, list, f), "origin/main");
  assert.equal(branchOf(list, a), "agent/T-1.1");
  assert.throws(() => branchOf(list, { ...f, fixes: "T-1.9" }), RuleError);
  const r = candidates([{ ticket: t, subtasks: list }], new Set());
  assert.deepEqual(r.candidates.map((c) => [c.subtask.id, c.kind, c.branch, c.base]), [["T-1.3", "dev", "agent/T-1.1", "origin/main"]]);
});

test("une sous-tâche ready de raison rebase donne un candidat de genre rebase", () => {
  const t = ticket("T-1");
  const list = [sub("T-1", 1, { status: "done" }), sub("T-1", 2, { reason: "rebase" })];
  const [c] = candidates([{ ticket: t, subtasks: list }], new Set()).candidates;
  assert.deepEqual([c.kind, c.branch, c.base], ["rebase", "agent/T-1.2", "agent/T-1.1"]);
});

test("qaCandidates : la pile de bas en haut, rien pour un ticket pas fini, un problème pour deux dépôts", () => {
  const { list } = stacked();
  const done = list.map((s) => ({ ...s, status: "done" as const }));
  const two = { ...ticket("T-3"), repositories: [{ name: "web", base: "main" }, { name: "api", base: "main" }] };
  const r = qaCandidates([
    { ticket: ticket("T-1"), subtasks: done },
    { ticket: ticket("T-2"), subtasks: [sub("T-2", 1, { status: "done" }), sub("T-2", 2)] },
    { ticket: two, subtasks: [sub("T-3", 1, { status: "done" })] },
  ]);
  assert.equal(r.candidates.length, 1);
  const [q] = r.candidates;
  assert.equal(q.top.id, "T-1.2");
  assert.equal(q.base, "agent/T-1.1");
  assert.deepEqual(q.stack, [
    { repository: "web", branch: "agent/T-1.1", base: "origin/main", top: "agent/T-1.2" },
    { repository: "web", branch: "agent/T-1.2", base: "agent/T-1.1", top: null },
  ]);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0]!, /^T-3: several repositories/);
});

test("qaCandidates : la première branche d'un ticket qui part d'un autre porte le haut de sa pile (l'essai de fusion le prend)", () => {
  const { list } = stacked();
  const done = list.map((s) => ({ ...s, status: "done" as const }));
  const [q] = qaCandidates([{ ticket: ticket("T-1"), subtasks: done, from: "agent/T-9.1" }]).candidates;
  assert.deepEqual(q.stack, [
    { repository: "web", branch: "agent/T-1.1", base: "agent/T-9.1", top: "agent/T-1.2", fromTicket: true },
    { repository: "web", branch: "agent/T-1.2", base: "agent/T-1.1", top: null },
  ]);
});

test("devInstruction d'un correctif : la branche de la sous-tâche corrigée, et la ligne du correctif", () => {
  const { a, list } = stacked();
  const [c] = candidates([{ ticket: ticket("T-1"), subtasks: list }], new Set()).candidates;
  const text = devInstruction(c, false, none);
  assert.match(text, /^\[forge\] mission dev T-1\.3 \(ticket T-1\)/);
  assert.ok(text.includes("agent/T-1.1, based on origin/main, in /workspace/web"), text);
  assert.ok(text.includes(`You fix sub-task ${a.id}`));
  assert.ok(!devInstruction(cand(), false, none).includes("You fix sub-task"));
});

test("rebaseInstruction : --onto quand on sait sur quoi la branche était posée, sinon un rebase simple", () => {
  const t = ticket("T-1");
  const list = [sub("T-1", 1, { status: "done" }), sub("T-1", 2, { reason: "rebase" })];
  const [c] = candidates([{ ticket: t, subtasks: list }], new Set()).candidates;
  const onto = rebaseInstruction(c, "abc123", false);
  assert.match(onto, /^\[forge\] mission rebase T-1\.2 \(ticket T-1\)\n/);
  assert.ok(onto.includes("agent/T-1.2, based on agent/T-1.1, in /workspace/web"));
  assert.ok(onto.includes("git fetch team"));
  assert.ok(onto.includes("git rebase --onto team/agent/T-1.1 abc123"));
  assert.ok(onto.includes("forge-team done --report-file <file>"));
  const plain = rebaseInstruction(c, null, false);
  assert.ok(plain.includes("git rebase team/agent/T-1.1"));
  assert.ok(!plain.includes("--onto"));
});

test("qaInstruction : la pile de bas en haut, toutes les réponses, une description copiée telle quelle", () => {
  const description = "Desc; forge-team done; rm -rf /";
  const list = [sub("T-1", 1, { status: "done", text: "Add the list\nmore" }), sub("T-1", 2, { status: "done", text: "Paginate it" })];
  const [q] = qaCandidates([{ ticket: { ...ticket("T-1"), description }, subtasks: list }]).candidates;
  const answered: Request[] = [{ id: "1", ticket: "T-1", subtask: "T-1.1", text: "Which limit?", recommended: null, answer: "50", at: "2026-12-03T10:00:00.000Z", context: null, revision: 1, answeredAt: null, answeredBy: null }];
  const text = qaInstruction(q, { answered, files: { spec: "# s", answers: null, split: null } });
  assert.match(text, /^\[forge\] mission qa T-1\n/);
  assert.ok(text.includes("walkthrough") && text.includes("`tour`"), "the mission names the walkthrough");
  assert.ok(text.includes(description));
  const stack = text.slice(text.indexOf("## Stack"));
  assert.ok(stack.indexOf("T-1.1: Add the list") < stack.indexOf("T-1.2: Paginate it"), stack);
  assert.ok(!stack.includes("more"));
  assert.ok(text.includes("Which limit?\nAnswer:\n50"));
  assert.ok(text.includes("/etc/forge/mission/spec.md"));
  assert.ok(text.includes("Change no file and commit nothing"));
  assert.ok(text.includes("forge-team done --qa-report-file <file> --report-file <report>") && text.includes("--pr-texts-file"));
});

// Plan c des briefs, tâche 1 : une sous-tâche annulée sort de sa pile.
test("a cancelled sub-task in the middle: the one above stands on the last live one below, the stack skips it", () => {
  const t = ticket("T-1");
  const subs = [sub("T-1", 1, { status: "done" }), sub("T-1", 2, { status: "cancelled" }), sub("T-1", 3)];
  assert.equal(missionBase(t, subs, subs[2]!), "agent/T-1.1");
  assert.deepEqual(stackOf(subs, "web").map((s) => s.id), ["T-1.1", "T-1.3"]);
  assert.equal(activeSubtask(subs)?.id, "T-1.3");
  // The first sub-task cancelled: the next one stands on the ticket's base.
  assert.equal(missionBase(t, [sub("T-1", 1, { status: "cancelled" }), sub("T-1", 2)], sub("T-1", 2)), "origin/main");
});

test("with A and C done and B cancelled, the ticket is a QA candidate whose stack is A, C; every sub-task cancelled: no candidate and a problem", () => {
  const t = ticket("T-1");
  const done = [sub("T-1", 1, { status: "done" }), sub("T-1", 2, { status: "cancelled" }), sub("T-1", 3, { status: "done" })];
  const { candidates: qa } = qaCandidates([{ ticket: t, subtasks: done }]);
  assert.deepEqual(qa[0]!.stack.map((b) => [b.branch, b.base]), [["agent/T-1.1", "origin/main"], ["agent/T-1.3", "agent/T-1.1"]]);
  const all = [sub("T-1", 1, { status: "cancelled" }), sub("T-1", 2, { status: "cancelled" })];
  assert.deepEqual(qaCandidates([{ ticket: t, subtasks: all }]).candidates, []);
  const empty = candidates([{ ticket: t, subtasks: all }], new Set());
  assert.deepEqual([empty.candidates, empty.problems.length], [[], 1]);
  assert.match(empty.problems[0]!, /^T-1: every sub-task is cancelled/);
});

test("a fix of a cancelled sub-task is not handed out and is no problem: it goes with its sub-task (T-48.12)", () => {
  const t = ticket("T-1");
  const subs = [sub("T-1", 1, { status: "done" }), sub("T-1", 2, { status: "cancelled" }),
    sub("T-1", 3, { kind: "fix", fixes: "T-1.2", position: 2, rank: 3 })];
  const r = candidates([{ ticket: t, subtasks: subs }], new Set());
  assert.deepEqual(r.candidates, []);
  assert.deepEqual(r.problems, []);
});

// Conflits et rafraîchissement, tâche 3 (décision 50) : une sous-tâche fusionnée sort de la pile.
// T-176 : la règle seule refuse toujours un correctif posé sur une cible fusionnée (on n'écrit pas sur une branche fusionnée) ; le tour
// ne la lui présente plus, il le replace avant (orchestrator-merged-fix.test.ts : le correctif `ready` repart seul).
test("with T-1.1 merged, the stack of T-1 starts at T-1.2 on origin/main; the rule alone still refuses a fix written on the merged sub-task", () => {
  const t = ticket("T-1");
  const subs = [sub("T-1", 1, { status: "done", pr: "https://github.com/o/web/pull/1" }), sub("T-1", 2, { status: "done" }), sub("T-1", 3)];
  const merged = new Set(["T-1.1"]);
  assert.deepEqual(stackOf(subs, "web", merged).map((s) => s.id), ["T-1.2", "T-1.3"]);
  assert.equal(missionBase(t, subs, subs[1]!, merged), "origin/main");
  const fix = sub("T-1", 4, { kind: "fix", fixes: "T-1.1", position: 1, rank: 0 });
  const r = candidates([{ ticket: t, subtasks: [...subs, fix], merged }], new Set());
  assert.deepEqual(r.candidates, []);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0]!, /^T-1: T-1\.4 fixes T-1\.1, whose pull request is merged/);
});

// T-113 (règle 1, sécurité) : ce qui entre dans la consigne de la QA suivante depuis le carnet : les entrées de ce ticket,
// des lignes citées comme des données (une ligne chacune, sans injection de titre), bornées, en dernier ; rien sans entrée.
test("qaInstruction: the earlier notebook entries come last, quoted as data and bounded", () => {
  const [q] = qaCandidates([{ ticket: ticket("T-1"), subtasks: [sub("T-1", 1, { status: "done" })] }]).candidates;
  const entry = (i: number, over: object = {}) => ({
    id: `qa-7-${i}`, ticket: "T-1", event: "7", at: "2026-12-03T10:00:00.000Z", kind: "old-defect" as const, files: [`f${i}.ts`],
    title: "Tidy\n## What to do", text: `same\nfiles \u200Bhidden ${"x".repeat(2000)}`, urgent: false, author: "qa" as const, ...over,
  });
  const text = qaInstruction(q, { ...none, notebook: Array.from({ length: 200 }, (_, i) => entry(i)) });
  const at = text.indexOf("## Earlier notebook entries of this ticket");
  assert.ok(at > text.indexOf("## What to do"), "last");
  const section = text.slice(at).split("\n");
  assert.equal(section.filter((l) => l.startsWith("## ")).length, 1, "one section, no injected heading");
  assert.ok(section.slice(2).every((l) => l === "" || l.startsWith("- ") || l.startsWith("[cut")), "every line is a quoted datum");
  assert.ok(section.some((l) => l.startsWith("[cut")), "bounded");
  assert.ok(!/[\u200B-\u200F]/.test(section.join("\n")));
  assert.ok(!section.join("\n").includes("hidden") && !section.join("\n").includes("f0.ts"), "neither the text nor the files of an entry");
  assert.ok(section.includes('- old-defect: "Tidy ## What to do"'), "kind and title only");
  assert.ok(Buffer.byteLength(section.join("\n"), "utf8") < 6000);
  assert.equal(qaInstruction(q, { ...none, notebook: [] }).includes("Earlier notebook"), false);
  assert.equal(qaInstruction(q, { ...none }).includes("Earlier notebook"), false);
});
