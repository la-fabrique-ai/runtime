// T-176 : un défaut reproché à une sous-tâche dont la pull request est fusionnée donne un correctif au sommet de la pile (ou une
// sous-tâche neuve sur la base quand toute la pile est fusionnée), jamais sur une branche fusionnée. Règle 3 (la machine à états de
// la création du correctif et de la reprise d'un ticket arrêté), règle 1 (aucun correctif sur une branche fusionnée, quel que soit
// le chemin), règle 6 (le bug du 25 décembre 2026 : un correctif `ready` à cible fusionnée arrêtait le ticket).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import { live, stackOf, type Ticket } from "../../../shared/src/ticket/model.ts";
import { mergedOf, mergedText } from "../../../shared/src/ticket/merged.ts";
import { originsOf, repairOf } from "../../../shared/src/ticket/fix-origin.ts";
import { addFix, applyReview, reseatMergedFixes } from "../src/orchestrator/fixes.ts";
import { candidates, missionBase } from "../src/orchestrator/rule.ts";
import { fixScopeOf, stackNoteText } from "../src/orchestrator/fix-qa-scope.ts";
import { verdictText } from "../../../shared/src/ticket/verdicts.ts";

// T-1 : T-1.1, T-1.2, T-1.3 dans web, finies ; les ids de `merged` sont fusionnées.
async function setup(merged: string[], extra: { cancel?: string[] } = {}): Promise<{ tickets: Connector; t: Ticket }> {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-merged-fix-")));
  const t = await tickets.createTicket({ title: "t", description: "d", repositories: [{ name: "web", base: "main" }] });
  for (const n of [1, 2, 3]) {
    const s = await tickets.createSubtask({ ticket: t.id, repository: "web", position: n, rank: n, kind: "implementation", title: `Part ${n}`, text: `s${n}` });
    await tickets.setSubtaskStatus({ id: s.id, status: "done" });
  }
  for (const id of extra.cancel ?? []) await tickets.setSubtaskStatus({ id, status: "cancelled" });
  if (merged.length > 0) await tickets.addComment({ ticket: t.id, author: "orchestrator", kind: "note", text: mergedText(merged) });
  return { tickets, t };
}
const mergedNow = async (tickets: Connector, t: Ticket) => mergedOf((await tickets.listComments({ ticket: t.id })).comments);
const DEFECT = "Defects to fix:\n\n1.\n  the list is empty\n";

