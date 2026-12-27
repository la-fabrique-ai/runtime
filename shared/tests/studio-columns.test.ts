// Les colonnes d'une base dans l'en-tête d'un brief : ce qu'un en-tête accepte (règle 1), ce que le fichier en garde (règle 7).
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatEnvelope, studioHeaderOf, type Field } from "../src/ticket/envelope.ts";
import { cleanColumns, COLUMN_VALUE_BYTES, columnsAccepted, columnsBytes, COLUMNS_BYTES } from "../src/ticket/studio-columns.ts";

const head = (...columns: Field[]) => formatEnvelope([["studio-id", "a"], ["studio-properties-revision", "r"], ...columns], "Body\n");

test("studioHeaderOf takes columns after studio-properties-revision only, bounded and without hidden characters", () => {
  assert.equal(studioHeaderOf(head(["Priorité", "Haute"], ["Note libre", ""]))?.body, "Body\n");
  assert.equal(studioHeaderOf("---\nstudio-id: a\nPriorité: Haute\n---\nBody\n"), null, "no mark");
  assert.equal(studioHeaderOf("---\nPriorité: Haute\nstudio-properties-revision: r\n---\nBody\n"), null, "before the mark");
  for (const bad of [["studio-path", "x"], ["Note", "a\u202Eb"], ["No\u200Bte", "a"], ["Note", "x".repeat(COLUMN_VALUE_BYTES + 1)]] as Field[]) {
    assert.equal(studioHeaderOf(head(bad)), null, JSON.stringify(bad[0]));
  }
  const many = Array.from({ length: 11 }, (_, i): Field => [`C${i}`, "x".repeat(COLUMN_VALUE_BYTES)]);
  assert.equal(studioHeaderOf(head(...many)), null, "the whole is bounded");
});

test("cleanColumns gives lines the header accepts, whatever it is given, and leaves a short value as it is", () => {
  assert.deepEqual(cleanColumns([["Note", "as is"], ["Longue", "é".repeat(2000)]]), [["Note", "as is"], ["Longue", "é".repeat(2000)]]);
  const given: Field[][] = [
    [["Note", "x".repeat(20_000)]],
    [["a\u200B", "1"], ["a", "2"], ["\u200B", "3"], ["studio-\u200Bid", "4"], ["\u200Bstudio-id", "5"]],
    Array.from({ length: 3000 }, (_, i): Field => [`Column ${i} ${"n".repeat(80)}`, "\u{1F600}".repeat(500)]),
  ];
  for (const columns of given) {
    const out = cleanColumns(columns);
    assert.ok(columnsAccepted(out) && columnsBytes(out) <= COLUMNS_BYTES && out.length > 0);
    assert.ok(studioHeaderOf(head(...out)) !== null);
  }
  assert.deepEqual(cleanColumns(given[1]!), [["a", "1"]]);
  assert.ok(cleanColumns(given[0]!)[0]![1].endsWith("…"));
});
