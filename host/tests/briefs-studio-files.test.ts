// Le verbe `brief-file` : ce que l'hôte écrit et refuse d'écrire dans un jeu pour un fichier du Studio, quoi que
// l'orchestrateur envoie. Un refus par voie d'entrée : le chemin, la taille, le type, l'empreinte, un lien, un fichier
// que l'hôte n'a pas écrit.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { receiveBriefFile, type BriefFileRequest } from "../src/container-api/brief-file.ts";
import { readVersions } from "../src/services/briefs/versions.ts";
import { setLinksOnHost } from "../src/services/briefs/write.ts";
import { BRIEF_FILE_MAX, BRIEF_FILE_PART } from "../../shared/src/ticket/brief-files.ts";
import { readPilotMarks } from "../../shared/src/ticket/brief-links.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (text: string) => Buffer.concat([PNG, Buffer.from(text)]);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function setup(t: TestContext) {
  const store = realpathSync(mkdtempSync(join(tmpdir(), "brief-file-")));
  t.after(() => rmSync(store, { recursive: true, force: true }));
  mkdirSync(join(store, "shop"));
  const send = (path: string, bytes: Buffer, expect: string | null = null, over: Partial<BriefFileRequest> = {}) => receiveBriefFile(store, {
    op: "brief-file", set: "shop", path, expect, sha256: sha(bytes), size: bytes.length, offset: 0, data: bytes.toString("base64"), ...over,
  });
  const remove = (path: string, expect: string) => receiveBriefFile(store, { op: "brief-file", set: "shop", path, expect, sha256: null, size: null, offset: null, data: null });
  return { store, send, remove, file: (path: string) => join(store, "shop", path) };
}

test("a file is written, replaced and removed with the version, the mark and the tickets of a brief write", (t) => {
  const { store, send, remove, file } = setup(t);
  const [v1, v2] = [png("1"), png("2")];
  assert.deepEqual(send("prd/x.png", v1), { outcome: "written", hash: sha(v1), change: null });
  assert.ok(readFileSync(file("prd/x.png")).equals(v1));
  assert.equal(readPilotMarks(store, "shop")["prd/x.png"], sha(v1));
  assert.equal(readVersions(store, "shop")["prd"], 1);
  assert.equal(send("prd/x.png", v1, sha(v1)).outcome, "same");
  assert.equal(send("prd/x.png", v2, sha(v1)).outcome, "written");
  assert.equal(readVersions(store, "shop")["prd"], 2);
  assert.equal(remove("prd/x.png", sha(v2)).outcome, "written");
  assert.ok(!existsSync(file("prd/x.png")));
  assert.deepEqual(readdirSync(dirname(file("prd/x.png"))), [], "no temporary file stays");
});

test("a changed file stops the tickets that hold it", { skip: process.platform === "linux" ? false : "readStoreFile reads /proc/self/fd, which only Linux has" }, (t) => {
  const { store, send } = setup(t);
  send("x.png", png("1"));
  setLinksOnHost(store, "T-1", ["shop/x.png"]);
  assert.deepEqual(send("x.png", png("2"), sha(png("1"))).change, { number: 1, tickets: [{ ticket: "T-1", paths: ["shop/x.png"] }] });
});

test("a file over the size of one request arrives in ordered parts, and nothing is written before the last", (t) => {
  const { send, file } = setup(t);
  const big = Buffer.concat([PNG, Buffer.alloc(2 * BRIEF_FILE_PART, 7)]);
  const part = (offset: number) => send("x.png", big, null, { offset, data: big.toString("base64", offset, offset + BRIEF_FILE_PART) });
  assert.equal(part(0).outcome, "part");
  assert.throws(() => part(2 * BRIEF_FILE_PART), /does not follow/);
  assert.equal(part(BRIEF_FILE_PART).outcome, "part");
  assert.ok(!existsSync(file("x.png")));
  assert.equal(part(2 * BRIEF_FILE_PART).outcome, "written");
  assert.ok(readFileSync(file("x.png")).equals(big));
});

test("no path leaves the set, nor names anything but a PDF or an image", (t) => {
  const { store, send } = setup(t);
  for (const path of ["../x.png", "a/../../x.png", "/etc/x.png", ".forge/x.png", "./x.png", "a//x.png", "x.md", "x.sh", "x.svg", ".png", "x.PNG", "a\\x.png", "x\n.png"]) {
    assert.throws(() => send(path, png("1")), /path must be/, path);
  }
  assert.throws(() => send("x.png", png("1"), null, { set: "../shop" }), /set must be/);
  assert.deepEqual(readdirSync(join(store, "shop")), []);
});

