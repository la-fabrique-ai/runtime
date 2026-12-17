// La logique partagée d'une entrée de jeu : le texte principal d'un dossier et l'état d'une entrée
// d'après ses tickets (règle 7 : la console, forge briefs et le Pilote la lisent).
import { test } from "node:test";
import assert from "node:assert/strict";
import { briefEntries, entryState, mainText, orphanTickets, ticketsOfEntry, type BriefFile } from "../src/ticket/brief-entries.ts";

const f = (path: string, text = true): BriefFile => ({ path, bytes: 10, text });

test("the main text of a folder: brief.md, then README.md, then the only markdown", () => {
  assert.equal(mainText([f("a.md"), f("brief.md"), f("README.md")]), "brief.md");
  assert.equal(mainText([f("a.md"), f("Readme.MD")]), "Readme.MD");
  assert.equal(mainText([f("design.pdf", false), f("notes.md")]), "notes.md");
});

test("no main text is guessed: several markdown, none, a non-text file, or one only in a sub-folder", () => {
  assert.equal(mainText([f("a.md"), f("b.md")]), null);
  assert.equal(mainText([f("script.sh")]), null);
  assert.equal(mainText([f("brief.md", false)]), null);
  assert.equal(mainText([f("docs/brief.md")]), null);
  assert.equal(mainText([]), null);
});

test("entries: a root file, a folder with its main text and annexes, a folder without one", () => {
  const entries = briefEntries([
    f("solo.md"), f("pdf.pdf", false), f("dossier/brief.md"), f("dossier/design.md"), f("dossier/img/a.png", false), f("vague/a.md"), f("vague/b.md"),
  ]);
  assert.deepEqual(entries.map((e) => [e.name, e.kind, e.main]), [
    ["dossier", "folder", "dossier/brief.md"], ["pdf.pdf", "file", "pdf.pdf"], ["solo.md", "file", "solo.md"], ["vague", "folder", null],
  ]);
  assert.deepEqual(entries[0]!.annexes, ["dossier/design.md", "dossier/img/a.png"]);
  assert.deepEqual(entries[3]!.annexes, ["vague/a.md", "vague/b.md"]);
  assert.deepEqual(briefEntries([]), []);
});

test("the state of an entry comes from the tickets that cite it, a path in a folder counting for the folder", () => {
  const tickets = [
    { id: "T-1", status: "done", paths: ["s/dossier/design.md"] },
    { id: "T-2", status: "cancelled", paths: ["s/dossier/brief.md"] },
    { id: "T-3", status: "in-progress", paths: ["s/solo.md", "other/dossier/x.md"] },
    { id: "T-4", status: "done", paths: ["s/solo.md.bak"] },
  ];
  assert.equal(entryState("s", "dossier", tickets), "done");
  assert.equal(entryState("s", "solo.md", tickets), "open");
  assert.equal(entryState("s", "vide", tickets), "none");
  assert.equal(entryState("other", "dossier", tickets), "open");
  assert.deepEqual(ticketsOfEntry("s", "dossier", tickets).map((t) => t.id), ["T-1", "T-2"]);
  // A done ticket and an open one on the same entry: it is under way.
  assert.equal(entryState("s", "x", [{ status: "done", paths: ["s/x"] }, { status: "ready", paths: ["s/x/a.md"] }]), "open");
});

test("a ticket whose entry was renamed or removed is told", () => {
  const entries = briefEntries([f("solo.md")]);
  const tickets = [{ id: "T-1", status: "done", paths: ["s/old/brief.md", "s/solo.md", "s/old/b.md"] }];
  assert.deepEqual(orphanTickets("s", entries, tickets).map((o) => [o.ticket.id, o.entry]), [["T-1", "old"]]);
});