test("a defect on a merged sub-task becomes a fix on the top of the stack, and its mission says where the defect comes from", async () => {
  const { tickets, t } = await setup(["T-1.1"]);
  const f = await addFix(tickets, t, { fixes: "T-1.1", title: null, text: DEFECT });
  assert.deepEqual([f.kind, f.fixes, f.position, f.status], ["fix", "T-1.3", 3, "ready"]);
  assert.equal(f.title, "Fix of T-1.1: Part 1");
  assert.match(f.text, /^## Where this defect comes from\nThe defect below was found in T-1\.1, whose pull request is merged: the code to correct is already in the base/);
  assert.ok(f.text.includes("on agent/T-1.3"));
  assert.ok(f.text.endsWith(`${DEFECT}`));
  // La marque vient du programme, et dit sur quelle branche le correctif est posé.
  const comments = (await tickets.listComments({ ticket: t.id })).comments;
  assert.deepEqual(repairOf(f, originsOf(comments)), { repairs: "T-1.1", branch: "agent/T-1.3" });
  // Le même défaut relu ne crée rien de plus.
  assert.equal((await addFix(tickets, t, { fixes: "T-1.1", title: null, text: DEFECT })).id, f.id);
  assert.equal((await tickets.listSubtasks({ ticket: t.id })).length, 4);
});

test("the top is the highest live sub-task that is not merged: a cancelled or merged one above it does not count", async () => {
  const { tickets, t } = await setup(["T-1.1", "T-1.3"], { cancel: [] });
  const f = await addFix(tickets, t, { fixes: "T-1.1", title: null, text: DEFECT });
  assert.equal(f.fixes, "T-1.2");
  const c = await setup(["T-1.1"], { cancel: ["T-1.3"] });
  const g = await addFix(c.tickets, c.t, { fixes: "T-1.1", title: null, text: DEFECT });
  assert.equal(g.fixes, "T-1.2");
});

test("every implementation of the stack merged: a new implementation sub-task on the base carries the defect", async () => {
  const { tickets, t } = await setup(["T-1.1", "T-1.2", "T-1.3"]);
  const f = await addFix(tickets, t, { fixes: "T-1.2", title: null, text: DEFECT });
  assert.deepEqual([f.kind, f.fixes, f.position, f.repository], ["implementation", null, 4, "web"]);
  assert.match(f.text, /every implementation sub-task of the stack is merged/i);
  assert.ok(f.text.endsWith(DEFECT));
  const subs = await tickets.listSubtasks({ ticket: t.id });
  const merged = await mergedNow(tickets, t);
  // Sa base est celle du dépôt : sa propre branche, sa propre pull request.
  assert.equal(missionBase(t, subs, f, merged), "origin/main");
  assert.deepEqual(stackOf(subs, "web", merged).map((s) => s.id), [f.id]);
  assert.deepEqual(repairOf(f, originsOf((await tickets.listComments({ ticket: t.id })).comments)), { repairs: "T-1.2", branch: `agent/${f.id}` });
});

test("a target that is not merged, or is cancelled, is handled as before", async () => {
  const { tickets, t } = await setup(["T-1.1"]);
  const plain = await addFix(tickets, t, { fixes: "T-1.2", title: null, text: DEFECT });
  assert.deepEqual([plain.kind, plain.fixes, plain.position], ["fix", "T-1.2", 2]);
  assert.equal(originsOf((await tickets.listComments({ ticket: t.id })).comments).size, 0);
  const c = await setup(["T-1.1"], { cancel: ["T-1.2"] });
  const closed = await addFix(c.tickets, c.t, { fixes: "T-1.2", title: null, text: DEFECT });
  assert.deepEqual([closed.kind, closed.fixes, closed.position], ["implementation", null, 4]);
});

// Le bug du 25 décembre 2026 : T-154.5 `ready`, cible fusionnée, refusé à chaque tour.
test("a ready fix whose target is merged is put back on the top by the next tick, and the rule no longer refuses", async () => {
  const { tickets, t } = await setup(["T-1.1"]);
  const old = await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 4, kind: "fix", fixes: "T-1.1", title: "Fix of T-1.1: Part 1", text: "slow\n" });
  let subs = await tickets.listSubtasks({ ticket: t.id });
  let merged = await mergedNow(tickets, t);
  assert.match(candidates([{ ticket: t, subtasks: subs, merged }], new Set()).problems[0]!, /whose pull request is merged/);
  const done = await reseatMergedFixes(tickets, t);
  subs = await tickets.listSubtasks({ ticket: t.id });
  assert.equal(done.length, 1);
  assert.equal(subs.find((s) => s.id === old.id)!.status, "cancelled");
  const now = subs.find((s) => s.id === done[0]!.to)!;
  assert.deepEqual([now.kind, now.fixes, now.title], ["fix", "T-1.3", "Fix of T-1.1: Part 1"]);
  assert.ok(now.text.endsWith("slow\n"));
  const notes = (await tickets.listComments({ ticket: t.id })).comments.filter((c) => c.text.startsWith("[forge fixes] note:") && c.subtask === old.id);
  assert.equal(notes.length, 1);
  assert.match(notes[0]!.text, /whose pull request is merged/);
  merged = await mergedNow(tickets, t);
  const r = candidates([{ ticket: t, subtasks: subs, merged }], new Set());
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.candidates.map((c) => [c.subtask.id, c.branch, c.base]), [[now.id, "agent/T-1.3", "agent/T-1.2"]]);
  // Rejoué, rien de plus.
  assert.deepEqual(await reseatMergedFixes(tickets, t), []);
});

test("a ready fix of a merged sub-task, the whole stack merged: it is cancelled with a note and replaced by an implementation on the base", async () => {
  const { tickets, t } = await setup(["T-1.1", "T-1.2", "T-1.3"]);
  const old = await tickets.createSubtask({ ticket: t.id, repository: "web", position: 3, rank: 4, kind: "fix", fixes: "T-1.3", title: "Fix of T-1.3", text: "slow\n" });
  const [r] = await reseatMergedFixes(tickets, t);
  const subs = await tickets.listSubtasks({ ticket: t.id });
  assert.equal(subs.find((s) => s.id === old.id)!.status, "cancelled");
  const made = subs.find((s) => s.id === r!.to)!;
  assert.deepEqual([made.kind, made.fixes, made.status], ["implementation", null, "ready"]);
  const c = candidates([{ ticket: t, subtasks: subs, merged: await mergedNow(tickets, t) }], new Set());
  assert.deepEqual(c.problems, []);
  assert.deepEqual(c.candidates.map((x) => [x.subtask.id, x.base, x.branch]), [[made.id, "origin/main", `agent/${made.id}`]]);
});

