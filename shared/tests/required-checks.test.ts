import { test } from "node:test";
import assert from "node:assert/strict";
import type { Comment, Request, Run } from "../src/ticket/model.ts";
import { createdText } from "../src/ticket/deposit.ts";
import { CHECKS_CONTEXT, CHECKS_LINE, CLOSED_LINE, dispensedBy, dispensedChecks, doneIn, doneLineIssues, notRunIn, checksBack, missingChecks, proofsLeft, proofsNote, proofsPlan, requiredChecks, requiredChecksIssues, weakenedChecks } from "../src/ticket/required-checks.ts";

const SPEC = "## Vérifications exigées\n- V1 [équipe] a\n- V2 [QA] b\n- V3 [humain] c — à essayer : d\n- V4 [humain] e\n## Suite\n- V9 [équipe] hors section\n";
const asked = (answer: string | null, over: Partial<Request> = {}): Request => ({ id: "1", ticket: "T-1", subtask: "T-1.1", text: `${CHECKS_LINE}\n- V1`, recommended: null, answer, at: "2026-01-02T00:00:00Z", context: CHECKS_CONTEXT, revision: 0, answeredAt: null, answeredBy: null, ...over });
const c = (author: string, kind: Comment["kind"], text: string): Comment => ({ id: "000001", ticket: "T-1", author, kind, subtask: null, at: "2026-01-01T00:00:00Z", text, gesture: null, by: null });

// « b » est l'exécuteur d'une mission dev du ticket, « a » celui de sa QA.
const run = (executor: string, kind: Run["kind"], startedAt = "2026-01-01T00:00:00Z"): Run => ({ id: executor, ticket: "T-1", subtask: "T-1.1", executor, kind, startedAt, endedAt: null, outcome: null });
// Le développement précède la QA : ses comptes rendus et sa dispense viennent après le dernier changement de code.
const RUNS = [run("b", "dev", "2025-12-31T00:00:00Z"), run("a", "qa")];

test("la section se lit, et rien hors d'elle", () => {
  assert.deepEqual(requiredChecks(SPEC).map((x) => [x.id, x.who]), [["V1", "équipe"], ["V2", "QA"], ["V3", "humain"], ["V4", "humain"]]);
  assert.deepEqual(requiredChecks(null), []);
});

test("« faite » demande la commande, le résultat et le commit", () => {
  assert.deepEqual([...doneIn("- V1: faite | pnpm test | ok | abc1234\n- V2: faite | | ok | abc1234\n- V3: faite | x | y | nope\n- V4: non faite | x")], ["V1"]);
});

