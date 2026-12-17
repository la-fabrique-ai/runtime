// L'hôte reçoit un jeu de briefs et rend ce que le Pilote a écrit (plan a des
// briefs, tâche 2), avec de vraies archives.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readPilotMarks, writePilotMarks } from "../src/services/briefs/store.ts";
import { hashFile, writeArchive } from "../../shared/src/workstation-api/briefs-archive.ts";
import { confirmSent, listSets, pushEntries, sendSet } from "../src/services/briefs/receive.ts";
import { deposit as receiveSet } from "../../tests/lib/briefs-deposit.ts";

// readStoreFile vérifie le fichier ouvert par /proc/self/fd, que seul Linux a (l'hôte est sous Linux) :
// ailleurs, les tests qui lisent un fichier du magasin sont sautés, avec cette raison.
const NEEDS_PROC = process.platform === "linux" ? false : "readStoreFile reads /proc/self/fd, which only Linux has";

let root: string;
let store: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "forge-briefs-xfer-")));
  store = join(root, "store");
  mkdirSync(store, { mode: 0o700 });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// Un dossier de l'humain, puis son archive écrite par forge.
function folder(name: string, files: Record<string, string>): string {
  const dir = join(root, name);
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(join(dir, p, ".."), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  return dir;
}
function archive(dir: string, paths: string[]): string {
  const out = join(root, `${Math.random()}.tar`);
  writeArchive(out, dir, paths);
  return out;
}
// Une archive du vrai tar, pour ce que forge n'écrirait jamais.
function gnuTar(cwd: string, args: string[]): string {
  const out = join(root, `${Math.random()}.tar`);
  // COPYFILE_DISABLE : sans lui, le tar de macOS ajoute un fichier ._<nom> à côté de chaque entrée.
  const r = spawnSync("tar", ["-cf", out, ...args], { cwd, encoding: "utf8", env: { ...process.env, COPYFILE_DISABLE: "1" } });
  assert.equal(r.status, 0, r.stderr);
  return out;
}
const leftovers = () => readdirSync(store).filter((n) => n.startsWith(".") && n !== ".forge");
const setFiles = (set: string) => {
  const out: Record<string, string> = {};
  const walk = (d: string, rel: string) => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      const p = rel ? `${rel}/${n.name}` : n.name;
      if (n.isDirectory()) walk(join(d, n.name), p);
      else out[p] = readFileSync(join(d, n.name), "utf8");
    }
  };
  walk(join(store, set), "");
  return out;
};

test("a clean deposit replaces the briefs it carries, says what was added, changed and removed, and leaves every other brief of the set", () => {
  const v1 = folder("v1", { "a.md": "a", "epics/e 1/tickets.toml": "t", "epics/gone.md": "g", "other.md": "o" });
  assert.deepEqual(receiveSet(store, "shop", archive(v1, ["a.md", "epics/e 1/tickets.toml", "epics/gone.md", "other.md"])),
    { added: ["a.md", "epics/e 1/tickets.toml", "epics/gone.md", "other.md"], changed: [], removed: [], change: null,
      entries: { "a.md": { version: 1, outcome: "pushed" }, epics: { version: 1, outcome: "pushed" }, "other.md": { version: 1, outcome: "pushed" } } });
  const long = `${"d".repeat(150)}/${"f".repeat(200)}.md`;
  const v2 = folder("v2", { "epics/e 1/tickets.toml": "t", [long]: "long", "a.md": "a2" });
  // `a.md` and `epics` are sent, `other.md` is not: it stays; `epics/gone.md` is not in the new `epics`: it goes.
  assert.deepEqual(receiveSet(store, "shop", archive(v2, ["a.md", "epics/e 1/tickets.toml"])),
    { added: [], changed: ["a.md"], removed: ["epics/gone.md"], change: null,
      entries: { "a.md": { version: 2, outcome: "pushed" }, epics: { version: 2, outcome: "pushed" } } });
  const again = receiveSet(store, "shop", archive(v2, ["a.md", "epics/e 1/tickets.toml"]));
  assert.deepEqual(again.entries, { "a.md": { version: 2, outcome: "same" }, epics: { version: 2, outcome: "same" } });
  assert.deepEqual(setFiles("shop"), { "a.md": "a2", "epics/e 1/tickets.toml": "t", "other.md": "o" });
  assert.deepEqual(leftovers(), []);
});

