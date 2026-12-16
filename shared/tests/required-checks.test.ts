import { test } from "node:test";
import assert from "node:assert/strict";
import type { Comment, Request } from "../src/ticket/model.ts";
import { dispensedBy, doneIn, missingChecks, proofsLeft, proofsNote, requiredChecks } from "../src/ticket/required-checks.ts";

const SPEC = "## Vérifications exigées\n- V1 [équipe] a\n- V2 [QA] b\n- V3 [humain] c — à essayer : d\n- V4 [humain] e\n## Suite\n- V9 [équipe] hors section\n";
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
  const waived = { answer: "Dispense: V2" } as Request;
  assert.deepEqual(missingChecks(SPEC, [dev, now], [waived]).map((x) => x.id), []);
  // Un agent ne s'accorde pas la preuve d'un autre : l'orchestrateur et le Pilote ne comptent pas non plus.
  assert.deepEqual(missingChecks(SPEC, [c("orchestrator", "note", "- V1: faite | t | r | abc1234")], []).map((x) => x.id), ["V1", "V2"]);
  assert.deepEqual(dispensedBy([{ answer: "Dispense: all" } as Request]).all, true);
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

test("la dispense vaut pour son cycle : une réponse d'avant le dernier verdict ne compte plus", () => {
  const at = (t: string, x: Comment): Comment => ({ ...x, at: t });
  const verdict = (t: string) => at(t, c("orchestrator", "note", "[forge qa] ok event 1: to human review\nSub-tasks done when decided: 1.\n"));
  const waived = { answer: "Dispense: all", at: "2026-01-02T00:00:00Z" } as Request;
  assert.deepEqual(missingChecks(SPEC, [verdict("2026-01-01T00:00:00Z")], [waived]), []);
  assert.deepEqual(missingChecks(SPEC, [verdict("2026-01-03T00:00:00Z")], [waived]).map((x) => x.id), ["V1", "V2"]);
});
