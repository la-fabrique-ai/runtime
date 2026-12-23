// T-147 : le texte qu'une lecture montre d'un ticket : le résumé de la QA s'il y en a un, sinon celui du ticket.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ticketText } from "../src/ticket/dossier-text.ts";

test("the QA's summary replaces the ticket's text; anything else leaves it", () => {
  assert.equal(ticketText("plan text", { summary: " QA text \n" }), "QA text");
  for (const d of [null, undefined, {}, { summary: null }, { summary: "  " }]) assert.equal(ticketText("plan text", d), "plan text");
});
