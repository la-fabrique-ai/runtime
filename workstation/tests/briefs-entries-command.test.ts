// `forge briefs entries` : ce qu'il dit d'un jeu à plat, d'un jeu avec un dossier et d'un hôte ancien
// (un ticket sans `briefs` ne dit jamais « sans ticket »).
import { test } from "node:test";
import assert from "node:assert/strict";
import { citingTickets, entryLines } from "../src/commands/briefs/entries.ts";
import { briefEntries } from "../../shared/src/ticket/brief-entries.ts";

const files = [
  { path: "solo.md", bytes: 1, text: true }, { path: "dos/brief.md", bytes: 1, text: true }, { path: "dos/x.pdf", bytes: 1, text: false },
  { path: "vague/a.md", bytes: 1, text: true }, { path: "vague/b.md", bytes: 1, text: true },
];

test("a set's entries with their state, tickets, main text and annexes", () => {
  const lines = entryLines("s", briefEntries(files), [{ id: "T-1", status: "ready", paths: ["s/dos/x.pdf"] }, { id: "T-2", status: "done", paths: ["s/gone.md"] }]);
  assert.deepEqual(lines, [
    "dos/  under way  T-1", "  main: brief.md", "  annex: x.pdf",
    "solo.md  no ticket",
    "vague/  no ticket", "  no main text recognised", "  annex: a.md", "  annex: b.md",
    "T-2 cites gone.md, which is no longer in s",
  ]);
});

test("a host that does not say the tickets' briefs gives no state, never 'no ticket'", () => {
  const lines = entryLines("s", briefEntries(files.slice(0, 1)), null);
  assert.equal(lines.length, 1);
  assert.ok(!lines[0]!.includes("no ticket"));
});

test("one ticket line without briefs makes the whole reading stateless; none at all is a real 'no ticket'", () => {
  assert.equal(citingTickets([{ id: "T-1", status: "done", briefs: ["s/a.md"] }, { id: "T-2", status: "done" }]), null);
  assert.deepEqual(citingTickets([]), []);
});
