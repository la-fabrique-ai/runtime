// Les fichiers d'un dossier du Studio reçus dans le jeu (containers/control/src/studio/brief-files.ts), avec les vraies
// écritures de l'hôte et le faux Studio.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";
import { SETTLE_MS } from "../containers/control/src/studio/briefs.ts";
import { readVersions } from "../host/src/services/briefs/versions.ts";
import { fixture } from "./lib/studio-briefs-fixture.ts";

const png = (text: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(text)]);

test("a file lands where the brief's link names it, under a folder or a base, and is not downloaded again", async (t) => {
  const { studio, brief, run, file, body } = fixture(t);
  const x = studio.addFile("x.png", brief.id, png("x"));
  const captures = studio.add("folder", "captures", brief.id);
  studio.addFile("y.png", captures.id, png("y"));
  const base = Object.assign(studio.add("document", "Decisions", brief.id), { docType: "base" });
  studio.addFile("note.pdf", base.id, Buffer.from("%PDF-1.7"));
  studio.addFile("outside.png", null, png("o"));
  studio.add("document", "PRD", brief.id, `![x](/api/files/${x.id})\n`);
  studio.clock += SETTLE_MS;
  assert.deepEqual((await run()).problems, []);
  assert.equal(body("PRD.md"), "![x](x.png)\n");
  assert.ok(readFileSync(file("x.png")).equals(png("x")));
  assert.ok(readFileSync(file("captures/y.png")).equals(png("y")));
  assert.equal(readFileSync(file("Decisions/note.pdf"), "utf8"), "%PDF-1.7");
  assert.deepEqual(studio.downloads.sort(), ["note.pdf", "x.png", "y.png"], "a file outside the folder is not received");
  studio.downloads.length = 0;
  studio.gets.length = 0;
  await run();
  assert.deepEqual([studio.downloads, studio.gets.filter((n) => /\.(png|pdf)$/.test(n))], [[], []]);
});

test("a new version, a rename and a move are followed, and the briefs that cite the file take its new path", async (t) => {
  const { studio, brief, run, file, read, body } = fixture(t);
  const x = studio.addFile("x.png", brief.id, png("1"));
  studio.add("document", "PRD", brief.id, `![x](/api/files/${x.id})\n`);
  studio.clock += SETTLE_MS;
  await run();
  studio.replaceFile(x, png("2"));
  assert.deepEqual((await run()).problems, []);
  assert.ok(readFileSync(file("x.png")).equals(png("2")));
  // Déplacé : ni la révision du brief ni les octets ne changent.
  studio.downloads.length = 0;
  x.parentId = studio.add("folder", "captures", brief.id).id;
  x.title = "y.png";
  assert.deepEqual((await run()).problems, []);
  assert.deepEqual([read("x.png"), studio.downloads], [null, []]);
  assert.ok(readFileSync(file("captures/y.png")).equals(png("2")));
  assert.equal(body("PRD.md"), "![x](captures/y.png)\n");
  studio.writes.length = 0;
  await run();
  assert.deepEqual(studio.writes, [], "the new path does not go back as a change of the brief");
});

for (const [where, title, parent] of [["outside the synced folder", "Commun", null], ["under a folder the set cannot name", "Écrans", "Brief"]] as const) {
  test(`a file ${where} is not received, but its rename is followed in the brief: an edit there keeps the citation`, async (t) => {
    const { studio, brief, run, file, read, body } = fixture(t);
    const x = studio.addFile("logo.png", studio.add("folder", title, parent === null ? null : brief.id).id, png("1"));
    const prd = studio.add("document", "PRD", brief.id, `![x](/api/files/${x.id})\n`);
    studio.clock += SETTLE_MS;
    await run();
    x.title = "logo-2.png";
    await run();
    assert.match(body("PRD.md")!, /logo-2\.png/);
    writeFileSync(file("PRD.md"), `${read("PRD.md")}more\n`);
    await run();
    assert.equal(prd.content, `![x](/api/files/${x.id})\nmore\n`);
    assert.deepEqual(studio.downloads, []);
  });
}

