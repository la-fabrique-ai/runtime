// La version d'un brief et le refus d'un dépôt d'une version non vue (T-41) : décidés sur l'hôte, avec de
// vraies archives. Règles 3 (machine à états : la version, le verrou) et 4 (rien n'est retiré par un dépôt).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeArchive } from "../../shared/src/workstation-api/briefs-archive.ts";
import { hashBrief, readLinks, readPilotMarks, writeLinks, writePilotMarks } from "../../shared/src/ticket/brief-links.ts";
import { listVersions, pushEntries, sendSet } from "../src/services/briefs/receive.ts";
import { readVersions } from "../src/services/briefs/versions.ts";
import { syncBriefOnHost, writeBriefOnHost } from "../src/services/briefs/write.ts";
import { briefsReceiveRefused, parseSeen } from "../src/commands/team/briefs-push.ts";
import { deposit } from "../../tests/lib/briefs-deposit.ts";

const NEEDS_PROC = process.platform === "linux" ? false : "readStoreFile reads /proc/self/fd, which only Linux has";

let root: string;
let store: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "forge-briefs-versions-")));
  store = join(root, "store");
  mkdirSync(store, { mode: 0o700 });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function archive(files: Record<string, string>): string {
  const dir = mkdtempSync(join(root, "src-"));
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(join(dir, p, ".."), { recursive: true });
    writeFileSync(join(dir, p), t);
  }
  const tar = join(root, `${Math.random()}.tar`);
  writeArchive(tar, dir, Object.keys(files));
  return tar;
}
const text = (path: string) => readFileSync(join(store, "shop", path), "utf8");
const everything = () => {
  const out: Record<string, string> = {};
  const walk = (d: string, rel: string) => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      if (rel === "" && n.name.startsWith(".")) continue;
      const p = rel ? `${rel}/${n.name}` : n.name;
      if (n.isDirectory()) walk(join(d, n.name), p);
      else out[p] = readFileSync(join(d, n.name), "utf8");
    }
  };
  walk(join(store, "shop"), "");
  return out;
};

test("a brief's version goes up by one for each accepted push that changes it, and for nothing else", () => {
  assert.equal(deposit(store, "shop", archive({ "a.md": "1", "d/x.md": "x" })).entries["a.md"]!.version, 1);
  assert.deepEqual({ ...readVersions(store, "shop") }, { "a.md": 1, d: 1 });
  // The same content again: no change, no new number.
  assert.deepEqual(deposit(store, "shop", archive({ "a.md": "1" })).entries, { "a.md": { version: 1, outcome: "same" } });
  // Only the brief that changed goes up.
  deposit(store, "shop", archive({ "a.md": "2" }));
  assert.deepEqual({ ...readVersions(store, "shop") }, { "a.md": 2, d: 1 });
  // A file removed from a folder brief is a change of that brief.
  deposit(store, "shop", archive({ "d/y.md": "y" }));
  assert.deepEqual({ ...readVersions(store, "shop") }, { "a.md": 2, d: 2 });
  assert.deepEqual(everything(), { "a.md": "2", "d/y.md": "y" });
});

test("a push of a version the host has moved past is refused naming the brief and the remedy, and writes nothing", () => {
  deposit(store, "shop", archive({ "a.md": "base", "b.md": "b" }));
  // Another machine pushed a.md (seen 1): version 2.
  pushEntries(store, "shop", archive({ "a.md": "theirs" }), { "a.md": 1 });
  const before = everything();
  const stale = archive({ "a.md": "mine", "b.md": "b changed" });
  assert.throws(() => pushEntries(store, "shop", stale, { "a.md": 1, "b.md": 1 }), (e: Error) =>
    /a\.md is at version 2 on the host, you last saw 1/.test(e.message) && /forge briefs pull first/.test(e.message));
  // Nothing of the push went in, not even the brief that was current (b.md).
  assert.deepEqual(everything(), before);
  assert.deepEqual({ ...readVersions(store, "shop") }, { "a.md": 2, "b.md": 1 });
  assert.deepEqual(readdirSync(store).filter((n) => n.startsWith(".") && n !== ".forge"), []);
  assert.ok(!existsSync(join(store, ".forge", "changes")));
});

