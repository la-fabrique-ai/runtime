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

test("the tickets' briefs reach the entries: a ticket cited on its folder's line, an orphan told", () => {
  const lines = entryLines("s", briefEntries(files), [{ id: "T-1", status: "ready", paths: ["s/dos/x.pdf"] }, { id: "T-2", status: "done", paths: ["s/gone.md"] }]);
  assert.ok(lines.some((l) => l.startsWith("dos/") && l.includes("T-1")));
  assert.ok(lines.some((l) => l.startsWith("solo.md") && !l.includes("T-")));
  assert.ok(lines.some((l) => l.startsWith("T-2") && l.includes("gone.md")));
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