test("a synced brief whose type becomes `file` keeps its text, trashes nothing in the Studio, and holds back no file", async (t) => {
  const { studio, brief, run, file, read } = fixture(t);
  const prd = studio.add("document", "PRD", brief.id, "# PRD\n");
  studio.clock += SETTLE_MS;
  await run();
  const kept = read("PRD.md");
  assert.notEqual(kept, null);
  prd.docType = "file";
  prd.bytes = png("prd");
  studio.stamp(prd);
  studio.addFile("x.png", brief.id, png("x"));
  studio.clock += SETTLE_MS;
  for (let pass = 0; pass < 2; pass++) {
    assert.match((await run()).problems.join("\n"), /checkout\/PRD\.md: .*type/);
    assert.equal(read("PRD.md"), kept);
  }
  assert.ok(readFileSync(file("x.png")).equals(png("x")));
  assert.deepEqual([studio.writes, prd.trashed, studio.downloads], [[], false, ["x.png"]]);
});

test("a pass downloads twenty files at most, and the next one goes on", async (t) => {
  const { studio, brief, run } = fixture(t);
  for (let i = 0; i < 21; i++) studio.addFile(`f${i}.png`, brief.id, png(String(i)));
  await run();
  assert.equal(studio.downloads.length, 20);
  await run();
  assert.equal(new Set(studio.downloads).size, 21);
  assert.equal(studio.downloads.length, 21);
});

test("the titles of the Studio do not swell the record, and a file whose name is not one has no brief read again", async (t) => {
  const { dir, studio, brief, run } = fixture(t);
  let folder = studio.add("folder", "t".repeat(20_000), null);
  for (let i = 0; i < 10; i++) folder = studio.add("folder", "t".repeat(20_000), folder.id);
  for (let i = 0; i < 10; i++) studio.addFile(`f${i}.png`, folder.id, png("1"));
  const odd = studio.addFile("odd", null, png("1"));
  studio.add("document", "PRD", brief.id, "text\n");
  studio.clock += SETTLE_MS;
  await run();
  assert.ok(readFileSync(`${dir}/studio-brief-files.json`).length < 5_000);
  odd.title = "odd (1)";
  studio.gets.length = 0;
  await run();
  assert.deepEqual(studio.gets, []);
});

test("two files that swap their names keep their own bytes", async (t) => {
  const { studio, brief, run, file } = fixture(t);
  const a = studio.addFile("a.png", brief.id, png("a"));
  const b = studio.addFile("b.png", brief.id, png("b"));
  await run();
  [a.title, b.title] = [b.title, a.title];
  assert.deepEqual((await run()).problems, []);
  assert.ok(readFileSync(file("b.png")).equals(png("a")));
  assert.ok(readFileSync(file("a.png")).equals(png("b")));
});

test("a file put in the trash leaves the set, and one restored comes back", async (t) => {
  const { studio, brief, run, read } = fixture(t);
  const x = studio.addFile("x.png", brief.id, png("1"));
  await run();
  x.trashed = true;
  assert.deepEqual((await run()).problems, []);
  assert.equal(read("x.png"), null);
  x.trashed = false;
  await run();
  assert.notEqual(read("x.png"), null);
});

test("a file Runtime did not write is neither replaced, removed nor sent; one it wrote and that was deleted comes back", async (t) => {
  const { studio, brief, run, file } = fixture(t);
  writeFileSync(file("mine.png"), png("mine"));
  writeFileSync(file("x.png"), png("local"));
  const x = studio.addFile("x.png", brief.id, png("studio"));
  assert.match((await run()).problems.join("\n"), /x\.png: .*did not write/);
  x.trashed = true;
  await run();
  assert.ok(readFileSync(file("x.png")).equals(png("local")));
  assert.deepEqual([studio.writes, studio.downloads], [[], []]);
  // Reçu, changé dans le jeu, puis mis à la corbeille : il reste.
  const y = studio.addFile("y.png", brief.id, png("y"));
  await run();
  unlinkSync(file("y.png"));
  await run();
  assert.ok(readFileSync(file("y.png")).equals(png("y")));
  writeFileSync(file("y.png"), png("edited"));
  y.trashed = true;
  await run();
  assert.ok(readFileSync(file("y.png")).equals(png("edited")));
});

test("the record lost, a file already there is taken up without a download", async (t) => {
  const { dir, studio, brief, run } = fixture(t);
  const x = studio.addFile("x.png", brief.id, png("1"));
  await run();
  rmSync(`${dir}/studio-brief-files.json`);
  studio.downloads.length = 0;
  assert.deepEqual((await run()).problems, []);
  assert.deepEqual(studio.downloads, []);
  studio.clock += 1;
  studio.replaceFile(x, png("2"));
  assert.deepEqual((await run()).problems, []);
  assert.deepEqual(studio.downloads, ["x.png"], "and is still followed");
});

