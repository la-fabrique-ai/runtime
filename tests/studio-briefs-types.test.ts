// La synchro des briefs et le type des documents du Studio (`docType`). Règle 2 (la liste que le Studio rend, dont un
// type à venir ne doit rien arrêter) et règle 4 (un fichier du jeu n'est ni retiré ni écrasé, et rien n'est mis à la
// corbeille au Studio, parce qu'un type a cessé d'être lu).
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { HELD, SETTLE_MS } from "../containers/control/src/studio/briefs.ts";
import { fixture } from "./lib/studio-briefs-fixture.ts";

test("a document of a type the runtime does not read is neither read nor written, and stops nothing; the documents under it keep their paths", async (t) => {
  const { studio, brief, run, read, file } = fixture(t);
  const base = studio.add("document", "Clients", brief.id, "");
  base.docType = "base";
  // Un type à venir, que le Studio rend sans `document` et dont le titre n'est pas un nom de fichier.
  const board = studio.add("document", "Tableau d’été", brief.id, "");
  board.docType = "board";
  studio.bare.add("board");
  const row = studio.add("document", "Acme", base.id, "# Acme\n");
  // Le même titre que la base : le texte n'est pas retenu par elle.
  const twin = studio.add("document", "Clients", brief.id, "# Clients\n");
  for (const type of ["page", "brief", "prd", "adr", "compte-rendu"]) studio.add("document", type, brief.id, `# ${type}\n`).docType = type;
  studio.clock += SETTLE_MS;

  assert.deepEqual((await run()).problems, []);
  assert.equal(read("Clients/Acme.md"), studio.document(row));
  assert.equal(read("Clients.md"), studio.document(twin));
  for (const type of ["page", "brief", "prd", "adr", "compte-rendu"]) assert.notEqual(read(`${type}.md`), null, type);
  assert.deepEqual(studio.gets.toSorted(), ["Acme", "Clients", "adr", "brief", "compte-rendu", "page", "prd"], "one read each, none for the two others");
  assert.deepEqual(studio.writes, []);

  // La ligne d'une base se synchronise dans les deux sens, comme tout document.
  writeFileSync(file("Clients/Acme.md"), "# Acme\n\nv2\n");
  assert.deepEqual((await run()).problems, []);
  assert.equal(row.content, "# Acme\n\nv2\n");
});

test("a Studio that gives no type is read as before", async (t) => {
  const { studio, brief, run, read } = fixture(t);
  studio.typed = false;
  const prd = studio.add("document", "PRD", brief.id, "# PRD\n");
  studio.clock += SETTLE_MS;
  assert.deepEqual((await run()).problems, []);
  assert.equal(read("PRD.md"), studio.document(prd));
});

test("a synced document whose type stops being read keeps its file and its pair, untouched on both sides, until the type is read again", async (t) => {
  const { studio, brief, run, read, file, body, stateFile } = fixture(t);
  const prd = studio.add("document", "PRD", brief.id, "# PRD\n\nv1\n");
  const ux = studio.add("document", "UX", brief.id, "# UX\n");
  studio.clock += SETTLE_MS;
  await run();
  const kept = read("PRD.md");
  const pair = () => (JSON.parse(readFileSync(stateFile, "utf8")) as { pairs: { id: string }[] }).pairs.find((p) => p.id === prd.id);
  const before = pair();

  prd.docType = "board";
  studio.bare.add("board");
  studio.edit(prd, "");
  studio.clock += SETTLE_MS;
  studio.gets.length = 0;
  studio.writes.length = 0;
  const first = (await run()).problems;
  assert.equal(first.length, 1);
  assert.match(first[0]!, /checkout\/PRD\.md: .*type/);
  // L'orchestrateur n'écrit au journal qu'une ligne qu'il n'avait pas : la même ligne n'est dite qu'une fois.
  assert.deepEqual((await run()).problems, first);
  assert.equal(read("PRD.md"), kept);
  assert.deepEqual(pair(), { ...before, updatedAt: HELD });

  // Ni un autre document renommé vers son chemin, ni un fichier changé puis retiré, n'y touchent.
  ux.title = "PRD";
  studio.stamp(ux);
  studio.clock += SETTLE_MS;
  assert.match((await run()).problems.join("\n"), /checkout\/UX\.md: /, "the file that is no longer synced is named");
  assert.equal(read("PRD.md"), kept, "the file is not overwritten by another document");
  assert.equal(body("UX.md"), "# UX\n");
  ux.title = "UX";
  studio.stamp(ux);
  studio.clock += SETTLE_MS;
  await run();
  writeFileSync(file("PRD.md"), "# PRD\n\nhand\n");
  await run();
  unlinkSync(file("PRD.md"));
  await run();
  assert.deepEqual(studio.writes, [], "nothing is changed, created or trashed in the Studio");
  assert.ok(!studio.gets.includes("PRD"));
  assert.ok(!existsSync(file("PRD.md")));

  prd.docType = "prd";
  studio.edit(prd, "# PRD\n\nv2\n");
  studio.clock += SETTLE_MS;
  assert.deepEqual((await run()).problems, []);
  assert.equal(body("PRD.md"), "# PRD\n\nv2\n", "the pair works again");

  // À la corbeille, son type n'y change rien : le fichier part, comme pour tout document.
  prd.docType = "board";
  prd.trashed = true;
  await run();
  assert.equal(read("PRD.md"), null);
});

