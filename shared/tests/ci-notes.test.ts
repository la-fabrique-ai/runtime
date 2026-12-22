// Les notes de CI du ticket (T-127.3) : ce que le tour relit pour décider, et que seule l'orchestrateur peut écrire.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Comment } from "../src/ticket/model.ts";
import { ciEntries, ciNoteText, ciReviewOf, redStreak } from "../src/ticket/ci-notes.ts";

const c = (author: string, kind: Comment["kind"], text: string, n = 1): Comment => ({ id: `c${n}`, ticket: "T-1", author, kind, subtask: null, at: "2026-12-22T10:00:00.000Z", text, gesture: null, by: null });
const tip = "a".repeat(40);
const red = (t = tip) => ciNoteText({ kind: "red", branch: "agent/T-1.1", tip: t, base: null, reason: null, exitCode: 1 });

test("une note de CI n'est lue que de l'orchestrateur, en note : un exécuteur ne peut pas se déclarer vert", () => {
  const green = ciNoteText({ kind: "green", branch: "agent/T-1.1", tip, base: tip, reason: null, exitCode: null });
  assert.equal(ciEntries([c("agent-executor-1", "note", green), c("orchestrator", "detail", green), c("agent-executor-1", "message", green)]).length, 0);
  assert.deepEqual(ciEntries([c("orchestrator", "note", green)]).map((e) => [e.kind, e.branch, e.tip, e.base]), [["green", "agent/T-1.1", tip, tip]]);
});

test("trois rouges de suite : un vert ou une retenue remet le compte à zéro, un non vérifié n'y change rien", () => {
  const un = ciNoteText({ kind: "unverified", branch: "agent/T-1.1", tip, base: null, reason: "timeout", exitCode: null });
  const held = ciNoteText({ kind: "held", branch: "agent/T-1.1", tip, base: null, reason: null, exitCode: null });
  const ok = ciNoteText({ kind: "green", branch: "agent/T-1.1", tip, base: null, reason: null, exitCode: null });
  const streak = (...t: string[]) => redStreak(ciEntries(t.map((x, i) => c("orchestrator", "note", x, i))), "agent/T-1.1");
  assert.equal(streak(red(), un, red()), 2);
  assert.equal(streak(red(), ok, red()), 1);
  assert.equal(streak(red(), red(), held, red()), 1);
});

test("le compte rendu : la base rouge en tête de l'attention, jamais de ligne sans note de CI", () => {
  assert.deepEqual(ciReviewOf([]), { attention: [], verified: [] });
  const base = ciNoteText({ kind: "base-red", branch: "origin/main", tip, base: null, reason: null, exitCode: 1 });
  const r = ciReviewOf([c("orchestrator", "note", base)]);
  assert.equal(r.attention.length, 1);
  assert.match(r.attention[0]!, /red on the ticket's base/);
});

test("une base rouge puis une branche vérifiée : le compte rendu ne dit plus la base rouge", () => {
  const base = ciNoteText({ kind: "base-red", branch: "origin/main", tip, base: null, reason: null, exitCode: 1 });
  const green = ciNoteText({ kind: "green", branch: "agent/T-1.1", tip, base: tip, reason: null, exitCode: null });
  const r = ciReviewOf([c("orchestrator", "note", base, 1), c("orchestrator", "note", green, 2)]);
  assert.deepEqual(r.attention, []);
  assert.equal(r.verified.length, 1);
  assert.match(r.verified[0]!, /agent\/T-1\.1: green/);
  // une base rouge plus récente que la branche reste dite
  assert.match(ciReviewOf([c("orchestrator", "note", green, 1), c("orchestrator", "note", base, 2)]).attention[0]!, /red on the ticket's base/);
});

test("une base rouge puis une base verte, sans note de branche : le compte rendu ne dit plus la base rouge", () => {
  const base = ciNoteText({ kind: "base-red", branch: "origin/main", tip, base: null, reason: null, exitCode: 1 });
  const ok = ciNoteText({ kind: "base-green", branch: "origin/main", tip, base: null, reason: null, exitCode: null });
  const r = ciReviewOf([c("orchestrator", "note", base, 1), c("orchestrator", "note", ok, 2)]);
  assert.deepEqual(r.attention, []);
  assert.doesNotMatch(r.verified.join("\n"), /base is red/);
});
