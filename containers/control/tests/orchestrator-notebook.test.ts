import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { entryFrom, type NotebookEntry } from "../../../shared/src/ticket/notebook.ts";
import { fileNotebook } from "../src/orchestrator/notebook.ts";

const obs = { kind: "old-defect" as const, title: "Old rounding", files: ["src/a.ts"], text: "It rounds down.", urgent: false };
const at = { id: "qa-3-0", ticket: "T-1", event: "3", at: "2026-12-21T10:00:00.000Z", author: "qa" as const };

// T-113 (règle 1) : le carnet est un dossier que seul l'orchestrateur écrit : une entrée n'est écrite qu'une fois, jamais écrasée.
test("the notebook file keeps one private file per entry, writes an id once and lists urgent first, then the most recent", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "forge-nb-")), "notebook");
  const nb = fileNotebook(dir);
  const mk = (id: string, over: Partial<NotebookEntry>): NotebookEntry => ({ ...entryFrom({ ...at, id }, obs)!, ...over });
  assert.equal(nb.add(mk("qa-3-0", { at: "2026-12-21T10:00:00.000Z" })), true);
  assert.equal(nb.add(mk("qa-3-0", { title: "Changed" })), false, "the first write wins");
  nb.add(mk("qa-4-0", { at: "2026-12-22T10:00:00.000Z" }));
  nb.add(mk("qa-5-0", { at: "2026-12-20T10:00:00.000Z", kind: "vulnerability", urgent: true }));
  nb.add(mk("qa-6-0", { ticket: "T-2" }));
  assert.deepEqual(nb.list().map((e) => e.id), ["qa-5-0", "qa-4-0", "qa-3-0", "qa-6-0"]);
  assert.deepEqual(nb.list("T-2").map((e) => e.id), ["qa-6-0"]);
  assert.equal(nb.list().find((e) => e.id === "qa-3-0")?.title, "Old rounding");
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(join(dir, "qa-3-0.json")).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith(".")), [], "no temporary file is left");
  // Un fichier qui n'est pas une entrée lisible (édité à la main) est sauté.
  writeFileSync(join(dir, "qa-9-0.json"), "{not json");
  writeFileSync(join(dir, "qa-8-0.json"), JSON.stringify({ id: "qa-8-0" }));
  assert.equal(nb.list().length, 4);
  assert.deepEqual(fileNotebook(join(dir, "absent")).list(), []);
});
