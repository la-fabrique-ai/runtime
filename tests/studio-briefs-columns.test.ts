// Les colonnes d'une base du Studio dans la synchro des briefs (plan 2026-12-27-studio-base-columns.md) : ce que le
// fichier en porte, ce qui le fait relire, le quota (règles 1, 2 et 3).
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { setLinksOnHost } from "../host/src/services/briefs/write.ts";
import { readVersions } from "../host/src/services/briefs/versions.ts";
import { bodyOf } from "../shared/src/ticket/envelope.ts";
import { READS_PER_MINUTE } from "../containers/control/src/studio/document-read.ts";
import { SETTLE_MS } from "../containers/control/src/studio/briefs.ts";
import { fixture } from "./lib/studio-briefs-fixture.ts";
import { BasesStudio } from "./lib/studio-bases-fixture.ts";

// Le changement d'un brief lié à un ticket relit le magasin par /proc/self/fd, que seul Linux a.
const NEEDS_PROC = process.platform === "linux" ? false : "readStoreFile reads /proc/self/fd, which only Linux has";

function bases(t: TestContext) {
  const studio = new BasesStudio();
  const f = fixture(t, { studio });
  // Une base est un document de la liste ; ici un dossier, le type inconnu n'étant pas le sujet.
  const base = studio.add("folder", "Needs", f.brief.id);
  const pass = async () => {
    studio.clock += SETTLE_MS + 10_000; // les révisions des valeurs avancent d’une milliseconde à chaque écriture
    return f.run();
  };
  return { ...f, studio, base, pass };
}

