import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import type { Ticket } from "../../../shared/src/ticket/model.ts";
import { addFix, applyReview, noteUnmarked, resolveFixed } from "../src/orchestrator/fixes.ts";
import { noObjectText } from "../../../shared/src/ticket/review.ts";
import { pendingReviews, receivedText } from "../../../shared/src/ticket/deposit.ts";

// T-1 : A (T-1.1, position 1) et B (T-1.2, position 2), finies, dans web.
async function setup(): Promise<{ tickets: Connector; t: Ticket; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), "forge-fixes-"));
  const tickets = openMarkdownBase(dir);
  const t = await tickets.createTicket({ title: "t", description: "d", repositories: [{ name: "web", base: "main" }] });
  for (const n of [1, 2]) {
    const s = await tickets.createSubtask({ ticket: t.id, repository: "web", position: n, rank: n, kind: "implementation", title: "A sub-task", text: `s${n}` });
    await tickets.setSubtaskStatus({ id: s.id, status: "done" });
  }
  return { tickets, t, dir };
}

test("un défaut sur A devient un correctif à la position de A, une seule fois, son fichier fini par un saut de ligne", async () => {
  const { tickets, t, dir } = await setup();
  const f = await addFix(tickets, t, { fixes: "T-1.1", title: null, text: "the list is empty" });
  assert.deepEqual([f.kind, f.fixes, f.position, f.rank, f.repository, f.status], ["fix", "T-1.1", 1, 3, "web", "ready"]);
  // Un défaut de QA n'a pas de titre : forge en écrit un, jamais tiré du texte du défaut (#240, lot 3).
  assert.equal(f.title, "Fix of T-1.1: A sub-task");
  assert.equal(f.text.trimEnd(), "the list is empty");
  assert.ok(readFileSync(join(dir, "T-1", "subtasks", "3.md"), "utf8").endsWith("the list is empty\n"));
  const again = await addFix(tickets, t, { fixes: "T-1.1", title: null, text: "the list is empty" });
  assert.equal(again.id, f.id);
  assert.equal((await tickets.listSubtasks({ ticket: t.id })).length, 3);
});

test("un défaut sur un correctif va à la sous-tâche qu'il corrige ; transverse ou inconnu, il va en haut de la pile", async () => {
  const { tickets, t } = await setup();
  const f = await addFix(tickets, t, { fixes: "T-1.1", title: null, text: "empty" });
  const list = await tickets.listSubtasks({ ticket: t.id });
  assert.equal(resolveFixed(list, f.id)?.id, "T-1.1");
  assert.equal(resolveFixed(list, null), null);
  assert.equal(resolveFixed(list, "T-9.9"), null);
  const g = await addFix(tickets, t, { fixes: f.id, title: null, text: "still empty" });
  assert.deepEqual([g.kind, g.fixes, g.position], ["fix", "T-1.1", 1]);
  const top = await addFix(tickets, t, { fixes: null, title: null, text: "transverse" });
  assert.deepEqual([top.kind, top.fixes, top.position, top.repository, top.title], ["implementation", null, 3, "web", "Fix of T-1"]);
  const unknown = await addFix(tickets, t, { fixes: "T-9.9", title: null, text: "names no sub-task" });
  assert.deepEqual([unknown.kind, unknown.fixes, unknown.position], ["implementation", null, 4]);
  assert.equal((await addFix(tickets, t, { fixes: null, title: "The counter", text: "a named one" })).title, "The counter");
});

// Un correctif écrit avant que son fichier finisse par un saut de ligne est
// toujours reconnu : le même défaut relu n'en crée pas un second.
test("un correctif sans saut de ligne final est reconnu par le même défaut", async () => {
  const { tickets, t } = await setup();
  const old = await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 3, kind: "fix", fixes: "T-1.1", title: "A sub-task", text: "slow" });
  const again = await addFix(tickets, t, { fixes: "T-1.1", title: null, text: "slow" });
  assert.equal(again.id, old.id);
});

// T-26 : un arrêt entre la création et la marque `created` ne double rien, même
// quand une sous-tâche créée est déjà finie (la reprise lit le lien item).
test("applyReview repris après un arrêt ne recrée pas les correctifs, finis compris", async () => {
  const { tickets, t } = await setup();
  const review = { id: "c1", created: null, fixes: [{ fixes: "T-1.1", title: "One", text: "first" }, { fixes: null, title: "Two", text: "second" }] };
  const ids = await applyReview(tickets, t, review);
  // Simule l'arrêt : la marque `created` est perdue, le premier correctif a fini.
  const keep = (await tickets.listComments({ ticket: t.id })).comments.filter((c) => c.text.includes(" created "));
  assert.equal(keep.length, 1);
  await tickets.setSubtaskStatus({ id: ids[0]!, status: "done" });
  const rewritten = await applyReview(tickets, t, review);
  assert.deepEqual(rewritten, ids);
  assert.equal((await tickets.listSubtasks({ ticket: t.id })).length, 4);
});

test("applyReview : un élément dont la sous-tâche visée a été annulée est dit dans le ticket", async () => {
  const { tickets, t } = await setup();
  await tickets.setSubtaskStatus({ id: "T-1.2", status: "cancelled" });
  const [id] = await applyReview(tickets, t, { id: "c1", created: null, fixes: [{ fixes: "T-1.2", title: "X", text: "late" }] });
  const s = (await tickets.listSubtasks({ ticket: t.id })).find((x) => x.id === id)!;
  assert.equal(s.kind, "implementation");
  const notes = (await tickets.listComments({ ticket: t.id })).comments.filter((c) => c.text.includes("[forge fixes] note:") && c.text.includes("T-1.2"));
  assert.equal(notes.length, 1);
});