test("an archive with ../escape, a symbolic link, a file over the bound or 5,001 files is refused: the set unchanged, no staging left", () => {
  const v1 = folder("v1", { "a.md": "a" });
  receiveSet(store, "shop", archive(v1, ["a.md"]));
  const sub = folder("evil/sub", { "x": "" });
  writeFileSync(join(root, "evil", "escape"), "out");
  symlinkSync("/etc/passwd", join(sub, "link.md"));
  const big = join(root, "big");
  mkdirSync(big);
  writeFileSync(join(big, "huge.pdf"), Buffer.alloc(26_214_401));
  const many = folder("many", Object.fromEntries(Array.from({ length: 5001 }, (_, i) => [`f${i}.md`, ""])));
  const cases: [string, RegExp][] = [
    [gnuTar(sub, ["-P", "../escape"]), /\.\.\/escape is not a path of a brief set/],
    [gnuTar(sub, ["link.md"]), /link\.md is not a regular file or a folder/],
    [archive(big, ["huge.pdf"]), /huge\.pdf is larger than 25 MiB/],
    [archive(many, readdirSync(many)), /more than 5000 files/],
  ];
  for (const [tar, why] of cases) {
    assert.throws(() => receiveSet(store, "shop", tar), why);
    assert.deepEqual(setFiles("shop"), { "a.md": "a" });
    assert.deepEqual(leftovers(), []);
  }
  // A connection cut halfway: the archive is incomplete.
  const whole = readFileSync(archive(v1, ["a.md"]));
  const cut = join(root, "cut.tar");
  writeFileSync(cut, whole.subarray(0, 700));
  assert.throws(() => receiveSet(store, "shop", cut), /the archive is incomplete/);
  assert.deepEqual(setFiles("shop"), { "a.md": "a" });
  assert.deepEqual(leftovers(), []);
});

test("a deposit that drops, or changes, a file the Pilot wrote in a brief it carries and nobody pulled is refused naming it", () => {
  const v1 = folder("v1", { "d/a.md": "a" });
  receiveSet(store, "shop", archive(v1, ["d/a.md"]));
  writeFileSync(join(store, "shop", "d", "pilot.md"), "from the Pilot");
  writePilotMarks(store, "shop", { "d/pilot.md": hashFile(join(store, "shop", "d", "pilot.md")) });
  assert.throws(() => receiveSet(store, "shop", archive(v1, ["d/a.md"])), /d\/pilot\.md was written by the Pilot and never pulled/);
  const other = folder("other", { "d/a.md": "a", "d/pilot.md": "mine" });
  assert.throws(() => receiveSet(store, "shop", archive(other, ["d/a.md", "d/pilot.md"])), /d\/pilot\.md was written by the Pilot/);
  // Pulled, then pushed back as it was: accepted, and the marks follow the set.
  const same = folder("same", { "d/a.md": "a2", "d/pilot.md": "from the Pilot" });
  receiveSet(store, "shop", archive(same, ["d/a.md", "d/pilot.md"]));
  assert.deepEqual(Object.keys(readPilotMarks(store, "shop")), ["d/pilot.md"]);
});

test("briefs-send archives only the Pilot's files; briefs-sent clears a mark only when its hash matches", { skip: NEEDS_PROC }, () => {
  const v1 = folder("v1", { "a.md": "a" });
  receiveSet(store, "shop", archive(v1, ["a.md"]));
  for (const [p, t] of [["n/one.md", "1"], ["two.md", "2"]]) {
    mkdirSync(join(store, "shop", p, ".."), { recursive: true });
    writeFileSync(join(store, "shop", p), t);
  }
  const marks = { "n/one.md": hashFile(join(store, "shop", "n/one.md")), "two.md": hashFile(join(store, "shop", "two.md")) };
  writePilotMarks(store, "shop", marks);
  const out = join(root, "sent.tar");
  assert.deepEqual(sendSet(store, "shop", out), [{ path: "n/one.md", hash: marks["n/one.md"] }, { path: "two.md", hash: marks["two.md"] }]);
  // The archive holds the two files, read back by forge's own reader into another store.
  const back = join(root, "back");
  mkdirSync(back);
  receiveSet(back, "copy", out);
  assert.deepEqual(readdirSync(join(back, "copy")).sort(), ["n", "two.md"]);
  // The Pilot rewrote two.md after the send: its mark stays.
  writeFileSync(join(store, "shop", "two.md"), "2 again");
  writePilotMarks(store, "shop", { ...marks, "two.md": hashFile(join(store, "shop", "two.md")) });
  confirmSent(store, "shop", [{ path: "n/one.md", hash: marks["n/one.md"] }, { path: "two.md", hash: marks["two.md"] }]);
  assert.deepEqual(Object.keys(readPilotMarks(store, "shop")), ["two.md"]);
  assert.throws(() => sendSet(store, "nope", out), /no brief set nope/);
});

