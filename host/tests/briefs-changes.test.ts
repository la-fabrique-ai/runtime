// Un dépôt garde l'avant de ce qu'il change dans les briefs d'un ticket (plan c des briefs, tâche 2).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deposit as receiveSet } from "../../tests/lib/briefs-deposit.ts";
import { writeArchive } from "../../shared/src/workstation-api/briefs-archive.ts";
import { hashBrief, readLinks, writeLinks } from "../../shared/src/ticket/brief-links.ts";

// readStoreFile vérifie le fichier ouvert par /proc/self/fd, que seul Linux a (l'hôte est sous Linux) :
// ailleurs, les tests qui lisent un fichier du magasin sont sautés, avec cette raison.
const NEEDS_PROC = process.platform === "linux" ? false : "readStoreFile reads /proc/self/fd, which only Linux has";

let root: string;
let store: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "forge-briefs-changes-")));
  store = join(root, "store");
  mkdirSync(store);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// Dépose `files` comme le jeu shop, par une vraie archive.
function deposit(files: Record<string, string>) {
  const dir = mkdtempSync(join(root, "src-"));
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(join(dir, p, ".."), { recursive: true });
    writeFileSync(join(dir, p), t);
  }
  const tar = join(root, `${Math.random()}.tar`);
  writeArchive(tar, dir, Object.keys(files));
  return receiveSet(store, "shop", tar);
}
const changeDir = (n: number) => join(store, ".forge", "changes", String(n));

test("a deposit that changes a linked file and removes another from its brief writes change 1: both previous versions, the list, the links take the new hash and null", { skip: NEEDS_PROC }, () => {
  deposit({ "s1.md": "one", "d/s2.md": "two", "d/keep.md": "k", "free.md": "x" });
  writeLinks(store, "T-1", [{ path: "shop/s1.md", hash: hashBrief(store, "shop/s1.md") }, { path: "shop/d/s2.md", hash: hashBrief(store, "shop/d/s2.md") }]);
  writeLinks(store, "T-2", [{ path: "shop/s1.md", hash: hashBrief(store, "shop/s1.md") }]);
  const r = deposit({ "s1.md": "one, changed", "d/keep.md": "k" });
  assert.deepEqual(r.change, { number: 1, tickets: ["T-1", "T-2"] });
  assert.equal(readFileSync(join(changeDir(1), "before", "shop", "s1.md"), "utf8"), "one");
  assert.equal(readFileSync(join(changeDir(1), "before", "shop", "d", "s2.md"), "utf8"), "two");
  const c = JSON.parse(readFileSync(join(changeDir(1), "change.json"), "utf8"));
  assert.deepEqual([c.version, c.set, typeof c.at], [1, "shop", "string"]);
  assert.deepEqual(c.tickets, [
    { ticket: "T-1", paths: [{ path: "shop/d/s2.md", what: "removed" }, { path: "shop/s1.md", what: "changed" }] },
    { ticket: "T-2", paths: [{ path: "shop/s1.md", what: "changed" }] },
  ]);
  assert.deepEqual(readLinks(store, "T-1"), [{ path: "shop/s1.md", hash: hashBrief(store, "shop/s1.md"), version: 2 }, { path: "shop/d/s2.md", hash: null, version: 2 }]);
  // T-41: each link says the version of its brief that its new hash comes from.
  // The brief the deposit did not carry stays as it was.
  assert.equal(readFileSync(join(store, "shop", "free.md"), "utf8"), "x");
});

test("a deposit that changes only unlinked files records nothing; the same deposit again records nothing; a second real change is change 2", { skip: NEEDS_PROC }, () => {
  deposit({ "s1.md": "one", "free.md": "x" });
  writeLinks(store, "T-1", [{ path: "shop/s1.md", hash: hashBrief(store, "shop/s1.md") }]);
  assert.equal(deposit({ "s1.md": "one", "free.md": "y" }).change, null);
  assert.ok(!existsSync(join(store, ".forge", "changes")));
  assert.equal(deposit({ "s1.md": "two", "free.md": "y" }).change?.number, 1);
  assert.equal(deposit({ "s1.md": "two", "free.md": "y" }).change, null);
  assert.equal(deposit({ "s1.md": "three", "free.md": "y" }).change?.number, 2);
});

// Relecture de la PR 215, point 3 : un fichier lié retiré, puis remis, compte comme un changement.
test("a linked file removed, then put back, takes its hash again at the next deposit and counts as a change", { skip: NEEDS_PROC }, () => {
  deposit({ "d/s1.md": "one", "d/free.md": "x" });
  writeLinks(store, "T-1", [{ path: "shop/d/s1.md", hash: hashBrief(store, "shop/d/s1.md") }]);
  assert.equal(deposit({ "d/free.md": "x" }).change?.number, 1);
  assert.deepEqual(readLinks(store, "T-1"), [{ path: "shop/d/s1.md", hash: null, version: 2 }]);
  const back = deposit({ "d/s1.md": "one again", "d/free.md": "x" });
  assert.deepEqual(back.change, { number: 2, tickets: ["T-1"] });
  const c = JSON.parse(readFileSync(join(changeDir(2), "change.json"), "utf8"));
  assert.deepEqual(c.tickets, [{ ticket: "T-1", paths: [{ path: "shop/d/s1.md", what: "added" }] }]);
  assert.equal(readLinks(store, "T-1")[0]!.hash, hashBrief(store, "shop/d/s1.md"));
});