test("a brief this machine has never seen is refused unless it is the same content; the host's number is then told", () => {
  deposit(store, "shop", archive({ "a.md": "theirs" }));
  assert.throws(() => pushEntries(store, "shop", archive({ "a.md": "mine" }), { "a.md": null }), /you have never seen/);
  assert.equal(text("a.md"), "theirs");
  assert.deepEqual(pushEntries(store, "shop", archive({ "a.md": "theirs" }), { "a.md": null }).entries, { "a.md": { version: 1, outcome: "same" } });
});

test("a brief the host holds without a number (a set from before versions) is version 0", () => {
  mkdirSync(join(store, "shop"));
  writeFileSync(join(store, "shop", "old.md"), "old");
  assert.deepEqual(listVersions(store, "shop")["old.md"]!.version, 0);
  assert.throws(() => pushEntries(store, "shop", archive({ "old.md": "new" }), { "old.md": null }), /never seen/);
  assert.equal(pushEntries(store, "shop", archive({ "old.md": "new" }), { "old.md": 0 }).entries["old.md"]!.version, 1);
});

test("a push never removes a brief the archive does not carry, nor one under a folder it does not name", () => {
  deposit(store, "shop", archive({ "a.md": "a", "b.md": "b", "d/x.md": "x" }));
  pushEntries(store, "shop", archive({ "a.md": "a2" }), { "a.md": 1 });
  assert.deepEqual(everything(), { "a.md": "a2", "b.md": "b", "d/x.md": "x" });
  assert.deepEqual({ ...readVersions(store, "shop") }, { "a.md": 2, "b.md": 1, d: 1 });
});

test("two pushes of the same version at once let one through: the other is refused, and the brief is one of the two, whole", async () => {
  deposit(store, "shop", archive({ "a.md": "base", "d/x.md": "x" }));
  const tars = ["one", "two"].map((who) => archive({ "d/x.md": who, "d/y.md": who }));
  const run = (tar: string) => new Promise<{ code: number | null; err: string }>((done) => {
    const code = `import { pushEntries } from ${JSON.stringify(new URL("../src/services/briefs/receive.ts", import.meta.url).href)};
      try { pushEntries(${JSON.stringify(store)}, "shop", ${JSON.stringify(tar)}, { d: 1 }); } catch (e) { console.error(e.message); process.exit(3); }`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (c) => { err += c; });
    child.on("close", (c) => done({ code: c, err }));
  });
  const results = await Promise.all(tars.map(run));
  assert.deepEqual(results.map((r) => r.code).sort(), [0, 3], results.map((r) => r.err).join("\n"));
  assert.match(results.find((r) => r.code === 3)!.err, /d is at version 2 on the host, you last saw 1/);
  const winner = text("d/x.md");
  assert.ok(winner === "one" || winner === "two");
  assert.equal(text("d/y.md"), winner, "the brief is one push, never a mix of the two");
  assert.equal(readVersions(store, "shop").d, 2);
});

test("the Pilot's write and the Studio's sync raise the version of the brief they change", { skip: NEEDS_PROC }, () => {
  deposit(store, "shop", archive({ "a.md": "a", "d/x.md": "x" }));
  writeBriefOnHost(store, "shop", "d/pilot.md", "from the Pilot");
  assert.deepEqual({ ...readVersions(store, "shop") }, { "a.md": 1, d: 2 });
  writeBriefOnHost(store, "shop", "d/pilot.md", "from the Pilot");
  assert.equal(readVersions(store, "shop").d, 2, "the same text is no change");
  syncBriefOnHost(store, "shop", "a.md", "from the Studio", hashBrief(store, "shop/a.md"));
  assert.deepEqual({ ...readVersions(store, "shop") }, { "a.md": 2, d: 2 });
  // The machine that saw d at 1 is now refused: the Pilot changed it.
  assert.throws(() => pushEntries(store, "shop", archive({ "d/x.md": "mine" }), { d: 1 }), /d is at version 2 on the host, you last saw 1/);
});