test("briefs-list gives each set with its files, size, date and Pilot marks", () => {
  receiveSet(store, "shop", archive(folder("v1", { "a.md": "abc", "b/c.md": "d" }), ["a.md", "b/c.md"]));
  writePilotMarks(store, "shop", { "a.md": "x" });
  const [s] = listSets(store);
  assert.deepEqual({ ...s, modified: typeof s.modified }, { set: "shop", files: 2, bytes: 4, modified: "string", pilot: 1 });
  assert.ok(!existsSync(join(store, ".staging")));
});

// Relecture finale de la PR 215 : deux dépôts qui se croisent ne se défont pas.
test("a deposit clears the leftovers of an interrupted one, never the staging folder of a deposit under way", () => {
  const v1 = folder("v1", { "a.md": "a" });
  const fresh = join(store, ".staging-other");
  const old = join(store, ".staging-crashed");
  mkdirSync(fresh);
  mkdirSync(old);
  const hourAgo = new Date(Date.now() - 2 * 3600 * 1000);
  utimesSync(old, hourAgo, hourAgo);
  receiveSet(store, "shop", archive(v1, ["a.md"]));
  assert.ok(existsSync(fresh), "a deposit under way keeps its staging folder");
  assert.ok(!existsSync(old), "an old leftover is cleared");
});

test("briefs-send and a deposit never follow a set folder replaced by a link", () => {
  const v1 = folder("v1", { "a.md": "a" });
  receiveSet(store, "shop", archive(v1, ["a.md"]));
  mkdirSync(join(root, "outside", "n"), { recursive: true });
  writeFileSync(join(root, "outside", "n", "one.md"), "secret");
  // The Pilot's marks name n/one.md, and the set's n folder is a link out of the store.
  symlinkSync(join(root, "outside", "n"), join(store, "shop", "n"));
  writePilotMarks(store, "shop", { "n/one.md": "x" });
  assert.throws(() => sendSet(store, "shop", join(root, "sent.tar")), /is not a file of the brief store/);
  // A set that is itself a link: refused, the link left as it is.
  symlinkSync(join(root, "outside"), join(store, "other"));
  assert.throws(() => receiveSet(store, "other", archive(v1, ["a.md"])), /other is not a folder of the brief store/);
  assert.deepEqual(listSets(store).map((s) => s.set), ["shop"]);
});

// Relecture de la PR 215, point 3.
test("a crash between the two renames of a swap loses neither the Pilot's marks nor the brief", () => {
  const v1 = folder("v1", { "d/a.md": "a" });
  receiveSet(store, "shop", archive(v1, ["d/a.md"]));
  writeFileSync(join(store, "shop", "d", "pilot.md"), "from the Pilot");
  writePilotMarks(store, "shop", { "d/pilot.md": hashFile(join(store, "shop", "d", "pilot.md")) });
  // The swap stopped between its two renames: the brief is aside, the new one in staging.
  mkdirSync(join(store, ".old-shop.crashed"));
  renameSync(join(store, "shop", "d"), join(store, ".old-shop.crashed", "d"));
  mkdirSync(join(store, ".staging-shop-crashed"));
  // The next deposit (from a machine that saw version 1) drops the Pilot's file: refused, the marks still there; the brief is back.
  assert.throws(() => receiveSet(store, "shop", archive(v1, ["d/a.md"]), { d: 1 }), /d\/pilot\.md was written by the Pilot and never pulled/);
  assert.deepEqual(Object.keys(readPilotMarks(store, "shop")), ["d/pilot.md"]);
  assert.equal(readFileSync(join(store, "shop", "d", "pilot.md"), "utf8"), "from the Pilot");
});

test("an archive holding a file and then a folder of the same name is refused as a deposit", () => {
  const one = folder("one", { "a": "x" });
  const two = folder("two", { "a/b.md": "y" });
  const tar = join(root, "both.tar");
  const r = spawnSync("tar", ["-cf", tar, "-C", one, "a", "-C", two, "a/b.md"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.throws(() => receiveSet(store, "shop", tar), /a is both a file and a folder/);
  assert.deepEqual(leftovers(), []);
});
