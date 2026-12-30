// T-253: on the pages « Tickets » and « Carnet », a word of one or two letters (and « .md ») retains nothing alone; the words that weigh still rank by how many a line holds.
import assert from "node:assert/strict";
import { test } from "node:test";
import { searchTickets } from "../console/engine/ticket-search.ts";
import { searchNotebook } from "../console/engine/notebook-search.ts";

const t = (key: string, title: string) => ({ key, title, status: "x", host: "h", ticketStage: "development", ticketState: "running" }) as any;
const LIST = [t("T-1", "Console : recherche des tickets"), t("T-2", "Page Tickets : la recherche"), t("T-3", "Export de la liste")];
const obs = (id: string, title: string) => ({ id, ticket: "T-1", event: "1", at: "2026-12-20T10:00:00.000Z", kind: "idea", files: [], title, text: "", urgent: false, author: "qa" }) as any;
const DATA = { host: "h", canPage: false, truncated: false, entries: [obs("o1", "Le cache de la page"), obs("o2", "Un jeton dans les journaux")], subjects: [], setAside: [] } as any;

test("tickets: words of one or two letters and .md find nothing alone, the others still rank by count", () => {
  for (const text of ["de la", "de la .md", ".md", "md"]) assert.deepEqual(searchTickets(LIST, { text }).hits, [], text);
  assert.deepEqual(searchTickets(LIST, { text: "de la recherche tickets" }).hits.map((h) => h.key).slice(0, 2).sort(), ["T-1", "T-2"]);
  assert.equal(searchTickets(LIST, { text: "T-3" }).hits[0]?.key, "T-3");
});

test("notebook: words of one or two letters find nothing alone, a number keeps its behaviour", () => {
  for (const text of ["de la", ".md"]) assert.equal(searchNotebook(DATA, { text }).counts.observations, 0, text);
  assert.deepEqual(searchNotebook(DATA, { text: "de jeton" }).hits.observations.map((h) => h.id), ["o2"]);
  assert.equal(searchNotebook(DATA, { text: "1" }).counts.observations, 2);
});
