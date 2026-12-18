import { test } from "node:test";
import assert from "node:assert/strict";
import { helloResult } from "../src/workstation-api/results.ts";

// Règle 1 : le commit de `hello` vient de l'hôte, il est passé à git et imprimé : seul un identifiant de commit passe.
const parse = (commit: unknown) => helloResult.parse({ protocol: 1, commit, verbs: [] }).commit;

test("hello keeps a hexadecimal commit id", () => {
  const sha = "a".repeat(40);
  assert.equal(parse(sha), sha);
  assert.equal(parse("0".repeat(64)), "0".repeat(64));
  assert.equal(parse(null), null);
});

test("hello treats anything else as no commit", () => {
  for (const bad of ["--upload-pack=evil", "main", "abc123", "A".repeat(40), `${"a".repeat(40)}\n`, `${"a".repeat(40)}\u001b[2J`, ""]) {
    assert.equal(parse(bad), null, JSON.stringify(bad));
  }
});