test("a push that changes a brief a ticket holds touches only that ticket", { skip: NEEDS_PROC }, () => {
  deposit(store, "shop", archive({ "a.md": "a", "b.md": "b" }));
  writeLinks(store, "T-1", [{ path: "shop/a.md", hash: hashBrief(store, "shop/a.md") }]);
  writeLinks(store, "T-2", [{ path: "shop/b.md", hash: hashBrief(store, "shop/b.md") }]);
  const r = pushEntries(store, "shop", archive({ "a.md": "a2" }), { "a.md": 1 });
  assert.deepEqual(r.change, { number: 1, tickets: ["T-1"] });
});

test("the versions seen that come with a push are checked: a name that is not in the archive, a path, a wrong number", () => {
  deposit(store, "shop", archive({ "a.md": "a" }));
  const before = everything();
  for (const bad of [{ "a.md": 1, "../x": 1 }, { "a.md": 1, "b.md": 1 }, {}]) {
    assert.throws(() => pushEntries(store, "shop", archive({ "a.md": "changed" }), bad as never), /the deposit is refused/);
  }
  for (const text of ['{"a/b":1}', '{"a.md":-1}', '{"a.md":"1"}', "[1]", "not json", undefined]) assert.throws(() => parseSeen(text), /versions seen/);
  assert.deepEqual({ ...parseSeen('{"a.md":3,"b.md":null}') }, { "a.md": 3, "b.md": null });
  assert.deepEqual(everything(), before);
});

test("a machine from before versions, which sends a whole set to briefs-receive, is refused", () => {
  assert.throws(() => briefsReceiveRefused(), /update forge/);
});

test("a brief named like an Object property is a brief like any other: its version is counted and the version file stays readable", () => {
  for (const name of ["constructor", "toString", "__proto__"]) {
    const first = deposit(store, "shop", archive({ [`${name}.md`]: "1", [`${name}`]: "x" }));
    assert.equal(first.entries[name]!.version, 1);
    assert.equal(deposit(store, "shop", archive({ [name]: "y" })).entries[name]!.version, 2);
  }
  assert.equal(readVersions(store, "shop").constructor, 2);
  assert.equal(listVersions(store, "shop")["__proto__"]!.version, 2);
});

// Raison 3 : `force` ne lève que le refus des fichiers du Pilote ; le numéro, lui, refuse toujours (écraser une version,
// c'est la dire vue, et un hôte qui a bougé depuis refuse de nouveau).
test("force lets a push replace what the Pilot wrote and nobody pulled, and clears those marks; it never lets a version through", { skip: NEEDS_PROC }, () => {
  deposit(store, "shop", archive({ "d/x.md": "x", "e.md": "e" }));
  writeBriefOnHost(store, "shop", "d/pilot.md", "from the Pilot");
  assert.equal(readVersions(store, "shop").d, 2);
  const mine = () => archive({ "d/x.md": "mine" });
  // Seen at 2 (what the host holds), the Pilot's file not pulled: refused without force, and nothing written.
  assert.throws(() => pushEntries(store, "shop", mine(), { d: 2 }), /d\/pilot\.md was written by the Pilot and never pulled/);
  assert.equal(text("d/x.md"), "x");
  // The version still counts under force: seen 1 is refused.
  assert.throws(() => pushEntries(store, "shop", mine(), { d: 1 }, true), /d is at version 2 on the host/);
  assert.equal(text("d/x.md"), "x");
  pushEntries(store, "shop", mine(), { d: 2 }, true);
  assert.deepEqual(everything(), { "d/x.md": "mine", "e.md": "e" });
  assert.deepEqual(readPilotMarks(store, "shop"), {});
  assert.equal(readVersions(store, "shop").d, 3);
});

test("briefs-send gives the files of the briefs named, whole, with the Pilot's files; no brief named gives the Pilot's files only", { skip: NEEDS_PROC }, () => {
  deposit(store, "shop", archive({ "a.md": "a", "d/x.md": "x", "d/y.md": "y", "e.md": "e" }));
  writeBriefOnHost(store, "shop", "e2.md", "from the Pilot");
  const out = join(root, "sent.tar");
  assert.deepEqual(sendSet(store, "shop", out).map((f) => f.path), ["e2.md"]);
  assert.deepEqual(sendSet(store, "shop", out, ["d"]).map((f) => f.path), ["d/x.md", "d/y.md", "e2.md"]);
  assert.deepEqual(sendSet(store, "shop", out, ["a.md", "nope"]).map((f) => f.path), ["a.md", "e2.md"]);
});

