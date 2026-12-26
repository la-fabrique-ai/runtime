// Les mots des priorités (T-134), règle 7 : un analyseur dont la commande dépend. Le nombre reste la donnée.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePriority, priorityWord } from "../src/ticket/priority-words.ts";

test("a word or a number gives the same number, whatever the case; anything else is null", () => {
  assert.deepEqual(["urgent", "HIGH", " normal ", "low", "none"].map(parsePriority), [1, 2, 3, 4, 0]);
  assert.deepEqual(["urgente", "haute", "normale", "basse", "aucune"].map(parsePriority), [1, 2, 3, 4, 0]);
  assert.deepEqual(["0", "1", "2", "3", "4"].map(parsePriority), [0, 1, 2, 3, 4]);
  for (const bad of ["", "5", "-1", "1.5", "P1", "soon", "10"]) assert.equal(parsePriority(bad), null, bad);
});

test("every number from 0 to 4 has a word that parses back to it; a number from a newer host stays a number", () => {
  for (const n of [0, 1, 2, 3, 4]) assert.equal(parsePriority(priorityWord(n)), n);
  assert.equal(priorityWord(7), "7");
});
