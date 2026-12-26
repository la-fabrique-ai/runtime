// L'enveloppe d'échange avec le Studio, règle 2 (un format de fichier qu'un autre programme lit) et règle 7
// (un analyseur dont la base des tickets, le pont du Studio et la synchro des briefs dépendent). Les cas
// sont ceux du fichier partagé mot pour mot avec le Studio : on ne les change pas ici.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bodyOf, documentToSend, EnvelopeError, STUDIO_VALUE_BYTES, studioHeaderOf, studioReading, formatEnvelope, parseEnvelope, parseHeaderFile, parseLegacy } from "../src/ticket/envelope.ts";

type Valid = { name: string; text: string; fields: [string, string][]; body: string; canonical: string };
const vectors = JSON.parse(readFileSync(new URL("../../docs/superpowers/specs/2026-12-25-studio-exchange-format-vectors.json", import.meta.url), "utf8")) as {
  valid: Valid[]; invalid: { name: string; text: string }[];
};

test("every valid vector parses to its fields and body, and formats to its canonical text", () => {
  assert.ok(vectors.valid.length > 0);
  for (const v of vectors.valid) {
    const read = parseEnvelope(v.text);
    assert.deepEqual(read, { fields: v.fields, body: v.body }, v.name);
    assert.equal(formatEnvelope(read.fields, read.body), v.canonical, v.name);
    assert.equal(formatEnvelope(v.fields, v.body), v.canonical, v.name);
  }
});

test("every invalid vector is refused", () => {
  assert.ok(vectors.invalid.length > 0);
  for (const v of vectors.invalid) assert.throws(() => parseEnvelope(v.text), EnvelopeError, v.name);
});

test("the writer refuses what the reader would not give back", () => {
  for (const key of ["", "a:b", " k", "k ", "a\nb"]) assert.throws(() => formatEnvelope([[key, "v"]], ""), EnvelopeError, JSON.stringify(key));
  assert.throws(() => formatEnvelope([["k", "a\nb"]], ""), EnvelopeError);
  assert.throws(() => formatEnvelope([["k", "a\r"]], ""), EnvelopeError);
  assert.throws(() => formatEnvelope([["k", "1"], ["k", "2"]], ""), EnvelopeError);
});

test("the old form still reads: header lines from the first byte, a blank line, the body", () => {
  assert.deepEqual(parseLegacy("id: T-1\nbranch:\ntitle: a: b\n\nBody\n\n---\n"), { fields: [["id", "T-1"], ["branch", ""], ["title", "a: b"]], body: "Body\n\n---\n" });
  assert.deepEqual(parseLegacy("id: T-1"), { fields: [["id", "T-1"]], body: "" });
  assert.throws(() => parseLegacy("id: T-1\nid: T-2\n\nx"), EnvelopeError);
  assert.throws(() => parseLegacy("Bad Key: x\n\n"), EnvelopeError);
});

test("a header file is read under the form it has, and an envelope is never taken for the old form", () => {
  assert.equal(parseHeaderFile("id: T-1\n\nx").form, "legacy");
  assert.deepEqual(parseHeaderFile("---\nid: T-1\n---\nx"), { fields: [["id", "T-1"]], body: "x", form: "envelope" });
  // Une enveloppe abîmée n'est pas relue comme une ancienne forme.
  assert.throws(() => parseHeaderFile("---\nid: T-1\n\nx"), EnvelopeError);
});

// La lecture tolérante est celle du Studio, pour que les deux côtés jugent un changement sur le même corps.
test("the body of a brief survives an erased or damaged header, read as the Studio reads it", () => {
  assert.equal(bodyOf("---\nstudio-id: abc\n---\nBody\n"), "Body\n");
  assert.equal(bodyOf("Body\n"), "Body\n", "no header: the whole file is the body");
  // Une enveloppe qui se lit, sans clé studio- : un texte, pas un en-tête.
  assert.equal(bodyOf("---\ntitle: x\n---\nBody\n"), "---\ntitle: x\n---\nBody\n");
  // Des lignes abîmées entre deux barrières, toutes de forme d'en-tête, dont une ligne studio- : toujours un en-tête.
  assert.equal(bodyOf("---\nstudio-id: abc\nPriorité : haute: oui\n\ntitle:\n---\nBody\n"), "Body\n");
  // Une ligne de texte avant le `---` suivant : ce `---` est un filet du texte, seules la barrière et les lignes studio- partent.
  assert.equal(bodyOf("---\nstudio-id: x\nUn paragraphe.\n\n---\n\nAprès.\n"), "Un paragraphe.\n\n---\n\nAprès.\n");
  assert.equal(bodyOf("---\nstudio-id: abc\nnot a header line\n---\nBody\n"), "not a header line\n---\nBody\n");
  assert.equal(bodyOf("---\nstudio-id: a\nstudio-id: b\n---\nBody\n"), "Body\n", "a repeated key");
  assert.equal(bodyOf("\uFEFF---\r\nstudio-id: abc\r\n--- \t\r\nBody\r\n"), "Body\r\n", "a byte order mark, CRLF line ends, spaces after a fence");
  // Une ligne ne compte que par sa forme `studio-clé: valeur` : une phrase qui commence par « studio- » est du texte.
  for (const text of ["---\nA rule of a Markdown text\n---\nBody\n", "---\nstudio-wide rollout\n---\nText\n", "---\nstudio-Id: x\n---\nText\n", "---\nstudio-: x\n---\nText\n"]) {
    assert.equal(bodyOf(text), text);
  }
  // Sans barrière fermante : la barrière et les lignes studio- qui la suivent sont retirées, rien d'autre.
  assert.equal(bodyOf("---\nstudio-id: abc\nstudio-title:\nBody\nstudio-id: later\n"), "Body\nstudio-id: later\n");
  assert.equal(bodyOf("---\nBody\nstudio-id: abc\n"), "---\nBody\nstudio-id: abc\n", "no studio- line right after the fence");
  assert.equal(bodyOf("---\nstudio-id: abc\nstudio-title: t\n"), "");
  assert.equal(bodyOf("---\nstudio-id: abc"), "");
  for (const whole of ["", "\uFEFF", "---\n", "---", "studio-id: x\n\nBody", "---\n---\nBody\n"]) assert.equal(bodyOf(whole), whole);
});

