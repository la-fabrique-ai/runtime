import { test } from "node:test";
import assert from "node:assert/strict";
import type { Comment, Request } from "../src/ticket/model.ts";
import { CHECKS_CONTEXT, CHECKS_LINE, CLOSED_LINE, dispensedBy, doneIn, missingChecks, proofsLeft, proofsNote, requiredChecks } from "../src/ticket/required-checks.ts";

const SPEC = "## Vérifications exigées\n- V1 [équipe] a\n- V2 [QA] b\n- V3 [humain] c — à essayer : d\n- V4 [humain] e\n## Suite\n- V9 [équipe] hors section\n";
const asked = (answer: string | null, over: Partial<Request> = {}): Request => ({ id: "1", ticket: "T-1", subtask: "T-1.1", text: `${CHECKS_LINE}\n- V1`, recommended: null, answer, at: "2026-01-02T00:00:00Z", context: CHECKS_CONTEXT, revision: 0, answeredAt: null, answeredBy: null, ...over });
const c = (author: string, kind: Comment["kind"], text: string): Comment => ({ id: "000001", ticket: "T-1", author, kind, subtask: null, at: "2026-01-01T00:00:00Z", text, gesture: null, by: null });

test("la section se lit, et rien hors d'elle", () => {
  assert.deepEqual(requiredChecks(SPEC).map((x) => [x.id, x.who]), [["V1", "équipe"], ["V2", "QA"], ["V3", "humain"], ["V4", "humain"]]);
  assert.deepEqual(requiredChecks(null), []);
});

test("« faite » demande la commande, le résultat et le commit", () => {
  assert.deepEqual([...doneIn("- V1: faite | pnpm test | ok | abc1234\n- V2: faite | | ok | abc1234\n- V3: faite | x | y | nope\n- V4: non faite | x")], ["V1"]);
});

test("ce qui manque : la QA ne compte que son dernier compte rendu ; la dispense retire", () => {
  const dev = c("b", "note", "- V1: faite | t | r | abc1234");
  const old = c("a", "qa-report", "- V2: faite | t | r | abc1234");
  const now = c("a", "qa-report", "nothing");
  assert.deepEqual(missingChecks(SPEC, [dev, old, now], []).map((x) => x.id), ["V2"]);
  assert.deepEqual(missingChecks(SPEC, [dev, old], []).map((x) => x.id), []);
  const waived = asked("Dispense: V2");
  assert.deepEqual(missingChecks(SPEC, [dev, now], [waived]).map((x) => x.id), []);
  // Un agent ne s'accorde pas la preuve d'un autre : l'orchestrateur et le Pilote ne comptent pas non plus.
  assert.deepEqual(missingChecks(SPEC, [c("orchestrator", "note", "- V1: faite | t | r | abc1234")], []).map((x) => x.id), ["V1", "V2"]);
  // Un commentaire de pair (GitHub), ou de l'humain, ne prouve rien.
  const line = "- V1: faite | t | r | abc1234";
  assert.deepEqual(missingChecks(SPEC, [c("peer", "note", line), c("human", "note", line), c("pilot", "note", line)], []).map((x) => x.id), ["V1", "V2"]);
  assert.deepEqual(dispensedBy([asked("Dispense: all")]).all, true);
});

test("les preuves de l'humain restent jusqu'au mot du Pilote", () => {
  const note = proofsNote(SPEC)!;
  const entry = c("orchestrator", "note", note);
  assert.deepEqual(proofsLeft([entry]).map((l) => l.split(":")[0]), ["V3", "V4"]);
  assert.deepEqual(proofsLeft([entry, c("pilot", "note", "[forge proofs] done V3")]).map((l) => l.split(":")[0]), ["V4"]);
  assert.deepEqual(proofsLeft([entry, c("pilot", "note", "[forge proofs] abandoned all")]), []);
  // Un agent n'abandonne pas la preuve de l'humain.
  assert.equal(proofsLeft([entry, c("b", "note", "[forge proofs] done all")]).length, 2);
  assert.equal(proofsNote("## Vérifications exigées\n- V1 [équipe] a\n"), null);
});

// Règle 1 : une voie d'entrée chacune. Seule la réponse à la demande des vérifications dispense.
test("une dispense ne vient que de la réponse à la demande des vérifications", () => {
  // Une réponse à une autre demande d'une sous-tâche (ou d'un exécuteur qui copie la première ligne : pas de contexte).
  assert.deepEqual([...dispensedBy([asked("Dispense: V1", { context: null, text: "Which key?" })]).ids], []);
  assert.deepEqual([...dispensedBy([asked("Dispense: all", { context: null })]).ids], []);
  assert.equal(dispensedBy([asked("Dispense: all", { context: null })]).all, false);
  // Une question du Pilote.
  assert.equal(dispensedBy([asked("Dispense: all", { subtask: null, context: "why", text: "Which?" })]).all, false);
  // Une question du Pilote qui forge le contexte et la première ligne.
  assert.equal(dispensedBy([asked("Dispense: all", { subtask: null })]).all, false);
  // La réponse de l'humain à la demande des vérifications.
  assert.deepEqual([...dispensedBy([asked("Dispense: V1, V2")]).ids], ["V1", "V2"]);
});

test("la dispense vaut pour son cycle : elle survit aux QA relancées, pas à l'entrée en human-review", () => {
  const at = (t: string, x: Comment): Comment => ({ ...x, at: t });
  const verdict = (t: string) => at(t, c("orchestrator", "note", "[forge qa] ok event 1: to human review\nSub-tasks done when decided: 1.\n"));
  const closed = at("2026-01-03T00:00:00Z", c("orchestrator", "note", `${CLOSED_LINE}\n`));
  const waived = asked("Dispense: V1");
  // Une dispense partielle reste quand un verdict plus récent relance le contrôle.
  assert.deepEqual(missingChecks(SPEC, [verdict("2026-01-01T00:00:00Z"), verdict("2026-01-04T00:00:00Z")], [waived]).map((x) => x.id), ["V2"]);
  // Le cycle fermé : la demande d'avant ne compte plus.
  assert.deepEqual(missingChecks(SPEC, [verdict("2026-01-01T00:00:00Z"), closed, verdict("2026-01-04T00:00:00Z")], [waived]).map((x) => x.id), ["V1", "V2"]);
});

// Règle 3 : une transition. Après un correctif, la vérification « faite » du cycle d'avant redevient manquante.
test("après un verdict fixes, une ligne « faite » d'avant ne compte plus ; celle d'après oui", () => {
  const dev = c("b", "note", "- V1: faite | t | r | abc1234");
  const fixes = c("orchestrator", "note", "[forge qa] ko event 1: fixes\n");
  assert.deepEqual(missingChecks(SPEC, [dev, fixes, c("a", "qa-report", "- V2: faite | t | r | abc1234")], []).map((x) => x.id), ["V1"]);
  assert.deepEqual(missingChecks(SPEC, [dev, fixes, c("b", "note", "- V1: faite | t | r | def5678"), c("a", "qa-report", "- V2: faite | t | r | abc1234")], []).map((x) => x.id), []);
});