test("a fix in development is not touched, and a target that is cancelled or not an implementation still refuses", async () => {
  const { tickets, t } = await setup(["T-1.1"]);
  const running = await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 4, kind: "fix", fixes: "T-1.1", title: "f", text: "slow\n" });
  await tickets.setSubtaskStatus({ id: running.id, status: "in-dev" });
  assert.deepEqual(await reseatMergedFixes(tickets, t), []);
  assert.equal((await tickets.listSubtasks({ ticket: t.id })).find((s) => s.id === running.id)!.status, "in-dev");

  const c = await setup(["T-1.1"], { cancel: ["T-1.2"] });
  await c.tickets.createSubtask({ ticket: c.t.id, repository: "web", position: 2, rank: 4, kind: "fix", fixes: "T-1.2", title: "f", text: "x\n" });
  assert.deepEqual(await reseatMergedFixes(c.tickets, c.t), []);
  const subs = await c.tickets.listSubtasks({ ticket: c.t.id });
  // Une cible annulée n'est pas reprise : son correctif s'en va avec elle (rule.ts), et rien ne s'écrit.
  assert.deepEqual(subs.filter((s) => s.kind === "fix").map((s) => s.status), ["ready"]);

  const n = await setup(["T-1.1"]);
  const base = await n.tickets.createSubtask({ ticket: n.t.id, repository: "web", position: 1, rank: 4, kind: "fix", fixes: "T-1.2", title: "f", text: "a\n" });
  await n.tickets.setSubtaskStatus({ id: base.id, status: "done" });
  await n.tickets.createSubtask({ ticket: n.t.id, repository: "web", position: 1, rank: 5, kind: "fix", fixes: base.id, title: "g", text: "b\n" });
  assert.deepEqual(await reseatMergedFixes(n.tickets, n.t), []);
  const subs2 = await n.tickets.listSubtasks({ ticket: n.t.id });
  assert.match(candidates([{ ticket: n.t, subtasks: subs2, merged: await mergedNow(n.tickets, n.t) }], new Set()).problems.join("\n"), /not an implementation sub-task/);
});

// Règle 1 : aucun correctif ne se pose sur une branche fusionnée ni sur la base, par aucun des chemins de création.
test("no path puts a fix on a merged branch or on the base: QA refusal and red branch (addFix), human review (applyReview)", async () => {
  for (const merged of [["T-1.1"], ["T-1.1", "T-1.2"], ["T-1.1", "T-1.2", "T-1.3"]]) {
    const { tickets, t } = await setup(merged);
    // Le refus de QA et la branche rouge appellent addFix avec la sous-tâche fautive ; la revue de l'humain passe par applyReview.
    await addFix(tickets, t, { fixes: "T-1.1", title: null, text: "qa defect" });
    await addFix(tickets, t, { fixes: "T-1.2", title: "named", text: "red branch" });
    await applyReview(tickets, t, { id: "c1", created: null, fixes: [{ fixes: "T-1.1", title: "Human", text: "from the review" }] });
    const subs = await tickets.listSubtasks({ ticket: t.id });
    const m = await mergedNow(tickets, t);
    for (const s of subs.filter((x) => x.status !== "done")) {
      if (s.kind === "fix") {
        assert.ok(!m.has(s.fixes!), `${s.id} fixes the merged ${s.fixes}`);
        assert.ok(live(subs).some((x) => x.id === s.fixes && x.kind === "implementation"));
      }
      // Une implémentation neuve a une branche à elle : sa base n'est jamais une branche fusionnée.
      assert.ok(!m.has(s.id));
      if (s.kind === "implementation") assert.ok(!missionBase(t, subs, s, m).startsWith("agent/") || !m.has(missionBase(t, subs, s, m).slice(6)));
    }
    assert.deepEqual(candidates([{ ticket: t, subtasks: subs, merged: m }], new Set()).problems, []);
  }
});