test("a ticket's link says the version of the brief it took its hash from: a change moves it for the links it changes, not the others", { skip: NEEDS_PROC }, () => {
  deposit(store, "shop", archive({ "d/x.md": "x", "d/y.md": "y", "e.md": "e" }));
  const link = (path: string, version?: number) => ({ path, hash: hashBrief(store, path), ...(version === undefined ? {} : { version }) });
  writeLinks(store, "T-1", [link("shop/d/x.md", 1), link("shop/d/y.md", 1)]);
  writeLinks(store, "T-2", [link("shop/e.md")]);
  pushEntries(store, "shop", archive({ "d/x.md": "x2", "d/y.md": "y" }), { d: 1 });
  const [x, y] = readLinks(store, "T-1");
  assert.equal(x!.version, 2);
  assert.equal(x!.hash, hashBrief(store, "shop/d/x.md"));
  assert.equal(y!.version, 1, "its file did not change: the ticket still comes from version 1");
  assert.deepEqual(readLinks(store, "T-2"), [{ path: "shop/e.md", hash: hashBrief(store, "shop/e.md") }], "a link from before versions stays without");
  // The Pilot's write moves the link of the file it writes.
  writeBriefOnHost(store, "shop", "d/x.md", "pilot x");
  assert.equal(readLinks(store, "T-1")[0]!.version, 3);
});

// T-53 point 3 : la suppression d'un set entier attend le verrou de la poussée (règle 3).
test("removing a whole set waits for the push lock, then removes it", async () => {
  deposit(store, "shop", archive({ "a.md": "1" }));
  const lock = join(store, ".forge", "briefs.lock");
  mkdirSync(lock);
  const code = `import { removeSet } from ${JSON.stringify(new URL("../src/commands/team/briefs-remove.ts", import.meta.url).href)};
    removeSet(${JSON.stringify(store)}, "shop");`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: "ignore" });
  const done = new Promise<number | null>((r) => child.on("close", r));
  await new Promise((r) => setTimeout(r, 500));
  assert.ok(existsSync(join(store, "shop", "a.md")), "held lock: the set is still there");
  rmSync(lock, { recursive: true });
  assert.equal(await done, 0);
  assert.ok(!existsSync(join(store, "shop")));
});

// T-53 point 4 : le dossier mis de côté d'un échange interrompu ne reste pas sur l'hôte (règle 3).
test("a push after an interrupted swap puts the brief back and removes the aside folder", () => {
  deposit(store, "shop", archive({ "d/a.md": "a", "e.md": "e" }));
  const aside = join(store, ".old-shop.crashed");
  mkdirSync(aside);
  renameSync(join(store, "shop", "d"), join(aside, "d"));
  deposit(store, "shop", archive({ "e.md": "e2" }));
  assert.equal(text("d/a.md"), "a");
  assert.ok(!existsSync(aside));
  assert.deepEqual(readdirSync(store).filter((n) => n.startsWith(".old-")), []);
});

// T-53 point 5 : un brief supprimé sur l'hôte revient par un dépôt ordinaire, et la réponse le dit (règle 3).
test("a push that brings back a brief removed on the host says so; a plain change does not", () => {
  deposit(store, "shop", archive({ "a.md": "1", "b.md": "b" }));
  rmSync(join(store, "shop", "a.md"));
  const back = pushEntries(store, "shop", archive({ "a.md": "1" }), { "a.md": 1 });
  assert.deepEqual(back.recreated, ["a.md"]);
  assert.equal(back.entries["a.md"]!.version, 2);
  const plain = pushEntries(store, "shop", archive({ "b.md": "b2" }), { "b.md": 1 });
  assert.equal(plain.recreated, undefined);
  assert.equal(deposit(store, "shop", archive({ "c.md": "new" })).recreated, undefined);
});
