import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDocument, parseDocument } from "../src/tickets/header.ts";

test("aller-retour avec un corps qui ressemble à un en-tête", () => {
  const fields = { id: "T-1", status: "open" };
  const body = "status: done\n\nsuite\n\n\nfin\n";
  assert.deepEqual(parseDocument(formatDocument(fields, body)), { fields, body });
});

test("une valeur vide revient en chaîne vide", () => {
  const { fields } = parseDocument(formatDocument({ branch: "" }, "x"));
  assert.equal(fields.branch, "");
});

test("sans ligne vide, tout est en-tête", () => {
  assert.deepEqual(parseDocument("id: T-1"), { fields: { id: "T-1" }, body: "" });
});

test("une clé répétée est refusée", () => {
  assert.throws(() => parseDocument("id: T-1\nid: T-2\n\nx"), /repeated/);
});

test("une ligne qui n'est pas un champ est refusée, par son numéro, sans citer son texte", () => {
  assert.throws(
    () => parseDocument("id: T-1\nun texte libre\n\nx"),
    (e: Error) => /header line 2 /.test(e.message) && !e.message.includes("texte libre"),
  );
});

test("formatDocument refuse un saut de ligne dans une valeur", () => {
  assert.throws(() => formatDocument({ title: "x\nstatus: done" }, ""), /newline/);
});

test("formatDocument refuse une clé invalide", () => {
  assert.throws(() => formatDocument({ "Bad Key": "x" }, ""), /key/);
});

test("aller-retour avec un séparateur de ligne Unicode dans une valeur", () => {
  const fields = { title: "a b c" };
  assert.deepEqual(parseDocument(formatDocument(fields, "x")), { fields, body: "x" });
});
