// T-155 : le texte d'une pull request à défaut accepté est celui que le programme complète. Règle 1 (un défaut de sécurité n'est
// jamais nommé dans une pull request : ce que le code contrôle, une ligne recopiée telle quelle) et 7 (logique de plusieurs appelants).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ACCEPTED_PR_SENTENCE, acceptanceNote, acceptancesOf, acceptedObservations, acceptedPrText, namesSecurityDefect } from "../src/ticket/accept.ts";

const sec = { subtask: "T-1.1", text: "the token endpoint answers without checking the caller", security: true as const };
const plain = { subtask: "T-1.1", text: "the list is not sorted" };

test("a security defect copied in a text is seen, a plain defect is not a security one", () => {
  assert.equal(namesSecurityDefect("It says: The token endpoint  answers without checking the caller.", [sec]), true);
  assert.equal(namesSecurityDefect("the list is not sorted", [plain]), false);
  assert.equal(namesSecurityDefect("Adds a column.", [sec, plain]), false);
});

test("the text keeps the QA's words, loses a copied security defect, and ends with the fixed sentence once", () => {
  const kept = acceptedPrText({ title: "feat: list", body: "Adds a list." }, "The list", [plain]);
  assert.equal(kept.body, `Adds a list.\n\n${ACCEPTED_PR_SENTENCE}`);
  assert.equal(acceptedPrText({ title: kept.title, body: kept.body }, "The list", [plain]).body, kept.body);
  const cleaned = acceptedPrText({ title: "feat: list", body: `Adds a list. ${sec.text}.` }, "The list", [sec]);
  assert.equal(cleaned.body, ACCEPTED_PR_SENTENCE);
  assert.equal(acceptedPrText(null, "The list", [plain]).title, "The list");
});

test("the trace is read back with who and the defects; many defects are grouped within the bounds of an entry, with stable ids", () => {
  const note = acceptanceNote(5, "alice", [sec, plain]);
  const [a] = acceptancesOf([{ id: "c", at: "2026-12-24T10:00:00.000Z", author: "orchestrator", kind: "note", subtask: null, text: note } as never]);
  assert.deepEqual([a!.event, a!.by, a!.defects.map((d) => d.security === true)], [5, "alice", [true, false]]);
  const many = Array.from({ length: 50 }, (_, i) => ({ subtask: "T-1.1", text: `${"x".repeat(7_000)} ${i}` }));
  const out = acceptedObservations("T-1", 5, "alice", many);
  assert.ok(out.length > 1 && out.every((e) => Buffer.byteLength(e.observation.text) <= 8_192));
  assert.deepEqual(out.map((e) => e.id), acceptedObservations("T-1", 5, "alice", many).map((e) => e.id));
});