// Règle 3 : la QA du delta relit le correctif posé au sommet, elle ne retombe pas sur la QA entière.
test("the QA of the delta reads the fix placed on the top of the stack for a merged target", async () => {
  const sha = (c: string) => c.repeat(40);
  const [BASE, TIP2, TIP3, NEW3] = [sha("a"), sha("b"), sha("c"), sha("d")];
  const stack = [{ subtask: "T-1.2", branch: "agent/T-1.2" }, { subtask: "T-1.3", branch: "agent/T-1.3" }];
  const { tickets, t } = await setup(["T-1.1"]);
  const f = await addFix(tickets, t, { fixes: "T-1.1", title: null, text: DEFECT });
  const note = (text: string, m: number) => ({ id: `c${m}`, ticket: t.id, author: "orchestrator", kind: "note" as const, subtask: null, at: `2026-12-21T10:0${m}:00Z`, text, gesture: null, by: null });
  const comments = [
    note(stackNoteText(stack, [{ branch: "agent/T-1.2", builtOn: BASE, tip: TIP2 }, { branch: "agent/T-1.3", builtOn: TIP2, tip: TIP3 }])!, 1),
    note(verdictText(1, { verdict: "ko", defects: [{ subtask: "T-1.1", text: "x" }], ran: [], review: { commit: TIP3, findings: [], notRead: [], deduced: [] } }, "fixes", 3), 5),
  ];
  const scope = await fixScopeOf({
    comments, subtasks: await tickets.listSubtasks({ ticket: t.id }), stack,
    runs: [{ id: "r1", ticket: t.id, subtask: f.id, executor: "e", kind: "dev", startedAt: "2026-12-21T10:08:00Z", endedAt: null, outcome: null }],
    compare: async (b) => ({ kind: "known", before: 1, after: b === "agent/T-1.3" ? 2 : 1, identical: 1, shared: [], reread: [],
      changed: b === "agent/T-1.3" ? [{ change: "added", old: null, new: NEW3, subject: "fix: the list", files: ["src/a.ts"] }] : [] }),
  });
  assert.equal(scope.kind, "fix", JSON.stringify(scope));
  if (scope.kind === "fix") assert.deepEqual(scope.branches.map((b) => b.subtask), ["T-1.2", "T-1.3"]);
});

// Le tour de l'orchestrateur : le ticket arrêté par le refus repart seul, sans geste (le bug du 25 décembre 2026).
test("a turn: a ready fix of a merged sub-task is replaced and handed out, nothing is reported as a problem", async () => {
  const { setup, FakeHost, memCursor, turn } = await import("./orchestrator-tick-helpers.ts");
  const { tickets } = await setup();
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "done" });
  await tickets.setSubtaskStatus({ id: "T-2.2", status: "done" });
  await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: "T-2.1", text: "[forge pr] merged: T-2.1\n" });
  const stuck = await tickets.createSubtask({ ticket: "T-2", repository: "web", position: 1, rank: 3, kind: "fix", fixes: "T-2.1", title: "Fix of T-2.1", text: "slow\n" });
  const host = new FakeHost(["a"]);
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(r.problems.filter((p) => p.code !== "notice" && p.ticket === "T-2"), []);
  const subs = await tickets.listSubtasks({ ticket: "T-2" });
  assert.equal(subs.find((s) => s.id === stuck.id)!.status, "cancelled");
  const now = subs.find((s) => s.kind === "fix" && s.status !== "cancelled")!;
  assert.equal(now.fixes, "T-2.2");
  assert.deepEqual(r.assigned, [{ subtask: now.id, executor: "a" }]);
  assert.equal(host.assigned.at(-1)!.mission.branch, "agent/T-2.2");
});

test("a fix placed on the top, whose top is merged later, is replaced again with its first origin and a fresh head", async () => {
  const { tickets, t } = await setup(["T-1.1"]);
  const f = await addFix(tickets, t, { fixes: "T-1.1", title: null, text: DEFECT });
  assert.equal(f.fixes, "T-1.3");
  await tickets.addComment({ ticket: t.id, author: "orchestrator", kind: "note", text: mergedText(["T-1.3"]) });
  const [r] = await reseatMergedFixes(tickets, t);
  const again = (await tickets.listSubtasks({ ticket: t.id })).find((s) => s.id === r!.to)!;
  assert.equal(again.fixes, "T-1.2");
  assert.ok(again.text.includes("agent/T-1.2") && !again.text.includes("agent/T-1.3"));
  assert.ok(again.text.endsWith(DEFECT) && again.text.indexOf("## Where") === again.text.lastIndexOf("## Where"));
  assert.equal(originsOf((await tickets.listComments({ ticket: t.id })).comments).get(again.id), "T-1.1");
});
