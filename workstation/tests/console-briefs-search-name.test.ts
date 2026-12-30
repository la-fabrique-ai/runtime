// T-253: the search of the page « Briefs » finds the brief a name names, a piece as it is first, and keeps a brief only when every word typed looks like it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { summaryOf } from "../../shared/src/console-engine/brief-summary.ts";
import type { DepositedBrief } from "../console/engine/contract.ts";
import { searchBriefs } from "../console/engine/briefs-search.ts";

const brief = (name: string, title: string, tickets: { key: string; status: string }[] = []): DepositedBrief => ({
  key: `notes/${name}`, set: "notes", name, kind: "file", files: 1, title, version: 1, tickets: tickets.map((t) => ({ key: t.key, title: "x", status: t.status })),
  summary: summaryOf(tickets.map((x) => ({ key: x.key, status: x.status, phase: x.status }))),
});
const A = "nouvelle-console-equipe-les-tickets-qui-vous-attendent-ont-leur-bande.md";
const DEPOSITED = [
  brief(A, "Équipe : les tickets qui vous attendent ont leur bande", [{ key: "T-38", status: "dev" }]),
  brief("nouvelle-console-equipe-les-tickets-qui-vous-attendent.md", "Équipe, les tickets"),
  brief("nouvelle-console-page-briefs-les-filtres.md", "Briefs : les filtres qui restent"),
  brief("nouvelle-console-carnet-les-notes-qui-ont-un-sujet.md", "Carnet des notes"),
  brief("export-csv.md", "Export a report in CSV"),
];
const LOCAL = { host: "h", status: "ok" as const, folder: "f", set: "notes", current: 0, entries: [
  { name: A, kind: "file" as const, files: 1, title: "Même brief, sur ce poste", state: "new" as const, seen: null, host: null },
  { name: "nouvelle-console-les-reglages-qui-restent.md", kind: "file" as const, files: 1, title: "Réglages", state: "new" as const, seen: null, host: null },
] };
const search = (text: string) => searchBriefs(LOCAL, DEPOSITED, { text });

test("a name typed gives that brief and what bears the same name, with or without .md, a folder bar, capitals", () => {
  for (const text of [A, A.replace(/\.md$/, ""), `${A}/`, A.toUpperCase(), A.replace(/-/g, " ").replace(/ md$/, "")]) {
    const r = search(text);
    assert.deepEqual([r.deposited, r.local], [[`notes/${A}`], [A]], text);
    assert.equal(r.counts.all, 2);
  }
});

test("a piece of a name or of a title comes first as it is", () => {
  assert.deepEqual(search("ont-leur-bande").deposited[0], `notes/${A}`);
  assert.deepEqual(search("tickets qui vous attendent").deposited.slice(0, 2).sort(), [`notes/${A}`, "notes/nouvelle-console-equipe-les-tickets-qui-vous-attendent.md"].sort());
});

test("every word typed must look like the brief; a typo is still allowed", () => {
  assert.deepEqual(search("export bande").deposited, []);
  assert.deepEqual(search("chekout export").deposited, []);
  assert.deepEqual(search("exprot csv").deposited, ["notes/export-csv.md"]);
});

test("words that weigh nothing hold nothing alone", () => {
  for (const text of ["md", ".md", "le un", "md a"]) assert.deepEqual([search(text).deposited, search(text).local, search(text).counts.all], [[], [], 0], text);
});

test("a ticket number keeps its way: the briefs of that ticket", () => {
  assert.deepEqual(search("38").deposited, [`notes/${A}`]);
  assert.deepEqual(search("T-38").deposited, [`notes/${A}`]);
});

test("an entry of this machine that does not answer is not given, and the counts say what was kept", () => {
  const r = search("reglages");
  assert.deepEqual(r.local, ["nouvelle-console-les-reglages-qui-restent.md"]);
  assert.deepEqual(r.deposited, []);
  assert.deepEqual(r.counts, { all: 1, toSend: 1, awaits: 0, running: 0, done: 0, none: 0 });
});