// T-48.19, règle 3 : un correctif demandé sur une sous-tâche rendue sans objet ne part pas en silence.
test("applyReview : un correctif sur une sous-tâche sans objet est dit dans la note et rendu à l'appelant, avec le correctif et la sous-tâche", async () => {
  const { tickets, t } = await setup();
  await tickets.addComment({ ticket: t.id, author: "a", kind: "note", subtask: "T-1.2", text: noObjectText("T-1.2", "Already enforced.") });
  await tickets.setSubtaskStatus({ id: "T-1.2", status: "cancelled" });
  const closed: { subtask: string; names: string; noObject: boolean }[] = [];
  const [id] = await applyReview(tickets, t, { id: "c1", created: null, fixes: [{ fixes: "T-1.2", title: "X", text: "late" }] }, closed);
  assert.deepEqual(closed, [{ subtask: id, names: "T-1.2", noObject: true }]);
  const note = (await tickets.listComments({ ticket: t.id })).comments.find((c) => c.text.includes("[forge fixes] note:"))!;
  assert.ok(note.text.includes("T-1.2") && note.text.includes("without object") && note.text.includes(`created as ${id}`), note.text);
});

// Règle 1 : une revue relue de la base, altérée hors des bornes du dépôt, ne crée rien ;
// elle est marquée refusée, et le tour ne la voit plus en attente.
test("applyReview : une revue altérée dans la base (titre de deux lignes, liste trop longue, texte trop grand) est refusée sans rien créer", async () => {
  for (const fixes of [
    [{ fixes: null, title: "two\nlines", text: "x" }],
    Array.from({ length: 21 }, () => ({ fixes: null, title: "T", text: "x" })),
    [{ fixes: null, title: "T", text: "y".repeat(65_537) }],
  ]) {
    const { tickets, t } = await setup();
    const c = await tickets.addComment({ ticket: t.id, author: "orchestrator", kind: "note", text: receivedText(fixes) });
    const pending = pendingReviews((await tickets.listComments({ ticket: t.id })).comments);
    assert.equal(pending.length, 1);
    await assert.rejects(applyReview(tickets, t, pending[0]!), /refused, nothing was created/);
    assert.equal((await tickets.listSubtasks({ ticket: t.id })).length, 2);
    assert.deepEqual(pendingReviews((await tickets.listComments({ ticket: t.id })).comments), []);
    await assert.rejects(applyReview(tickets, t, { id: c.id, fixes, created: null }), /was refused/);
  }
});

// Règle 3 : une cible `fixes` inconnue ou mal formée, relue de la base, est refusée avec la revue ;
// jamais une sous-tâche transverse créée sans le dire.
test("applyReview : une cible fixes inconnue ou mal formée est refusée sans rien créer", async () => {
  for (const target of ["T-9.9", "x y"]) {
    const { tickets, t } = await setup();
    const fixes = [{ fixes: null, title: "Ok", text: "fine" }, { fixes: target, title: "Bad", text: "x" }];
    const c = await tickets.addComment({ ticket: t.id, author: "orchestrator", kind: "note", text: receivedText(fixes) });
    await assert.rejects(applyReview(tickets, t, { id: c.id, fixes, created: null }), /refused, nothing was created/);
    assert.equal((await tickets.listSubtasks({ ticket: t.id })).length, 2);
    assert.deepEqual(pendingReviews((await tickets.listComments({ ticket: t.id })).comments), []);
  }
});

// Règle 3 : le canal et le tour appellent applyReview sur la même revue en même temps ;
// les correctifs et la marque ne sont écrits qu'une fois.
test("applyReview appelé deux fois en même temps sur la même revue ne crée qu'une fois", async () => {
  const { tickets, t } = await setup();
  const fixes = [{ fixes: "T-1.1", title: "One", text: "first" }, { fixes: null, title: "Two", text: "second" }];
  const c = await tickets.addComment({ ticket: t.id, author: "orchestrator", kind: "note", text: receivedText(fixes) });
  const review = { id: c.id, fixes, created: null };
  const [a, b] = await Promise.all([applyReview(tickets, t, review), applyReview(tickets, t, review)]);
  assert.deepEqual(a, b);
  const comments = (await tickets.listComments({ ticket: t.id })).comments;
  assert.equal(comments.filter((x) => x.text.startsWith("[forge fixes] created")).length, 1);
  assert.equal(comments.filter((x) => x.text.startsWith("[forge fixes] item")).length, 2);
  assert.equal((await tickets.listSubtasks({ ticket: t.id })).length, 4);
});

// T-63, règle 3 : la marque d'une note altérée a échoué ; le tour (applyReview) la rejoue avant tout, la note sort de l'attente
// et rien n'est créé de ce qu'elle porte.
test("applyReview : une marque de refus manquée est rejouée par le tour, la note altérée n'est jamais créée", async () => {
  const { tickets, t } = await setup();
  const fixes = [{ fixes: null, title: "Ok", text: "fine" }];
  const c = await tickets.addComment({ ticket: t.id, author: "orchestrator", kind: "note", text: receivedText(fixes) });
  noteUnmarked(t.id, c.id, "the ticket base did not keep the review comment as written");
  await assert.rejects(applyReview(tickets, t, { id: c.id, fixes, created: null }), /was refused/);
  assert.deepEqual(pendingReviews((await tickets.listComments({ ticket: t.id })).comments), []);
  assert.equal((await tickets.listSubtasks({ ticket: t.id })).length, 2);
});
