// Une base du Studio, ses fichiers et les types non lus ensemble (règles 2, 3 et 4) : trois changements écrits à part
// (colonnes, fichiers reçus, types inconnus) qui se croisent dans la même passe.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { READS_PER_MINUTE } from "../containers/control/src/studio/document-read.ts";
import { SETTLE_MS } from "../containers/control/src/studio/briefs.ts";
import { fixture } from "./lib/studio-briefs-fixture.ts";
import { BasesStudio } from "./lib/studio-bases-fixture.ts";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

function bases(t: TestContext) {
  const studio = new BasesStudio();
  const f = fixture(t, { studio });
  const base = studio.add("document", "Needs", f.brief.id, "");
  base.docType = "base";
  const pass = async () => {
    studio.clock += SETTLE_MS + 10_000;
    return f.run();
  };
  return { ...f, studio, base, pass };
}

test("a row whose type stops being read keeps its file and its columns; read again, it takes the values changed meanwhile", async (t) => {
  const { studio, base, pass, read } = bases(t);
  const row = studio.row("Export", base.id, "# Export\n", { Priority: "High" });
  await pass();
  const kept = read("Needs/Export.md");
  row.docType = "board";
  studio.setValues(row, { Priority: "Low" });
  studio.gets.length = 0;
  assert.equal((await pass()).problems.length, 1);
  assert.equal(read("Needs/Export.md"), kept);
  assert.deepEqual([studio.gets, studio.writes], [[], []]);
  row.docType = "page";
  await pass();
  assert.equal(read("Needs/Export.md"), studio.mirrored(row));
  assert.match(read("Needs/Export.md")!, /\nPriority: Low\n/);
  assert.deepEqual(studio.writes, []);
});

test("a database row that is a file is received as a file: no brief is written for it, and its values have nothing read again", async (t) => {
  const { studio, base, pass, read, file } = bases(t);
  studio.row("Export", base.id, "# Export\n", { Priority: "High" });
  const shot = studio.row("screen.png", base.id, "", { Priority: "High" });
  Object.assign(shot, { docType: "file", bytes: PNG });
  studio.bare.add("file");
  assert.deepEqual((await pass()).problems, []);
  assert.deepEqual(readFileSync(file("Needs/screen.png")), PNG);
  assert.equal(existsSync(file("Needs/screen.png.md")), false);
  assert.match(read("Needs/Export.md")!, /\nPriority: High\n/);
  studio.setValues(shot, { Priority: "Low" });
  studio.gets.length = 0;
  studio.downloads.length = 0;
  assert.deepEqual((await pass()).problems, []);
  assert.deepEqual([studio.gets, studio.downloads, studio.writes], [[], [], []]);
});

test("a renamed file cited by a whole database has its rows read again by lots, and none is lost", async (t) => {
  const { studio, base, pass, read } = bases(t);
  const shot = studio.addFile("screen.png", base.id, PNG);
  studio.bare.add("file");
  const rows = Array.from({ length: READS_PER_MINUTE + 20 }, (_, i) => studio.row(`R${i}`, base.id, `![a](/api/files/${shot.id})\n`, { Priority: "High" }));
  await pass();
  await pass();
  shot.title = "shot.png";
  studio.stamp(shot);
  studio.gets.length = 0;
  await pass();
  assert.equal(studio.gets.filter((g) => g.startsWith("R")).length, READS_PER_MINUTE);
  await pass();
  for (const r of rows) assert.equal(read(`Needs/${r.title}.md`), studio.mirrored(r));
  assert.deepEqual(studio.writes, []);
});

test("a received file does not hold the name of a brief beside it; a brief that became a file still holds its own", async (t) => {
  const { studio, brief, pass, file } = bases(t);
  studio.addFile("screen.png", brief.id, PNG);
  studio.addFile("PRD", brief.id, PNG);
  studio.bare.add("file");
  await pass();
  writeFileSync(file("screen.png.md"), "# About the screen\n");
  writeFileSync(file("PRD.md"), "# PRD\n");
  const { problems } = await pass();
  assert.deepEqual(studio.writes, ["POST screen.png"]);
  assert.equal(problems.filter((p) => p.includes("checkout/PRD.md")).length, 1, problems.join("\n"));
  assert.deepEqual(readFileSync(file("screen.png")), PNG);
});
