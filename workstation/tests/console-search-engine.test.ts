// The search of the page « Tickets » (T-178.2), on a list of example tickets: our settings and our wiring of the library, not the library. The cases the brief names
// (a typo, a plural, accents and case, the order of the words, a number typed), the closed list of fields, and the boundary: the text typed is bounded and is not interpreted.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_SEARCH, searchTickets } from "../console/engine/ticket-search.ts";

const t = (key: string, title: string, more: Record<string, unknown> = {}) => ({ key, title, status: "x", host: "h", ticketStage: "development", ticketState: "running", ...more }) as any;
const LIST = [
  t("T-38", "Export CSV des commandes", { briefs: ["Exports/brief.md"], ticketState: "you" }),
  t("T-52", "Export des factures en PDF", { briefs: ["Exports CSV et PDF/brief.md"] }),
  t("T-50", "Export des avoirs", { briefs: ["Exports/brief.md"], ticketState: "waiting" }),
  t("T-12", "Gérer les factures impayées", { briefs: ["facturation/brief.md"], ticketStage: "done" }),
  t("T-138", "Refonte du tableau de bord", { briefs: ["dashboard/brief.md"] }),
  t("T-7", "Éditeur de modèles", { ticketStage: "cancelled" }),
  t("T-9", "Page de connexion", { description: "exprot csv facture", spec: "exprot csv", briefs: ["Accès/brief.md"] }),
  t("T-60", "Notifications par courriel"),
];
const keys = (text: string, more: Record<string, unknown> = {}) => searchTickets(LIST, { text, ...more }).hits.map((h) => h.key);

test("« exprot csv » finds « Export CSV des commandes » first", () => {
  assert.equal(keys("exprot csv")[0], "T-38");
});

test("a plural, accents and case do not matter", () => {
  assert.ok(keys("facture").includes("T-12"));
  assert.deepEqual(keys("EDITEUR"), ["T-7"]);
  assert.deepEqual(keys("éditeur"), ["T-7"]);
  assert.deepEqual(keys("acces"), ["T-9"], "the brief's name is searched, without its accent");
});

test("the order of the words does not matter", () => {
  assert.equal(keys("csv export")[0], "T-38");
  assert.equal(keys("commandes export")[0], "T-38");
});

test("a number typed puts that ticket first, « T-38 » as « 38 » and « t-38 »", () => {
  for (const text of ["38", "T-38", "t-38"]) assert.equal(keys(text)[0], "T-38");
  assert.equal(keys("12")[0], "T-12");
  assert.notEqual(keys("3")[0], "T-38", "a number is compared whole: 3 is not 38");
});

test("it searches the number, the title and the brief's name and no other field of a ticket", () => {
  // T-9 holds « exprot csv facture » in fields that are not given to the library: it is found by none of those words.
  for (const text of ["exprot csv", "facture", "csv"]) assert.ok(!keys(text).includes("T-9"), text);
  assert.ok(keys("exports").includes("T-50"), "the brief's name is searched");
});

test("the passages found are in the title as shown, for the screen to mark", () => {
  const hit = searchTickets(LIST, { text: "exprot csv" }).hits.find((h) => h.key === "T-38")!;
  const title = "Export CSV des commandes";
  assert.deepEqual(hit.title.map((p) => title.slice(p.from, p.to).toLowerCase()), ["export", "csv"]);
  for (const h of searchTickets(LIST, { text: "export" }).hits) for (const p of h.title) assert.ok(p.from >= 0 && p.to > p.from);
});

test("the filter and the brief narrow what is found, and the counts hold each filter's share", () => {
  const all = searchTickets(LIST, { text: "export" });
  assert.equal(all.total, LIST.length);
  assert.equal(all.counts.all, all.hits.length);
  assert.equal(all.counts.you, 1);
  assert.equal(all.counts.waiting, 1);
  assert.equal(all.counts.running, 1);
  const you = searchTickets(LIST, { text: "export", filter: "you" });
  assert.deepEqual(you.hits.map((h) => h.key), ["T-38"]);
  assert.equal(you.counts.all, all.counts.all, "the counts ignore the filter");
  const briefed = searchTickets(LIST, { text: "export", brief: "Exports" });
  assert.deepEqual(briefed.hits.map((h) => h.key).sort(), ["T-38", "T-50"]);
  assert.equal(briefed.total, 2);
});

test("a search that finds nothing, or nothing typed, gives no hit", () => {
  assert.deepEqual(keys("zzzzqq"), []);
  assert.deepEqual(searchTickets(LIST, { text: "   " }).hits, []);
});

// ---- the boundary: the text typed is data ----------------------------------------------------------------------------------------

test("the text is bounded", () => {
  const reply = searchTickets(LIST, { text: `export ${"x".repeat(5_000)}` });
  assert.ok(reply.text.length <= MAX_SEARCH);
});

test("the text is not interpreted: the library's extended syntax and regular expression characters are plain letters", () => {
  for (const text of ["^Export", "!csv", "'export", "export | csv", ".*", "(", "[a-z]+", "\\", "a{2,}", "\u0000export"]) {
    assert.doesNotThrow(() => searchTickets(LIST, { text }), text);
  }
  assert.deepEqual(keys(".*"), [], "« .* » matches nothing, as a pattern it would match all");
  assert.deepEqual(keys("!csv").includes("T-38"), keys("csv").includes("T-38"), "« ! » is not a negation");
});

test("a title or a brief's name changes no filter and no count", () => {
  const odd = [t("T-1", "Terminé annulé à vous", { briefs: ["done/x.md"] })];
  const reply = searchTickets(odd, { text: "termine" });
  assert.equal(reply.counts.done, 0);
  assert.equal(reply.counts.you, 0);
  assert.equal(reply.counts.running, 1);
});
