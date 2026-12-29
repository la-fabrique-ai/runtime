// The search of the page « Carnet » (T-213.1): our settings and our wiring of the library, not the library. The closed fields, the bounds, a hostile text not interpreted, the counts of
// the tabs that follow the search and ignore the filters, a ticket number typed first.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_SEARCH } from "../console/engine/ticket-search.ts";
import { searchNotebook } from "../console/engine/notebook-search.ts";

const obs = (id: string, ticket: string, title: string, more: Record<string, unknown> = {}) =>
  ({ id, ticket, event: "1", at: "2026-12-20T10:00:00.000Z", kind: "idea", files: [], title, text: "", urgent: false, author: "qa", ...more }) as any;
const subject = (id: string, title: string, more: Record<string, unknown> = {}) =>
  ({ id, title, kind: "old-defect", files: [], text: "", importance: "low", urgent: false, state: "open", observations: [], at: "2026-12-20T10:00:00.000Z", ...more }) as any;
const DATA = {
  host: "h", canPage: true, truncated: false, notReturned: 7,
  entries: [
    obs("o1", "T-38", "Un test attend une seconde réelle", { kind: "old-defect", files: ["web/tests/wait.test.ts"] }),
    obs("o2", "T-52", "Le cache n’est jamais vidé", { kind: "improvement", text: "Le magasin garde les lignes lues." }),
    obs("o3", "T-75", "Un jeton reste dans les journaux", { kind: "vulnerability" }),
    obs("o4", "T-12", "Montrer l’âge de la lecture"),
  ],
  pending: ["o2", "o3"],
  subjects: [
    subject("s1", "Un test attend une seconde réelle", { importance: "high", observations: ["o1"], files: ["web/tests/wait.test.ts"] }),
    subject("s2", "Un jeton dans les journaux", { kind: "vulnerability", importance: "medium", observations: ["o3"] }),
    subject("s3", "Fermé", { state: "dismissed" }),
  ],
  setAside: [{ observation: "o4", reason: "covered", ref: "T-26", at: "2026-12-21T10:00:00.000Z" }, { observation: "gone", reason: "vague", ref: null, at: "2026-12-21T10:00:00.000Z" }],
} as any;
const ids = (text: string, tab: "subjects" | "pending" | "observations" | "setAside", more: object = {}) => searchNotebook(DATA, { text, ...more }).hits[tab].map((h) => h.id);

test("title, text and files are searched, a typo and accents do not matter", () => {
  assert.equal(ids("seconde reelle", "observations")[0], "o1");
  assert.deepEqual(ids("magasin", "observations"), ["o2"]);
  assert.deepEqual(ids("wait.test", "subjects"), ["s1"]);
  assert.deepEqual(ids("jeton", "subjects"), ["s2"]);
});

test("nothing typed is an empty answer, a text of control characters too", () => {
  for (const text of ["", "   ", "\u0000\u0007\n"]) {
    const r = searchNotebook(DATA, { text });
    assert.deepEqual(Object.values(r.counts), [0, 0, 0, 0]);
    assert.equal(r.text, "");
  }
});

test("the text is cut at 80 characters, normalized, controls become spaces", () => {
  assert.equal(searchNotebook(DATA, { text: "a".repeat(500) }).text.length, MAX_SEARCH);
  assert.equal(searchNotebook(DATA, { text: "jeton\u0000journaux" }).text, "jeton journaux");
  assert.deepEqual(ids("jeton\u0007journaux", "subjects"), ["s2"]);
});

test("a hostile text is a plain pattern: no extended syntax, no pattern, no path", () => {
  for (const text of ["!jeton", "^jeton", "'jeton", "jeton|cache", "=jeton", "(.*)+$", "[a-z]", "../../etc/passwd", "$(id)", "`id`", "*"]) {
    assert.doesNotThrow(() => searchNotebook(DATA, { text }));
  }
  assert.deepEqual(ids("!zzzzzz", "observations"), []);
  assert.deepEqual(ids(".*", "observations"), [], "a pattern matches nothing by being one");
});

test("the counts of the tabs follow the search and ignore the filters", () => {
  const plain = searchNotebook(DATA, { text: "jeton" });
  const filtered = searchNotebook(DATA, { text: "jeton", kind: "idea", importance: "high" });
  assert.deepEqual(filtered.counts, plain.counts);
  assert.deepEqual(plain.counts, { subjects: 1, pending: 1, observations: 1, setAside: 0 });
  assert.deepEqual(filtered.hits.subjects, []);
  assert.deepEqual(filtered.hits.observations, []);
  assert.deepEqual(searchNotebook(DATA, { text: "jeton", kind: "vulnerability" }).hits.observations.map((h) => h.id), ["o3"]);
});

test("only the open subjects are searched; a set-aside line is found by its observation or its cover", () => {
  assert.deepEqual(ids("fermé", "subjects"), []);
  assert.deepEqual(ids("âge lecture", "setAside"), ["o4"]);
  assert.deepEqual(ids("T-26", "setAside"), ["o4"]);
});

test("a ticket number typed puts its lines first, « 38 » as « T-38 », compared whole", () => {
  for (const text of ["38", "T-38", "t-38"]) assert.equal(ids(text, "observations")[0], "o1");
  assert.equal(ids("T-38", "subjects")[0], "s1");
  assert.notEqual(ids("3", "observations")[0], "o1");
});

test("the answer says what it ran on", () => {
  assert.deepEqual(searchNotebook(DATA, { text: "jeton" }).read, { observations: 4, missing: 7, canPage: true });
});