test("a link on the path is never followed, to write nor to remove", (t) => {
  const { store, send, remove } = setup(t);
  const outside = join(store, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "x.png"), png("1"));
  symlinkSync(outside, join(store, "shop", "dir"));
  symlinkSync(join(outside, "x.png"), join(store, "shop", "x.png"));
  assert.throws(() => send("dir/y.png", png("2")), /not a file of the set/);
  assert.throws(() => send("x.png", png("2"), sha(png("1"))), /not a file of the set/);
  assert.throws(() => remove("dir/x.png", sha(png("1"))), /not a file of the set/);
  assert.deepEqual(readdirSync(outside), ["x.png"]);
  assert.ok(readFileSync(join(outside, "x.png")).equals(png("1")));
});

test("the size is bounded, announced and sent", (t) => {
  const { send, file } = setup(t);
  assert.throws(() => send("x.png", png("1"), null, { size: BRIEF_FILE_MAX + 1 }), /size must be/);
  assert.throws(() => send("x.png", Buffer.concat([PNG, Buffer.alloc(BRIEF_FILE_PART)])), /data must be/);
  assert.throws(() => send("x.png", png("12"), null, { size: 9 }), /does not follow/, "more bytes than announced");
  assert.ok(!existsSync(file("x.png")));
});

test("the type is the one of the bytes, and the one the name says", (t) => {
  const { send, file } = setup(t);
  assert.throws(() => send("x.png", Buffer.from("#!/bin/sh\n")), /not a PDF, a PNG or a JPEG/);
  assert.throws(() => send("x.pdf", png("1")), /not of the type its name says/);
  assert.ok(!existsSync(file("x.png")) && !existsSync(file("x.pdf")));
  assert.equal(send("x.pdf", Buffer.from("%PDF-1.7")).outcome, "written");
  assert.equal(send("x.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xe0])).outcome, "written");
});

test("bytes that do not have the announced fingerprint are not written", (t) => {
  const { send, file } = setup(t);
  assert.throws(() => send("x.png", png("1"), null, { sha256: sha(png("2")) }), /announced sha256/);
  assert.ok(!existsSync(file("x.png")));
});

test("a file the host did not write for the Studio, or that changed since, is neither replaced nor removed", (t) => {
  const { send, remove, file } = setup(t);
  writeFileSync(file("mine.png"), png("mine"));
  assert.equal(send("mine.png", png("1"), sha(png("mine"))).outcome, "moved");
  assert.equal(remove("mine.png", sha(png("mine"))).outcome, "moved");
  // Le même contenu que celui du Studio ne le rend pas au runtime.
  assert.equal(send("mine.png", png("mine"), sha(png("mine"))).outcome, "same");
  assert.equal(remove("mine.png", sha(png("mine"))).outcome, "moved");
  assert.ok(readFileSync(file("mine.png")).equals(png("mine")));
  send("x.png", png("1"));
  writeFileSync(file("x.png"), png("edited"));
  assert.equal(remove("x.png", sha(png("edited"))).outcome, "moved");
  assert.ok(existsSync(file("x.png")));
});

test("a write that fails leaves the file Runtime's own, with nothing recorded, and the next one succeeds", { skip: process.getuid?.() === 0 && "root writes anywhere" }, (t) => {
  const { store, send, file } = setup(t);
  const [v1, v2] = [png("1"), png("2")];
  send("prd/x.png", v1);
  chmodSync(dirname(file("prd/x.png")), 0o555);
  try {
    assert.throws(() => send("prd/x.png", v2, sha(v1)), /EACCES/);
  } finally {
    chmodSync(dirname(file("prd/x.png")), 0o755);
  }
  assert.equal(readVersions(store, "shop")["prd"], 1);
  assert.equal(send("prd/x.png", v2, sha(v1)).outcome, "written");
  assert.ok(readFileSync(file("prd/x.png")).equals(v2));
});

test("files leave room for the briefs in the bounds of the set", (t) => {
  const { send, file } = setup(t);
  // Un fichier creux : la taille compte, pas les octets.
  writeFileSync(file("big.bin"), "");
  truncateSync(file("big.bin"), 170 * 1024 * 1024);
  assert.throws(() => send("x.png", png("1")), /no room left/);
});