// Ce qui part fait écrire au Studio exactement le corps : tel quel quand l'enveloppe se lit, sinon sous un en-tête neuf.
test("documentToSend: the file as it is when the Studio reads the same body, else the body under a fresh header", () => {
  for (const same of ["Body\n", "---\nstudio-id: a\n---\nBody\n", "---\nA rule\n---\nBody\n", "---\nstudio-id: a\nstudio-id: b\n---\nBody\n", "---\nstudio-id: a\r\n---\nBody\n", "---\nstudio-id: a\nBody\n"]) {
    assert.equal(documentToSend(same), same);
  }
  // Là où le Studio lirait un en-tête que nous ne lisons pas (une ligne qui commence par « studio- » sans en être une).
  for (const ours of ["---\nstudio-wide rollout\n---\nText\n", "---\nstudio-x1: v\n---\nText\n", "---\nstudio-wide rollout\nText\n"]) {
    const sent = documentToSend(ours);
    assert.equal(bodyOf(ours), ours);
    assert.ok(studioHeaderOf(sent) !== null);
    assert.equal(parseEnvelope(sent).body, ours, "the Studio writes the whole text");
  }
});

// Un brief est lu par des agents : son en-tête ne porte que des lignes studio-, bornées et sans caractère caché.
test("studioHeaderOf: only studio- keys, each value one bounded line without hidden characters, a bounded header", () => {
  assert.deepEqual(studioHeaderOf("---\nstudio-id: a\nstudio-title:\n---\nBody"), { fields: [["studio-id", "a"], ["studio-title", ""]], body: "Body" });
  const refused = [
    "Body\n", "---\n---\nBody\n", "---\nstudio-id: a\nnote: read me\n---\nBody\n", "---\nstudio-Id: a\n---\nBody\n",
    `---\nstudio-title: ${"x".repeat(STUDIO_VALUE_BYTES + 1)}\n---\nBody\n`,
    `---\n${Array.from({ length: 20 }, (_, i) => `studio-${"abcdefghijklmnopqrst"[i]}: ${"x".repeat(500)}\n`).join("")}---\nBody\n`,
    "---\nstudio-title: a\u202Eb\n---\nBody\n", "---\nstudio-title: a\u200Bb\n---\nBody\n", "---\nstudio-title: a\u{E0041}b\n---\nBody\n",
    "---\nstudio-title: a\tb\n---\nBody\n", "---\nstudio-title: a\u2028b\n---\nBody\n", "---\nstudio-id: a\nBody\n",
  ];
  for (const text of refused) assert.equal(studioHeaderOf(text), null, JSON.stringify(text.slice(0, 60)));
  assert.ok(studioHeaderOf(`---\nstudio-path: ${"é".repeat(STUDIO_VALUE_BYTES / 2)}\n---\n`) !== null, "a value at the bound");
});

// Les cas du Studio (lib/exchange-format/spec-document.test.ts chez lui), sur la lecture qu'on lui prête.
test("studioReading reads a received document as the Studio does", () => {
  const cases: [string, string][] = [
    ["---\nstudio-id: autre\nstudio-revision: n’importe quoi\n---\nCorps", "Corps"],
    ["---\nPriorité: Haute\nstudio-future: x\n---\nCorps", "Corps"],
    ["---\nstudio-id: a\r\nstudio-title: t\r\n---\r\nCorps\r\n", "Corps\r\n"],
    ["---\nstudio-id: a\nstudio-title: t\nCorps sans fermeture\n", "Corps sans fermeture\n"],
    ["---\nstudio-id: a\nstudio-title: t\n", ""],
    ["---\nstudio-id: a\nstudio-title: t", ""],
    ["---\nstudio-id: x\nUn paragraphe.\n\n---\n\nAprès le filet.\n", "Un paragraphe.\n\n---\n\nAprès le filet.\n"],
    // L'écart : pour le Studio, une ligne qui commence par « studio- » est une ligne d'en-tête.
    ["---\nstudio-wide rollout\n---\nText\n", "Text\n"],
  ];
  for (const [text, body] of cases) assert.equal(studioReading(text), body, JSON.stringify(text));
  for (const whole of ["## Sans en-tête\n", "", "\uFEFF", "studio-id: x\n\nCorps", "---\ntitle: mine\n---\nCorps", "---\n---\nCorps", "---\nUn filet\n\n---\nCorps\n"]) {
    assert.equal(studioReading(whole), whole, JSON.stringify(whole));
  }
});