test("a type read again with no new date trashes and removes nothing: a file gone meanwhile comes back, one whose title was taken stays", async (t) => {
  const { studio, brief, run, read, file } = fixture(t);
  const prd = studio.add("document", "PRD", brief.id, "# PRD\n");
  const ux = studio.add("document", "UX", brief.id, "# UX\n");
  studio.clock += SETTLE_MS;
  await run();
  const kept = read("UX.md");
  prd.docType = ux.docType = "board";
  await run();
  unlinkSync(file("PRD.md"));
  const twin = studio.add("document", "UX", brief.id, "# Other\n");
  studio.clock += SETTLE_MS;
  await run();

  // Ni `edit` ni `stamp` : la date et la révision des deux documents sont celles d'avant.
  prd.docType = ux.docType = "page";
  assert.match((await run()).problems.join("\n"), /several Studio documents/);
  assert.deepEqual(studio.writes, []);
  assert.equal(read("PRD.md"), studio.document(prd));
  assert.equal(read("UX.md"), kept);

  // Le titre rendu libre, la paire reprend.
  twin.title = "Other";
  studio.stamp(twin);
  studio.clock += SETTLE_MS;
  assert.deepEqual((await run()).problems, []);
  assert.equal(read("UX.md"), kept);
  writeFileSync(file("UX.md"), "# UX\n\nv2\n");
  await run();
  assert.equal(ux.content, "# UX\n\nv2\n");
});

test("a file of the set at the path of a document that is not read is not created a second time in the Studio", async (t) => {
  const { studio, brief, run, file } = fixture(t);
  studio.add("document", "PRD", brief.id, "").docType = "board";
  writeFileSync(file("PRD.md"), "# PRD\n");
  const { problems } = await run();
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /checkout\/PRD\.md: .*type/);
  assert.deepEqual(studio.writes, []);

  // Un titre qui porte « / » n'est le chemin d'aucun fichier : il n'en retient pas.
  const other = fixture(t);
  other.studio.add("document", "CI/CD", other.brief.id, "").docType = "board";
  mkdirSync(other.file("CI"));
  writeFileSync(other.file("CI/CD.md"), "# CD\n");
  assert.deepEqual((await other.run()).problems, []);
  assert.deepEqual(other.studio.writes, ["POST CI", "POST CD"]);
});

test("a type that changes between the list and the read stops only that document", async (t) => {
  const { studio, brief, run, read } = fixture(t);
  const prd = studio.add("document", "PRD", brief.id, "");
  const ux = studio.add("document", "UX", brief.id, "# UX\n");
  studio.bare.add("board");
  studio.onGet = (n) => { if (n === prd) prd.docType = "board"; };
  studio.clock += SETTLE_MS;
  assert.equal((await run()).problems.length, 1);
  assert.equal(read("UX.md"), studio.document(ux));
  assert.equal(read("PRD.md"), null);
  assert.deepEqual((await run()).problems, []);
});
