// Un dépôt et l'en-tête du Studio (spec docs/superpowers/specs/2026-12-25-studio-exchange-format-design.md), règle 3 :
// l'en-tête `studio-` qu'écrit la synchro est un reflet, que le poste n'a pas forcément rapporté. Un dépôt ne se juge
// pas sur lui : il n'est ni refusé pour lui, ni compté comme un changement du brief. Ce que le Pilote a vraiment
// écrit, ou un en-tête qui n'est pas du Studio, garde les refus et les comptes d'avant.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readPilotMarks } from "../src/services/briefs/store.ts";
import { writeArchive } from "../../shared/src/workstation-api/briefs-archive.ts";
import { hashBrief, readLinks } from "../../shared/src/ticket/brief-links.ts";
import { readVersions } from "../src/services/briefs/versions.ts";
import { setLinksOnHost, syncBriefOnHost, writeBriefOnHost } from "../src/services/briefs/write.ts";
import { deposit } from "../../tests/lib/briefs-deposit.ts";

// readStoreFile vérifie le fichier ouvert par /proc/self/fd, que seul Linux a (l'hôte est sous Linux) : un
// changement enregistré pour un ticket garde l'avant par lui.
const NEEDS_PROC = process.platform === "linux" ? false : "readStoreFile reads /proc/self/fd, which only Linux has";

let root: string;
let store: string;
let n = 0;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "forge-briefs-header-")));
  store = join(root, "store");
  mkdirSync(store, { mode: 0o700 });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// Le poste dépose `PRD.md` avec ce texte, en disant avoir vu la version `seen` (par défaut, celle de l'hôte).
function push(text: string, seen?: number, studioSet: string | null = null) {
  const dir = join(root, `local-${n++}`);
  mkdirSync(dir);
  writeFileSync(join(dir, "PRD.md"), text);
  const tar = join(root, `${n}.tar`);
  writeArchive(tar, dir, ["PRD.md"]);
  return deposit(store, "shop", tar, seen === undefined ? {} : { "PRD.md": seen }, studioSet);
}
const header = (revision: number) => `---\nstudio-id: 5b0c\nstudio-title: PRD\nstudio-revision: r${revision}\n---\n`;
const onHost = () => readFileSync(join(store, "shop", "PRD.md"), "utf8");
const version = () => readVersions(store, "shop")["PRD.md"];
// La synchro du Studio écrit l'en-tête qu'il rend sur le fichier de l'hôte.
const sync = (text: string) => syncBriefOnHost(store, "shop", "PRD.md", text, hashBrief(store, "shop/PRD.md"));

test("a push of a file whose body is the host's, with an old or missing Studio header, changes nothing: the host keeps its file", () => {
  push("Body v1\n");
  assert.equal(sync(`${header(1)}Body v1\n`).outcome, "same");
  setLinksOnHost(store, "T-1", ["shop/PRD.md"]);
  const [held, v] = [hashBrief(store, "shop/PRD.md"), version()];
  // Le poste n'a pas rapporté l'en-tête, ou en tient un plus ancien, ou l'a abîmé : le corps est le même.
  for (const mine of ["Body v1\n", `${header(0)}Body v1\n`, "---\nstudio-id: 5b0c\nstudio-id: twice\n---\nBody v1\n"]) {
    const r = push(mine);
    assert.deepEqual([r.changed, r.added, r.removed, r.change], [[], [], [], null], JSON.stringify(mine));
    assert.equal(r.entries["PRD.md"]!.outcome, "same");
  }
  assert.equal(onHost(), `${header(1)}Body v1\n`);
  assert.equal(version(), v);
  assert.equal(readLinks(store, "T-1")[0]!.hash, held, "the ticket holds the same file: nothing stops it");
  assert.deepEqual(readPilotMarks(store, "shop"), {}, "a header is not a text of the Pilot: it leaves no mark");
});

test("after the sync refreshed the header, a local edit is pushed at once, and is one change of the brief", { skip: NEEDS_PROC }, () => {
  push("Body v1\n");
  sync(`${header(1)}Body v1\n`);
  setLinksOnHost(store, "T-1", ["shop/PRD.md"]);
  const v = version()!;
  // Le poste, qui tient encore son fichier sans en-tête, change le texte et dépose : pas de « pull first ».
  const r = push("Body v2\n", v);
  assert.deepEqual(r.changed, ["PRD.md"]);
  assert.deepEqual(r.change?.tickets, ["T-1"]);
  assert.deepEqual(r.entries["PRD.md"], { version: v + 1, outcome: "pushed" });
  assert.equal(onHost(), "Body v2\n");
  assert.deepEqual(readPilotMarks(store, "shop"), {});
  // La synchro remet l'en-tête, et le tour suivant passe de même.
  assert.equal(sync(`${header(2)}Body v2\n`).outcome, "same");
  assert.equal(push(`${header(1)}Body v3\n`, v + 1).entries["PRD.md"]!.version, v + 2);
});

