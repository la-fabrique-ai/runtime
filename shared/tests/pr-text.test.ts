import { test } from "node:test";
import assert from "node:assert/strict";
import { eatenWordSign } from "../src/safe-text/pr-text.ts";

// T-97 (règle 7 : une logique dont l'hôte et `forge ship` dépendent) : une forme acceptée et une forme refusée par cas ; on lit le genre du signe, pas ses mots.
const kind = (t: string) => eatenWordSign(t)?.kind ?? null;

test("two spaces after a final period, or after the quote sign, are accepted", () => {
  assert.equal(kind("It works.  Then it stops."), null);
  assert.equal(kind(">  quoted line"), null);
  assert.equal(kind("> >   nested quote.  Again"), null);
});

test("a code block, an indented line and a table are not read", () => {
  assert.equal(kind("```\nx  =  1\n```"), null);
  assert.equal(kind("    a  b"), null);
  assert.equal(kind("| a  b | c , , d |"), null);
  assert.equal(kind("1.  one\n-  two"), null);
});

test("any other double space between words is a double-space sign", () => {
  assert.equal(kind("Fixes an  session"), "double-space");
  assert.equal(kind("> quoted  twice"), "double-space");
  assert.equal(kind("end,  then more"), "double-space");
});

test("a hole stays refused: #602, commas, an empty item", () => {
  assert.equal(kind("Critical files touched: , , , : human review"), "hole");
  assert.equal(kind("a,, b"), "hole");
  assert.equal(kind("> Critical files touched: , ,"), "hole");
  assert.equal(kind("Files:\n- \n- a.ts"), "empty-item");
});