test("a row's file carries its columns; a value changed alone is read again, once, and does not move the version of the database", async (t) => {
  const { studio, base, pass, read, store } = bases(t);
  const row = studio.row("Export", base.id, "# Export\n", { Priority: "High", Note: null });
  assert.deepEqual((await pass()).problems, []);
  assert.equal(read("Needs/Export.md"), studio.mirrored(row));
  assert.match(read("Needs/Export.md")!, /\nPriority: High\nNote: \n---\n# Export\n$/);

  const version = readVersions(store, "checkout").Needs!;
  const { updatedAt, revision } = row;
  studio.setValues(row, { Priority: "Low" });
  studio.gets.length = 0;
  await pass();
  await pass();
  assert.deepEqual([row.updatedAt, row.revision], [updatedAt, revision]);
  assert.match(read("Needs/Export.md")!, /\nPriority: Low\n/);
  assert.deepEqual(studio.gets, ["Export"]);
  assert.equal(readVersions(store, "checkout").Needs, version, "the brief is the whole database: its other rows can still be pushed");
  assert.deepEqual(studio.writes, []);
});

test("a ticket that comes from a row is told when one of its columns changes", { skip: NEEDS_PROC }, async (t) => {
  const { studio, base, pass, notified, store, read, file } = bases(t);
  const row = studio.row("Export", base.id, "# Export\n", { Priority: "High" });
  await pass();
  setLinksOnHost(store, "T-1", ["checkout/Needs/Export.md"]);
  studio.setValues(row, { Priority: "Low" });
  await pass();
  assert.deepEqual(notified.map((n) => n.ticket), ["T-1"]);
  // Le texte part sans son en-tête : le remettre n'est pas un changement.
  writeFileSync(file("Needs/Export.md"), "# Export v2\n");
  await pass();
  assert.match(read("Needs/Export.md")!, /\nPriority: Low\n---\n# Export v2/);
  assert.equal(notified.length, 1);
});

test("a document the Studio refuses, or answers over 1 MiB, does not take the columns of the others", async (t) => {
  const { studio, base, pass, read } = bases(t);
  const [bad, big, row] = ["Bad", "Big", "Export"].map((title) => studio.row(title, base.id, `# ${title}\n`, { Priority: "High" }));
  studio.broken.add(bad!.id);
  studio.oversize.add(big!.id);
  const r = await pass();
  assert.equal(r.problems.length, 1);
  assert.equal(read("Needs/Bad.md"), null);
  assert.equal(read("Needs/Big.md"), studio.document(big!));
  assert.equal(read("Needs/Export.md"), studio.mirrored(row!));
});

test("a text changed in the set keeps the columns in the file; a column line changed by hand writes nothing and is put back", async (t) => {
  const { studio, base, pass, read, file } = bases(t);
  const row = studio.row("Export", base.id, "# Export\n", { Priority: "High" });
  await pass();
  writeFileSync(file("Needs/Export.md"), read("Needs/Export.md")!.replace("# Export", "# Export v2"));
  await pass();
  assert.equal(row.content, "# Export v2\n");
  assert.equal(read("Needs/Export.md"), studio.mirrored(row));

  writeFileSync(file("Needs/Export.md"), read("Needs/Export.md")!.replace("Priority: High", "Priority: Low"));
  await pass();
  assert.equal(read("Needs/Export.md"), studio.mirrored(row));
  assert.equal(studio.rows.get(row.id)!.values.Priority, "High");
  assert.deepEqual(studio.writes, ["PATCH Export"]);
});

test("a Studio from before the databases: its 400 falls back to the plain format, asked once a pass; the columns come once it is updated", async (t) => {
  const { studio, base, pass, read } = bases(t);
  studio.basesServed = false;
  const row = studio.row("Export", base.id, "# Export\n", { Priority: "High" });
  studio.row("Import", base.id, "# Import\n", { Priority: "Low" });
  assert.deepEqual((await pass()).problems, []);
  assert.equal(read("Needs/Export.md"), studio.document(row));
  assert.equal(studio.asked.filter((a) => a.endsWith("format=document-properties")).length, 1);
  studio.basesServed = true;
  await pass();
  assert.equal(read("Needs/Export.md"), studio.mirrored(row));
});

test("many, long or hidden values never make a document unreadable: they are cut and cleaned, the text is exact", async (t) => {
  const { studio, base, pass, read } = bases(t);
  const text = "# Export\n\u200Bkept as it is\n---\nPriority: not a column\n";
  const values: Record<string, unknown> = { "studio-other": "forged", "No\u202Ete": "a\u200Bb\u2028c", Tags: Array.from({ length: 100 }, (_, i) => `label ${i} ${"y".repeat(90)}`) };
  for (let i = 0; i < 120; i++) values[`Column ${i}`] = "é".repeat(2000);
  studio.row("Export", base.id, text, values);
  assert.deepEqual((await pass()).problems, []);
  const file = read("Needs/Export.md")!;
  assert.equal(bodyOf(file), text);
  assert.match(file, /\nNote: ab c\n/);
  assert.match(file, /\nColumn 119: é+…\n/);
  assert.doesNotMatch(file, /forged/);
  assert.ok(file.length < 80_000);
  studio.gets.length = 0;
  await pass();
  assert.deepEqual(studio.gets, [], "a cut value is not a difference");
});

test("a database of 2,000 rows: a pass reads a bounded part, none fails, a changed text is not held back, and all arrive", async (t) => {
  const { studio, base, pass, read, stateFile } = bases(t);
  const text = "# Row\n";
  const nodes = Array.from({ length: 2000 }, (_, i) => studio.row(`Row ${i}`, base.id, text, { Priority: "High" }));
  await pass();
  const pairs = () => JSON.parse(readFileSync(stateFile, "utf8")).pairs as { path: string; propertiesRevision: string }[];
  assert.equal(pairs().length, READS_PER_MINUTE);
  // Le relevé d'une base déjà tenue : la suite se joue sur les cent premières, sans vingt passes.
  for (const n of nodes) studio.setValues(n, { Priority: "Low" });
  studio.edit(nodes[READS_PER_MINUTE - 1]!, "# Row changed\n");
  studio.asked.length = 0;
  const r = await pass();
  assert.deepEqual([r.problems, r.quota], [[], undefined]);
  assert.ok(studio.asked.length <= 2 * READS_PER_MINUTE + 2, `${studio.asked.length} requests`);
  assert.match(read(`Needs/Row ${READS_PER_MINUTE - 1}.md`)!, /# Row changed/);
  assert.equal(pairs().length, 2 * READS_PER_MINUTE, "the new rows go on arriving beside the changed ones");
});

test("two databases that exchange their names: every file follows in one pass, past the budget too", async (t) => {
  const { studio, base, pass, read } = bases(t);
  const other = studio.add("folder", "Ideas", studio.nodes.find((n) => n.id === base.id)!.parentId);
  const rows = READS_PER_MINUTE / 2 + 10;
  for (let i = 0; i < rows; i++) studio.row(`Row ${i}`, base.id, `# Need ${i}\n`, {});
  for (let i = 0; i < rows; i++) studio.row(`Row ${i}`, other.id, `# Idea ${i}\n`, {});
  await pass();
  await pass();
  [base.title, other.title] = [other.title, base.title];
  assert.deepEqual((await pass()).problems, []);
  assert.deepEqual((await pass()).problems, []);
  for (let i = 0; i < rows; i++) {
    assert.match(read(`Ideas/Row ${i}.md`)!, new RegExp(`# Need ${i}\n$`));
    assert.match(read(`Needs/Row ${i}.md`)!, new RegExp(`# Idea ${i}\n$`));
  }
});

test("values and the file's text changed together: both are kept, without a read; an emptied row is read once", async (t) => {
  const { studio, base, pass, read, file } = bases(t);
  const row = studio.row("Export", base.id, "# Export\n", { Priority: "High" });
  await pass();
  studio.setValues(row, { Priority: "Low" });
  writeFileSync(file("Needs/Export.md"), read("Needs/Export.md")!.replace("# Export", "# Export v2"));
  studio.gets.length = 0;
  await pass();
  await pass();
  assert.deepEqual([row.content, read("Needs/Export.md"), studio.gets], ["# Export v2\n", studio.mirrored(row), []]);
  studio.edit(row, "");
  for (let i = 0; i < 3; i++) await pass();
  assert.deepEqual(studio.gets, ["Export"]);
  assert.match(read("Needs/Export.md")!, /# Export v2/);
});

test("empty rows do not take the turn of the others", async (t) => {
  const { studio, base, pass, read } = bases(t);
  for (let i = 0; i < READS_PER_MINUTE; i++) studio.row(`Empty ${i}`, base.id, "", { Priority: null });
  studio.row("Written", base.id, "# Written\n", {});
  await pass();
  await pass();
  assert.ok(read("Needs/Written.md") !== null);
});
