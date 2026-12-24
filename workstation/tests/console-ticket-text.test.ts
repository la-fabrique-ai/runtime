// T-147 : la console montre le résumé de la QA comme une donnée (un bloc que son texte ne ferme pas), jamais comme du markdown vivant.
import { test } from "node:test";
import assert from "node:assert/strict";
import { consoleTicketText } from "../console/engine/ticket-text.ts";

test("the QA's summary is shown in a block its text cannot close, named as an agent's text", () => {
  const out = consoleTicketText("plan text", { summary: "see [x](https://a.example) ```\n![i](https://b.example)" });
  assert.match(out, /^Summary written by the QA/);
  const fence = out.split("\n").find((l) => /^`+$/.test(l))!;
  assert.ok(fence.length >= 4, "the fence is longer than any run of backticks in the text");
});

test("a ticket without a QA summary keeps its own text", () => {
  for (const d of [null, undefined, {}, { summary: null }]) assert.equal(consoleTicketText("plan text", d), "plan text");
});