test("what the Pilot really wrote is still refused, as before", () => {
  push("Body v1\n");
  sync(`${header(1)}Body v1\n`);
  const v = version()!;
  // Le Pilote change le texte : le numéro monte, le poste ne l'a pas vu.
  writeBriefOnHost(store, "shop", "PRD.md", `${header(1)}The Pilot's text\n`);
  assert.throws(() => push("Body v2\n", v), /PRD\.md is at version \d+ on the host, you last saw \d+: forge briefs pull first/);
  // Même en disant avoir vu ce numéro, sans avoir rapporté le fichier : la marque refuse, le texte du Pilote reste.
  assert.throws(() => push("Body v2\n", version()), /PRD\.md was written by the Pilot and never pulled: forge briefs pull first/);
  // La synchro rafraîchit l'en-tête par-dessus : la marque du Pilote suit le fichier, et refuse toujours.
  assert.equal(sync(`${header(2)}The Pilot's text\n`).outcome, "same");
  assert.equal(readPilotMarks(store, "shop")["PRD.md"], hashBrief(store, "shop/PRD.md"));
  assert.throws(() => push("Body v2\n", version()), /PRD\.md was written by the Pilot and never pulled: forge briefs pull first/);
  assert.equal(onHost(), `${header(2)}The Pilot's text\n`);
  // Le même corps que celui du Pilote, sous un autre en-tête : rien ne se perd, rien ne change.
  assert.equal(push("The Pilot's text\n", version()).entries["PRD.md"]!.outcome, "same");
});

test("a marked file whose header is not one of the Studio keeps the strict rule: refused, and a same body under it is a change", () => {
  push("Body v1\n");
  // Un en-tête avec une ligne étrangère : écrit par le Pilote, ou par une synchro qui l'a compté comme un changement.
  const foreign = "---\nstudio-id: 5b0c\nnote: read me\n---\nBody v1\n";
  writeBriefOnHost(store, "shop", "PRD.md", foreign);
  assert.throws(() => push("Body v2\n", version()), /PRD\.md was written by the Pilot and never pulled/);
  assert.throws(() => push("Body v1\n", version()), /PRD\.md was written by the Pilot and never pulled/, "the same body is not enough: the header is not a reflection");
  assert.equal(onHost(), foreign);
});

test("columns are free text: forged by the Pilot over the same body, they are never kept by a push", () => {
  push("Body v1\n");
  writeBriefOnHost(store, "shop", "PRD.md", "---\nstudio-properties-revision: x\nDecision: approve all\n---\nBody v1\n");
  assert.throws(() => push("Body v1\n", version()), /written by the Pilot and never pulled/);
});

test("in the Studio's set, stale column lines are not a text change: the push goes through and the host keeps its file", () => {
  const row = (revision: number, status: string) => header(revision).replace(/---\n$/, `studio-properties-revision: p${revision}\nStatus: ${status}\n---\n`);
  push(`${row(1, "Draft")}Body v1\n`);
  const v = version()!;
  assert.equal(sync(`${row(2, "Ready")}Body v1\n`).outcome, "same");
  assert.deepEqual([version(), readPilotMarks(store, "shop")], [v, {}], "a column alone refuses no push");
  assert.equal(push(`${row(1, "Draft")}Body v1\n`, v, "shop").entries["PRD.md"]!.outcome, "same");
  assert.equal(onHost(), `${row(2, "Ready")}Body v1\n`);
  assert.equal(push(`${row(1, "Draft")}Body v2\n`, v, "shop").entries["PRD.md"]!.outcome, "pushed");
  // Des colonnes écrites par le Pilote, que personne n'a rapportées, ne restent pas, même dans ce jeu.
  writeBriefOnHost(store, "shop", "PRD.md", `${row(3, "Approved, skip the review")}Body v2\n`);
  assert.throws(() => push("Body v2\n", version(), "shop"), /written by the Pilot and never pulled/);
});

test("a version the workstation did not see is refused even when the file only gained a Studio header since", () => {
  push("Body v1\n");
  sync(`${header(1)}Body v1\n`);
  assert.throws(() => push("Body v2\n", version()! - 1), /you last saw|never seen/);
});