test("ce qui manque : la preuve de la QA vaut tant que le code ne change pas ; la dispense retire", () => {
  const dev = c("b", "note", "- V1: faite | t | r | abc1234");
  const old = c("a", "qa-report", "- V2: faite | t | r | abc1234");
  const now = c("a", "qa-report", "nothing");
  assert.deepEqual(missingChecks(SPEC, [dev, old, now], [], RUNS).map((x) => x.id), []);
  assert.deepEqual(missingChecks(SPEC, [dev, old, now], [], [...RUNS, run("b", "dev", "2026-01-02T00:00:00Z")]).map((x) => x.id), ["V2"]);
  assert.deepEqual(missingChecks(SPEC, [dev, old], [], RUNS).map((x) => x.id), []);
  const waived = asked("Dispense: V2");
  assert.deepEqual(missingChecks(SPEC, [dev, now], [waived], RUNS).map((x) => x.id), []);
  // Un agent ne s'accorde pas la preuve d'un autre : l'orchestrateur et le Pilote ne comptent pas non plus.
  assert.deepEqual(missingChecks(SPEC, [c("orchestrator", "note", "- V1: faite | t | r | abc1234")], [], RUNS).map((x) => x.id), ["V1", "V2"]);
  // Un commentaire de pair (GitHub), ou de l'humain, ne prouve rien.
  const line = "- V1: faite | t | r | abc1234";
  assert.deepEqual(missingChecks(SPEC, [c("peer", "note", line), c("human", "note", line), c("pilot", "note", line)], [], RUNS).map((x) => x.id), ["V1", "V2"]);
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

test("la dispense et la preuve de la QA valent tant que le code n'a pas changé ; changé, elles reviennent avec leur raison", () => {
  const waived = asked("Dispense: V1");
  const qa = c("a", "qa-report", "- V2: faite | t | r | abc1234");
  // Sans changement de code : acquises, d'un retour en QA à l'autre.
  assert.deepEqual(missingChecks(SPEC, [qa, c("orchestrator", "note", `${CLOSED_LINE}\n`)], [waived], RUNS).map((x) => x.id), []);
  // Un correctif (run dev) démarré après : la dispense et la preuve ne couvrent plus ce code.
  const fixed = [...RUNS, run("b", "dev", "2026-01-05T00:00:00Z")];
  assert.deepEqual(missingChecks(SPEC, [qa], [waived], fixed).map((x) => x.id), ["V1", "V2"]);
  const back = checksBack(SPEC, [qa], [waived], fixed)!;
  assert.deepEqual(back.ids, ["V1", "V2"]);
  assert.match(back.why, /dev run of T-1\.1/);
  // Ce qui compte est le moment de la réponse : ouverte avant le correctif, répondue après, elle vaut.
  assert.deepEqual(missingChecks(SPEC, [qa], [{ ...waived, at: "2026-01-02T00:00:00Z", answeredAt: "2026-01-07T00:00:00Z" }], fixed).map((x) => x.id), ["V2"]);
  // Une pile rejouée par le programme, sans conflit, ne change pas le code : la dispense reste ; une pile renvoyée à un agent le change.
  const replay = { ...c("orchestrator", "note", "[forge replay] agent/T-1.1 replayed by the program on origin/main (1 commit), then QA again.\n"), at: "2026-01-06T00:00:00Z" };
  assert.deepEqual(missingChecks(SPEC, [qa, replay], [waived], RUNS).map((x) => x.id), []);
  const sent = { ...c("orchestrator", "note", "[forge rebase] agent/T-1.1 sent back to an agent\n"), at: "2026-01-06T00:00:00Z" };
  assert.deepEqual(missingChecks(SPEC, [qa, sent], [waived], RUNS).map((x) => x.id), ["V1", "V2"]);
  // Un simple « déjà posée » ne change rien.
  const current = { ...replay, text: "[forge replay] agent/T-1.1 already stands on origin/main (abc): nothing to replay.\n" };
  assert.deepEqual(missingChecks(SPEC, [qa, current], [waived], RUNS).map((x) => x.id), []);
  assert.equal(checksBack(SPEC, [qa, current], [waived], RUNS), null);
});

test("les preuves de l'humain notées faites restent faites sans changement de code, reviennent avec leur raison sinon", () => {
  const at = (t: string, x: Comment): Comment => ({ ...x, at: t });
  const first = at("2026-01-02T00:00:00Z", c("orchestrator", "note", proofsNote(SPEC)!));
  const done = at("2026-01-03T00:00:00Z", c("pilot", "note", "[forge proofs] done V3"));
  // Rejoué sans changement : la liste est déjà juste, rien à écrire.
  assert.equal(proofsPlan(SPEC, [first, done], RUNS).note, null);
  // Un verdict de plus, même code : si la liste diffère (V3 faite), la note ne liste que V4.
  assert.equal(proofsPlan(SPEC, [first, done], RUNS).why, null);
  assert.equal(proofsLeft([first, done]).length, 1);
  // Code changé depuis la note : tout revient, et la note dit pourquoi.
  const plan = proofsPlan(SPEC, [first, done], [...RUNS, run("b", "dev", "2026-01-04T00:00:00Z")]);
  assert.match(plan.note!, /^\[forge proofs\] 2 left for the human\n- V3:[^\n]*\n- V4:[^\n]*\nBack: V3 was noted done/);
  assert.equal(proofsLeft([first, done, at("2026-01-05T00:00:00Z", c("orchestrator", "note", plan.note!))]).length, 2);
});

// Règle 3 : une transition. Après un correctif, la vérification « faite » du cycle d'avant redevient manquante.
test("après un verdict fixes, une ligne « faite » d'avant ne compte plus ; celle d'après oui", () => {
  const dev = c("b", "note", "- V1: faite | t | r | abc1234");
  const fixes = c("orchestrator", "note", "[forge qa] ko event 1: fixes\n");
  assert.deepEqual(missingChecks(SPEC, [dev, fixes, c("a", "qa-report", "- V2: faite | t | r | abc1234")], [], RUNS).map((x) => x.id), ["V1"]);
  assert.deepEqual(missingChecks(SPEC, [dev, fixes, c("b", "note", "- V1: faite | t | r | def5678"), c("a", "qa-report", "- V2: faite | t | r | abc1234")], [], RUNS).map((x) => x.id), []);
});

// Règle 6 : une variante de la liste ne rend jamais une vérification non exigée en silence.
const ids = (spec: string) => requiredChecks(spec).map((x) => `${x.id}:${x.who}`);
test("les variantes de la section se lisent : titre, qui sans accent, gras, ponctuation, puce numérotée", () => {
  assert.deepEqual(ids("## Vérifications exigées (par qui)\n- V1 [equipe] a"), ["V1:équipe"]);
  assert.deepEqual(ids("### **Verifications exigees**\n- V1 [Équipe] a"), ["V1:équipe"]);
  assert.deepEqual(ids("## Vérifications exigées :\n- V1 [qa] a"), ["V1:QA"]);
  assert.deepEqual(ids("## Vérifications exigées\n- **V1** [QA] a\n- **V2 [humain]** b\n1. V3: [équipe] c\n* V4 (QA) d\n* v5. [humain] e"), ["V1:QA", "V2:humain", "V3:équipe", "V4:QA", "V5:humain"]);
  assert.equal(requiredChecks("## Vérifications exigées\n- **V1** [QA] le texte").at(0)?.text, "le texte");
});

test("ce qui ressemble à la liste sans se lire lève un problème", () => {
  assert.equal(requiredChecksIssues(SPEC).length, 0);
  assert.equal(requiredChecksIssues(null).length, 0);
  assert.equal(requiredChecksIssues("## Vérifications exigées\n- V1 [equipe] a\n- **V2** [QA] b").length, 0);
  assert.match(requiredChecksIssues("## Vérifications à faire\n- V1 [équipe] a")[0]!, /heading/);
  assert.match(requiredChecksIssues("## Required verification\n- V1 [équipe] a")[0]!, /heading/);
  assert.match(requiredChecksIssues("## Vérifications exigées\n- V1 [dev] a")[0]!, /not a check/);
  assert.match(requiredChecksIssues("## Vérifications exigées\n- V1 équipe a")[0]!, /not a check/);
  assert.match(requiredChecksIssues("## Autre\n- V1 [équipe] a")[0]!, /outside/);
  assert.equal(requiredChecksIssues("## Autre\ntexte libre sur les vérifications").length, 0);
  // Une phrase de titre qui contient les mots n'est pas un titre voisin (la spec de T-27 elle-même).
  assert.equal(requiredChecksIssues("# T-27 — Une vérification exigée et non faite remonte à l'humain\n\n## Pourquoi une vérification exigée ?\ntexte\n").length, 0);
  assert.match(requiredChecksIssues("## Les vérifications exigées\n- V1 [équipe] a")[0]!, /heading/);
});

test("sous-titre dans la section, détail indenté, titre sans rapport, doublon", () => {
  assert.deepEqual(ids("## Vérifications exigées\n- V1 [équipe] a\n### Détail\n- V2 [QA] b"), ["V1:équipe", "V2:QA"]);
  assert.equal(requiredChecksIssues("## Vérifications exigées\n- V1 [équipe] a\n  - détail\n## Plan de vérification manuelle\ntexte").length, 0);
  assert.match(requiredChecksIssues("## Vérifications exigées\n- V1 [équipe] a\n- V1 [QA] b")[0]!, /twice/);
  assert.deepEqual(ids("## Vérifications exigées\n+ V1) [Équipe] a"), ["V1:équipe"]);
});

test("seul un exécuteur d'une mission du ticket prouve ; la QA seule prouve les siennes", () => {
  const line = "- V1: faite | t | r | abc1234";
  // Un auteur inconnu du ticket (aucun run) ne prouve rien, quel que soit son nom.
  assert.deepEqual(missingChecks(SPEC, [c("stranger", "note", line)], [], RUNS).map((x) => x.id), ["V1", "V2"]);
  // Le compte rendu d'un exécuteur dev ne prouve pas une vérification de la QA.
  assert.deepEqual(missingChecks(SPEC, [c("b", "qa-report", "- V2: faite | t | r | abc1234")], [], RUNS).map((x) => x.id), ["V1", "V2"]);
  assert.deepEqual(missingChecks(SPEC, [c("a", "qa-report", "- V2: faite | t | r | abc1234")], [], RUNS).map((x) => x.id), ["V1"]);
});

test("une dispense écrite en minuscules se lit", () => {
  assert.deepEqual([...dispensedBy([asked("dispense: v1, v2")]).ids], ["V1", "V2"]);
});

test("une spec qui retire ou affaiblit une vérification se signale, un ajout ou un durcissement non", () => {
  const before = "## Vérifications exigées\n- V1 [équipe] a\n- V2 [QA] b\n- V3 [humain] c\n";
  assert.deepEqual(weakenedChecks(before, "## Vérifications exigées\n- V1 [QA] a\n- V2 [QA] b\n- V3 [humain] c\n- V4 [humain] d\n"), []);
  assert.deepEqual(weakenedChecks(before, "## Vérifications exigées\n- V1 [humain] a\n- V3 [humain] c\n").map((l) => l.split(" ", 2).join(" ")), ["V1 weakened:", "V2 removed"]);
  assert.equal(weakenedChecks(before, "# Spec\n").length, 3);
  assert.deepEqual(weakenedChecks(null, before), []);
  // [QA] to [équipe] and a text rewritten under the same id are traced too.
  assert.deepEqual(weakenedChecks(before, "## Vérifications exigées\n- V1 [équipe] a\n- V2 [équipe] b\n- V3 [humain] c\n").map((l) => l.split(" ", 2).join(" ")), ["V2 weakened:"]);
  assert.deepEqual(weakenedChecks(before, "## Vérifications exigées\n- V1 [équipe] a2\n- V2 [QA] b\n- V3 [humain] c\n").map((l) => l.split(" ", 2).join(" ")), ["V1 reworded:"]);
});

test("une preuve de l'humain qui passe à l'équipe ou à la QA se trace, avec l'ancien texte et le nouveau", () => {
  const before = "## Vérifications exigées\n- V3 [humain] c\n- V4 [humain] e\n";
  assert.deepEqual(weakenedChecks(before, "## Vérifications exigées\n- V3 [équipe] c\n- V4 [QA] e2\n"), [
    "V3 weakened: [humain] to [équipe] (c)",
    "V4 weakened: [humain] to [QA] (e) (now e2)",
  ]);
  // Same role: nothing. An answer that is `undefined` waives nothing.
  assert.deepEqual(weakenedChecks(before, before), []);
  assert.equal(dispensedBy([asked(undefined as unknown as null)]).all, false);
});

test("une section qui ne se lit comme aucune vérification, ou une ligne V<n> hors puce, est un problème", () => {
  assert.match(requiredChecksIssues("## Vérifications exigées\n`pnpm test` à la racine.\n")[0]!, /reads no check/);
  assert.match(requiredChecksIssues("## Vérifications exigées\nV1 [QA] a\n").join("\n"), /not a bullet/);
  assert.match(requiredChecksIssues("## Vérifications exigées\n| V1 | QA | a |\n").join("\n"), /not a bullet/);
  assert.match(requiredChecksIssues("## Vérifications exigées\nV1 est faite par la QA.\n").join("\n"), /not a bullet/);
  // Une ligne lue ne lève rien ; une section lue plus une ligne hors puce lève seulement la ligne.
  assert.deepEqual(requiredChecksIssues("## Vérifications exigées\n- V1 [QA] a\n"), []);
  assert.equal(requiredChecksIssues("## Vérifications exigées\n- V1 [QA] a\nV2 [équipe] b\n").length, 1);
});

test("le format se lit aussi en anglais : team, human, done", () => {
  assert.deepEqual(ids("## Required checks\n- V1 [team] a\n- V2 [QA] b\n- V3 [Human] c"), ["V1:équipe", "V2:QA", "V3:humain"]);
  assert.deepEqual([...doneIn("- V1: done | pnpm test | 12 pass | abc1234\n- V2: faite | x | y | abc1234\n- V3: done | | y | abc1234")].sort(), ["V1", "V2"]);
  assert.deepEqual(requiredChecksIssues("## Required checks\n- V1 [team] a"), []);
});

test("les vérifications dispensées que forge ship rappelle : celles de l'équipe et de la QA, jamais celles de l'humain, jamais une demande sans réponse", () => {
  assert.deepEqual(dispensedChecks(SPEC, [], [asked("Dispense: V2, V3")], []), ["V2 [QA] b"]);
  assert.deepEqual(dispensedChecks(SPEC, [], [asked("Dispense: all")], []), ["V1 [équipe] a", "V2 [QA] b"]);
  assert.deepEqual(dispensedChecks(SPEC, [], [asked(null)], []), []);
  assert.deepEqual(dispensedChecks(null, [], [asked("Dispense: all")], []), []);
});

// Règle 3 (revue de l'humain) : une dispense ne survit pas à un changement de code.
test("une dispense donnée avant un passage de développement ne se rappelle plus ; donnée après, oui", () => {
  const dev = (startedAt: string): Run => ({ id: "1", ticket: "T-1", subtask: "T-1.1", executor: "x", kind: "dev", startedAt, endedAt: null, outcome: null });
  const early = asked("Dispense: all", { answeredAt: "2026-01-02T00:00:00Z" });
  assert.deepEqual(dispensedChecks(SPEC, [], [early], [dev("2026-01-03T00:00:00Z")]), []);
  assert.deepEqual(dispensedChecks(SPEC, [], [early], [dev("2026-01-01T00:00:00Z")]), ["V1 [équipe] a", "V2 [QA] b"]);
});

// Règle 3 (bug trouvé en revue de sécurité) : un cycle de correctifs né d'une revue de l'humain rouvre aussi les vérifications de l'équipe.
test("après des correctifs créés depuis une revue, une ligne « faite » d'avant ne compte plus", () => {
  const dev = c("b", "note", "- V1: faite | t | r | abc1234");
  const created = c("orchestrator", "note", createdText("R-1", ["T-1.3"]));
  const qa = c("a", "qa-report", "- V2: faite | t | r | abc1234");
  assert.deepEqual(missingChecks(SPEC, [dev, created, qa], [], RUNS).map((x) => x.id), ["V1"]);
  assert.deepEqual(missingChecks(SPEC, [dev, created, c("b", "note", "- V1: faite | t | r | def5678"), qa], [], RUNS).map((x) => x.id), []);
  // le même texte écrit par un autre auteur ne rouvre rien
  assert.deepEqual(missingChecks(SPEC, [dev, c("b", "note", createdText("R-1", ["T-1.3"])), qa], [], RUNS).map((x) => x.id), []);
});

// Règle 7 et règle 6 : les deux lignes réelles du 19 décembre 2026 (T-70 compte, T-65.3 ne se lit pas).
test("la lecture tolère la forme, reste exigeante sur le fond, et rend l'illisible comme problème de forme", () => {
  const t70 = "- V1: `bash tests/lib/run-node-tests.sh tests/pr-text-both-sides.test.ts` | 16/16 pass | acb8a430. Also tests/agent-files, tests/x";
  const t65 = "- V1: `node --test tests/a.test.ts` 216 pass, 0 fail; check ok";
  assert.deepEqual([...doneIn(t70)], ["V1"]);
  assert.deepEqual([...doneIn(t65)], []);
  assert.deepEqual(doneLineIssues(t65).map((i) => i.id), ["V1"]);
  assert.equal(doneLineIssues(t70).length, 0);
  // gras, puce `*` ou aucune, accents graves, « done »
  assert.deepEqual([...doneIn("**V1:** `pnpm test` | 12 pass | abc1234 (all green)\n* V2: done | `x` | y | ABCDEF1234\nV3: faite | x | y | abc1234")].sort(), ["V1", "V2", "V3"]);
  // le fond : sans commit (ou trop court, ou trop long), résultat ou commande, rien ne compte
  const bad = ["- V1: faite | pnpm test | ok", "- V2: faite | pnpm test | ok | abc12", "- V3: faite | pnpm test | | abc1234", "- V4: faite | | ok | abc1234", "- V5: faite | pnpm test | ok | " + "a".repeat(41), "- V6: faite | ok | abc1234", "- V7: ko | pnpm test | abc1234", "- V8: failed | pnpm test | 2 failing | abc1234"];
  assert.deepEqual([...doneIn(bad.join("\n"))], []);
  assert.deepEqual(doneLineIssues(bad.join("\n")).map((i) => i.id), ["V1", "V2", "V3", "V4", "V5", "V6", "V7", "V8"]);
  // ce qui ne commence pas par V<n>: n'est pas un problème de forme
  assert.deepEqual(doneLineIssues("V1 est faite par la QA.\nUn texte libre\n- V2 [QA] texte"), []);
});

// Un résultat qui dit l'échec, sans « faite », ne compte pas et revient à l'auteur.
test("une ligne sans « faite » dont le résultat dit l'échec ne compte pas", () => {
  const failing = ["- V1: `pnpm run check` | 2 tests failed | abc1234", "- V2: `pnpm test` | FAIL | abc1234", "- V3: `x` | 3 rouges | abc1234"];
  assert.deepEqual([...doneIn(failing.join("\n"))], []);
  assert.deepEqual(doneLineIssues(failing.join("\n")).map((i) => i.id), ["V1", "V2", "V3"]);
  assert.deepEqual([...doneIn("- V1: `pnpm test` | 216 pass, 0 fail | abc1234\n- V2: faite | `x` | 1 fail before, fixed | abc1234")].sort(), ["V1", "V2"]);
});

// Règle 7 : une ligne qui dit « jamais lancée » en tête du champ d'état ne compte pas, sans être une faute de forme.
test("une ligne non lancée ne compte pas, ne revient pas à son auteur, et garde sa raison", () => {
  const lines: [string, string][] = [
    ["- V1: not run | no KVM | abc1234", "no KVM"],
    ["- V2: n/a | skipped | abc1234", "skipped"],
    ["- V3: Skipped | no device | abc1234", "no device"],
    ["- V4: non lancée | pas de KVM | abc1234", "pas de KVM"],
    ["- V5: pas lancee | x | abc1234", "x"],
    ["- V6: non faite | ce qui manque", "ce qui manque"],
    ["- V7: **Non faite** | ce qui manque | abc1234", "ce qui manque"],
    ["- V8: not done | x | y", "x | y"],
    ["- V1: not run (no KVM) | npm test | abc1234", "(no kvm) | npm test"],
    ["- V2: skipped, no KVM | x | abc1234", "no kvm | x"],
    ["- V3: n/a: no device | x | abc1234", "no device | x"],
    ["- V4: non lancée - pas de KVM | x | abc1234", "pas de kvm | x"],
    ["- V5: pas faite. | x | abc1234", "x"],
  ];
  for (const [line, why] of lines) {
    const id = /V\d/.exec(line)![0]!;
    assert.deepEqual([...doneIn(line)], [], line);
    assert.deepEqual(doneLineIssues(line), [], line);
    assert.equal(notRunIn(line).get(id), why, line);
  }
  // un mot libre dans le résultat n'est pas une ligne non faite : elle compte comme avant
  assert.deepEqual([...doneIn("- V1: `pnpm test` | 12 passed, 3 skipped | abc1234\n- V2: faite | `x` | n/a for this part | abc1234\n- V3: `not run.sh` | ok | abc1234")].sort(), ["V1", "V2", "V3"]);
  assert.equal(notRunIn("- V1: `pnpm test` | 12 passed, 3 skipped | abc1234").size, 0);
  // `ko` et `failed` restent des fautes de forme, pas des lignes non lancées
  assert.deepEqual(doneLineIssues("- V1: ko | x | abc1234").map((i) => i.id), ["V1"]);
  assert.equal(notRunIn("- V1: ko | x | abc1234").size, 0);
});

test("une longue ligne d'espaces ne bloque pas la lecture (l'orchestrateur relit chaque compte rendu)", () => {
  for (const line of ["V1:" + " ".repeat(60000) + "x", "- V1: faite |" + " ".repeat(60000) + "x", "V1:" + "\t ".repeat(30000)]) {
    const t0 = Date.now();
    assert.deepEqual(doneLineIssues(line).map((i) => i.id), ["V1"]);
    assert.deepEqual([...doneIn(line)], []);
    assert.ok(Date.now() - t0 < 500);
  }
  // les lignes courtes se lisent comme avant, avec des espaces autour des champs
  assert.deepEqual([...doneIn("-  V1:   faite |   cmd  |  ok  |  abc1234  ")], ["V1"]);
});
