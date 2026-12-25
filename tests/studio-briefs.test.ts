import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setLinksOnHost, studioNotice, syncBriefOnHost } from "../host/src/services/briefs/write.ts";
import { readPilotMarks } from "../shared/src/ticket/brief-links.ts";
import { SETTLE_MS } from "../containers/control/src/studio/briefs.ts";
import { fixture } from "./lib/studio-briefs-fixture.ts";

// readStoreFile vérifie le fichier ouvert par /proc/self/fd, que seul Linux a (l'hôte est sous Linux) :
// ailleurs, les tests qui lisent un fichier du magasin sont sautés, avec cette raison.
const NEEDS_PROC = process.platform === "linux" ? false : "readStoreFile reads /proc/self/fd, which only Linux has";

test("a Studio document crosses once it has settled, stops the tickets holding it, and a set change goes back", { skip: NEEDS_PROC }, async (t) => {
  const { studio, brief, run, store, file, read, body, notified } = fixture(t);
  const prd = studio.add("document", "PRD", brief.id, "# PRD\n\nv1\n");
  assert.deepEqual((await run()).problems, []);
  assert.equal(read("PRD.md"), null, "a document still being typed does not cross");
  studio.clock += SETTLE_MS;
  assert.deepEqual((await run()).problems, []);
  assert.equal(read("PRD.md"), studio.document(prd), "the file is the document the Studio returns, header included");
  assert.equal(body("PRD.md"), "# PRD\n\nv1\n");
  assert.ok(readPilotMarks(store, "checkout")["PRD.md"], "the Studio's file is protected from a push until pulled");

  setLinksOnHost(store, "T-1", ["checkout/PRD.md"]);
  studio.edit(prd, "# PRD\n\nv2\n");
  await run();
  assert.equal(body("PRD.md"), "# PRD\n\nv1\n");
  studio.clock += SETTLE_MS;
  assert.deepEqual((await run()).problems, []);
  assert.equal(body("PRD.md"), "# PRD\n\nv2\n");
  assert.deepEqual(notified, [{ ticket: "T-1", change: 1, paths: ["checkout/PRD.md"] }]);

  // Un dépôt change le fichier : il part au Studio avec la révision lue.
  writeFileSync(file("PRD.md"), "# PRD\n\nv3\n");
  await run();
  assert.equal(prd.content, "# PRD\n\nv3\n");
  studio.clock += SETTLE_MS;
  studio.writes.length = 0;
  await run();
  assert.deepEqual(studio.writes, [], "what the sync wrote does not come back");
});

test("a document changed on both sides is written on neither until the texts are equal", async (t) => {
  const { studio, brief, run, file, read } = fixture(t);
  const ux = studio.add("document", "UX", brief.id, "a\n");
  studio.clock += SETTLE_MS;
  await run();
  studio.edit(ux, "studio\n");
  writeFileSync(file("UX.md"), "set\n");
  studio.clock += SETTLE_MS;
  const { problems } = await run();
  assert.match(problems.join("\n"), /UX\.md: changed in the Studio/);
  assert.equal(read("UX.md"), "set\n");
  assert.equal(ux.content, "studio\n");
  writeFileSync(file("UX.md"), "studio\n");
  assert.deepEqual((await run()).problems, []);
  writeFileSync(file("UX.md"), "after\n");
  await run();
  assert.equal(ux.content, "after\n", "the pair works again once resolved");
});

test("a new file of the set is created in a Studio folder, replayed after a lost answer, and trashed when removed", async (t) => {
  const { studio, run, file } = fixture(t);
  mkdirSync(file("Notes"));
  writeFileSync(file("Notes/Quotas.md"), "# Quotas\n");
  studio.loseNextCreate = true;
  assert.match((await run()).problems.join("\n"), /Notes\/Quotas\.md/);
  await run();
  const docs = studio.nodes.filter((n) => n.kind === "document" && n.title === "Quotas");
  assert.equal(docs.length, 1, "the replay with the same key creates nothing more");
  const notes = studio.nodes.find((n) => n.kind === "folder" && n.title === "Notes")!;
  assert.equal(docs[0]!.parentId, notes.id);
  unlinkSync(file("Notes/Quotas.md"));
  await run();
  assert.equal(studio.doc("Quotas"), undefined);
});

test("brief-sync writes only over the hash the caller read", (t) => {
  const store = realpathSync(mkdtempSync(join(tmpdir(), "brief-sync-")));
  t.after(() => rmSync(store, { recursive: true, force: true }));
  const first = syncBriefOnHost(store, "checkout", "PRD.md", "v1\n", null);
  assert.equal(first.outcome, "written");
  // Un dépôt est passé entre-temps : rien n'est écrasé.
  writeFileSync(join(store, "checkout", "PRD.md"), "pushed\n");
  assert.equal(syncBriefOnHost(store, "checkout", "PRD.md", "studio\n", first.hash).outcome, "moved");
  assert.equal(readFileSync(join(store, "checkout", "PRD.md"), "utf8"), "pushed\n");
  assert.throws(() => syncBriefOnHost(store, "checkout", "../x.md", "t", null), /path must be/);
});

test("the settle delay is counted on the Studio's clock, not on a host clock left behind", async (t) => {
  const { studio, brief, run, read, body } = fixture(t, { lag: 56 * 60_000, dated: true });
  studio.add("document", "Epic 3", brief.id, "# Epic 3\n");
  await run();
  assert.equal(read("Epic 3.md"), null);
  studio.clock += SETTLE_MS;
  await run();
  assert.equal(body("Epic 3.md"), "# Epic 3\n", "a host an hour behind still sees the document settle");
});

test("the Pilot's line names the set and the file, never the Studio's text", () => {
  // The Pilot reads the [forge] briefs prefix, the count of tickets touched and the paths it opens (pilot-prompt.md).
  // studioNotice takes no Studio text as an argument: the line cannot carry it, whatever lies between the fragments.
  assert.match(studioNotice("presences", "epic-3-partager.md", "arrived", null), /^\[forge\] briefs presences: .*\(\/workspace\/briefs\/presences\/epic-3-partager\.md\)/);
  assert.match(studioNotice("presences", "PRD.md", "changed", { number: 4, tickets: [{ ticket: "T-1", paths: ["presences/PRD.md"] }] }),
    /\(\/workspace\/briefs\/presences\/PRD\.md\); 1 tickets touched \(\/workspace\/briefs\/\.forge\/changes\/4\/\)$/);
});