test("a refused file is named, holds back neither the briefs nor the other files, and is not downloaded at each pass", async (t) => {
  const { studio, brief, run, read, body } = fixture(t);
  const add = (name: string, bytes: Buffer, announced?: { size?: number; sha256?: string }) => Object.assign(studio.addFile(name, brief.id, bytes), { announced });
  add("fingerprint.png", png("1"), { sha256: "0".repeat(64) });
  add("heavy.png", png("1"), { size: 5 * 1024 * 1024 });
  add("longer.png", png("12345"), { size: 9 });
  add("shorter.png", png("1"), { size: 900 });
  const script = add("type.png", Buffer.from("#!/bin/sh\n"));
  studio.addFile("down.png", brief.id, png("1"));
  studio.failFile.set("down.png", 503);
  studio.addFile("ok.png", brief.id, png("ok"));
  studio.add("document", "PRD", brief.id, "text\n");
  studio.clock += SETTLE_MS;
  const names = ["fingerprint", "heavy", "longer", "shorter", "type", "down"];
  const refused = (problems: string[]) => names.filter((n) => problems.filter((p) => p.includes(`/${n}.png:`)).length === 1);
  assert.deepEqual(refused((await run()).problems), names);
  assert.deepEqual(names.filter((n) => read(`${n}.png`) !== null), []);
  assert.notEqual(read("ok.png"), null);
  assert.equal(body("PRD.md"), "text\n");
  assert.ok(!studio.downloads.includes("heavy.png"), "a size over the bound is refused before the bytes");
  studio.downloads.length = 0;
  assert.deepEqual(refused((await run()).problems), names);
  assert.deepEqual(studio.downloads, []);
  studio.replaceFile(script, png("fixed"));
  await run();
  assert.notEqual(read("type.png"), null, "a new version is tried at once");
  studio.failFile.clear();
  studio.clock += 9 * 60_000;
  await run();
  assert.equal(read("down.png"), null);
  studio.clock += 60_000;
  await run();
  assert.notEqual(read("down.png"), null, "one that did not change, after ten minutes");
});

test("no name of the Studio leads out of the set; one that is not a path of it is named once", async (t) => {
  const { studio, brief, run, store } = fixture(t);
  const up = studio.add("folder", "..", brief.id);
  studio.addFile("up.png", up.id, png("1"));
  studio.addFile("../../slash.png", brief.id, png("1"));
  studio.addFile("script.sh", brief.id, png("1"));
  studio.addFile("accent.png", studio.add("folder", "Été", brief.id).id, png("1"));
  const { problems } = await run();
  for (const name of ["up.png", "slash.png", "script.sh", "accent.png"]) assert.equal(problems.filter((p) => p.startsWith("Studio file") && p.includes(name)).length, 1, name);
  assert.deepEqual([studio.downloads, readVersions(store, "checkout")["up.png"]], [[], undefined]);
});

test("many files with a bad name do not hide the conflict of a brief", async (t) => {
  const { studio, brief, run, file } = fixture(t);
  const prd = studio.add("document", "PRD", brief.id, "text\n");
  studio.clock += SETTLE_MS;
  await run();
  for (let i = 0; i < 70; i++) studio.addFile(`é${i}.png`, brief.id, png("1"));
  studio.edit(prd, "studio\n");
  writeFileSync(file("PRD.md"), "local\n");
  studio.clock += SETTLE_MS;
  assert.match((await run()).problems.join("\n"), /PRD\.md: changed in the Studio and in the set/);
});

test("the path the Studio gives back for an agent's ./x.png is taken without a change of the brief", async (t) => {
  const { store, studio, brief, run, file, body } = fixture(t);
  studio.addFile("x.png", brief.id, png("1"));
  await run();
  mkdirSync(dirname(file("PRD.md")), { recursive: true });
  writeFileSync(file("PRD.md"), "![x](./x.png)\n");
  assert.deepEqual((await run()).problems, []);
  assert.equal(body("PRD.md"), "![x](x.png)\n");
  assert.equal(readVersions(store, "checkout")["PRD.md"], undefined, "no version, so no ticket stopped");
  studio.writes.length = 0;
  studio.clock += SETTLE_MS;
  await run();
  assert.deepEqual(studio.writes, []);
});
