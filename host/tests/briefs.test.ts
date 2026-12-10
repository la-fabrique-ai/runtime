// Le dossier des briefs et ses règles (plan a des briefs, tâche 1).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseConfig } from "../src/services/config/config.ts";
import { briefsDir, isBriefPath, isSetName, readPilotMarks, writePilotMarks } from "../src/services/briefs/store.ts";
import { hashFile, listSet } from "../../shared/src/workstation-api/briefs-archive.ts";

// readStoreFile vérifie le fichier ouvert par /proc/self/fd, que seul Linux a (l'hôte est sous Linux) :
// ailleurs, les tests qui lisent un fichier du magasin sont sautés, avec cette raison.
const NEEDS_PROC = process.platform === "linux" ? false : "readStoreFile reads /proc/self/fd, which only Linux has";

let home: string;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "forge-briefs-")));
  delete process.env.XDG_DATA_HOME;
  process.env.FORGE_HOME = home;
  process.env.FORGE_MIRRORS = join(home, "mirrors");
  process.env.FORGE_WORKSPACES = join(home, "workspaces");
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const k of ["FORGE_HOME", "FORGE_MIRRORS", "FORGE_WORKSPACES"]) delete process.env[k];
});

const project = (briefs?: unknown, base = "~/tickets") => parseConfig("/c.json", {
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base }, ...(briefs === undefined ? {} : { briefs }) },
}).project!;

test("a brief path: relative segments of [A-Za-z0-9._ -], at most 400 bytes, never . .. nor .forge", () => {
  assert.ok(isBriefPath("epics/epic 1/tickets.toml"));
  assert.ok(isBriefPath("mockup.pdf"));
  for (const bad of ["../x", "/abs", "a//b", "a/./b", ".forge/x", ".forge", "a/", "", `a/${"x".repeat(399)}`, "a\nb/c", "a/b\u0000", 3]) {
    assert.equal(isBriefPath(bad), false, JSON.stringify(bad));
  }
  assert.ok(isBriefPath("x".repeat(400)));
});

test("a set name is a repository name", () => {
  assert.ok(isSetName("checkout-v2"));
  for (const bad of ["Mes Specs", "-a", "a--b", "a/b", ".forge", ""]) assert.equal(isSetName(bad), false, bad);
});

test("listSet lists regular files by path with their size and hash, never a link nor .forge", () => {
  const set = join(home, "store", "s");
  mkdirSync(join(set, "epics"), { recursive: true });
  mkdirSync(join(set, ".forge"), { recursive: true });
  writeFileSync(join(set, "epics", "e1.md"), "one\n");
  writeFileSync(join(set, "a.md"), "a");
  writeFileSync(join(set, ".forge", "pilot.json"), "{}");
  writeFileSync(join(home, "outside"), "secret");
  symlinkSync(join(home, "outside"), join(set, "link.md"));
  symlinkSync(home, join(set, "dir-link"));
  assert.deepEqual(listSet(join(home, "store"), "s"), [
    { path: "a.md", bytes: 1, hash: hashFile(join(set, "a.md")) },
    { path: "epics/e1.md", bytes: 4, hash: hashFile(join(set, "epics", "e1.md")) },
  ]);
  assert.equal(hashFile(join(set, "a.md")), "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb");
});

test("the Pilot's marks are written then read back; none is an empty list", () => {
  const store = join(home, "store");
  mkdirSync(join(store, "s"), { recursive: true });
  assert.deepEqual(readPilotMarks(store, "s"), {});
  writePilotMarks(store, "s", { "notes/a.md": "abc" });
  assert.deepEqual(readPilotMarks(store, "s"), { "notes/a.md": "abc" });
});

test("project.briefs.dir: absolute or ~/, the default under forge's data", () => {
  assert.deepEqual(project().briefs, { dir: "~/.local/share/agent-forge/briefs" });
  assert.deepEqual(project({ dir: "/srv/briefs" }).briefs, { dir: "/srv/briefs" });
  for (const bad of [{ dir: "briefs" }, { dir: 3 }, { other: 1 }]) {
    assert.throws(() => project(bad), /project\.briefs/);
  }
});

test("briefsDir creates the store 0750 (its group reads it) and refuses one inside the ticket base, a mirror or a workspace", () => {
  const dir = briefsDir(project());
  assert.equal(dir, join(home, ".local", "share", "agent-forge", "briefs"));
  assert.equal(statSync(dir).mode & 0o777, 0o750);
  assert.throws(() => briefsDir(project({ dir: "~/tickets/briefs" })), /project\.briefs\.dir .* lies inside the ticket base/);
  assert.throws(() => briefsDir(project({ dir: "~/mirrors/b" })), /lies inside forge's mirrors/);
  assert.throws(() => briefsDir(project({ dir: "~/workspaces/b" })), /lies inside forge's workspaces/);
});

// Relecture finale de la PR 215 : l'hôte ne suit jamais un lien planté dans le
// dossier des briefs (le contrôle peut l'écrire).
test("readStoreFile reads a file of the store; a link, or a link among its folders, is refused", { skip: NEEDS_PROC }, async () => {
  const { readStoreFile } = await import("../src/services/briefs/store.ts");
  const store = join(home, "store");
  mkdirSync(join(store, "s", "d"), { recursive: true });
  writeFileSync(join(store, "s", "d", "a.md"), "in the store");
  writeFileSync(join(home, "secret"), "the token");
  mkdirSync(join(home, "outside"));
  writeFileSync(join(home, "outside", "a.md"), "outside");
  symlinkSync(join(home, "secret"), join(store, "s", "link.md"));
  symlinkSync(join(home, "outside"), join(store, "s", "via"));
  assert.equal(readStoreFile(store, "s/d/a.md").toString(), "in the store");
  for (const bad of ["s/link.md", "s/via/a.md", "s/none.md", "../secret"]) {
    assert.throws(() => readStoreFile(store, bad), /is not a file of the brief store/, bad);
  }
});
