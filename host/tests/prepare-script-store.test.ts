// Le dossier du script de préparation d'un projet (T-169) : ce que l'hôte garde, avec quels droits, et ce qu'il refuse.
// Frontière (raison 1) : un dossier hors bornes, un lien, un chemin qui sort, un fichier caché sont refusés en entier, et
// l'ancien dossier reste. Contrat (raison 2) : l'empreinte est celle du poste (formule partagée) ; un poste ancien qui
// réécrit les réglages ne l'efface pas, et config.json ne gagne aucun champ.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeArchive } from "../../shared/src/workstation-api/briefs-archive.ts";
import { PREPARE_BOUNDS, prepareFingerprint } from "../../shared/src/workstation-api/prepare-script.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { cmdTeam } from "../src/commands/team/index.ts";
import { installPrepareArchive, readPrepareScript, removePrepareScript } from "../src/services/project/prepare-script.ts";

let root: string;
let dir: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "forge-prepare-")));
  mkdirSync(join(root, "agent-forge"), { recursive: true });
  dir = join(root, "agent-forge", "prepare");
  process.env.XDG_CONFIG_HOME = root;
  delete process.env.XDG_DATA_HOME;
  process.env.FORGE_HOME = root;
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  for (const k of ["XDG_CONFIG_HOME", "FORGE_HOME"]) delete process.env[k];
});

// Un dossier de l'humain, puis son archive écrite comme le poste l'écrira.
function archiveOf(files: Record<string, string | Buffer>): string {
  const src = join(root, `src-${Math.random()}`);
  for (const [p, data] of Object.entries(files)) {
    mkdirSync(join(src, p, ".."), { recursive: true });
    writeFileSync(join(src, p), data);
  }
  const out = join(root, `${Math.random()}.tar`);
  writeArchive(out, src, Object.keys(files));
  return out;
}
const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const leftovers = () => readdirSync(join(root, "agent-forge")).filter((n) => n.startsWith(".prepare-"));

test("a folder is kept 0700 with files 0600, its fingerprint is the shared formula of paths and contents, and no config field names it", () => {
  const files = { "prepare.sh": "#!/bin/sh\necho hi\n", "tools/setup.sh": "x", "data.txt": "y" };
  const { script, previous } = installPrepareArchive(archiveOf(files));
  assert.equal(previous, null);
  assert.equal(script.fingerprint, prepareFingerprint(Object.entries(files).map(([path, text]) => ({ path, hash: sha(text) }))));
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(join(dir, "tools")).mode & 0o777, 0o700);
  for (const f of Object.keys(files)) assert.equal(statSync(join(dir, f)).mode & 0o777, 0o600, f);
  assert.equal(readPrepareScript()!.fingerprint, script.fingerprint);
  // Sans rien à côté de config.json (qui n'existe pas ici) : le dossier est le seul réglage.
  assert.equal(existsSync(join(root, "agent-forge", "config.json")), false);
  assert.deepEqual(leftovers(), []);
});

test("sending a folder again replaces it as a whole and says the fingerprint it had; removing it says so too", () => {
  const first = installPrepareArchive(archiveOf({ "prepare.sh": "a", "old.txt": "o" })).script;
  const second = installPrepareArchive(archiveOf({ "prepare.sh": "b" }));
  assert.equal(second.previous, first.fingerprint);
  assert.deepEqual(readdirSync(dir), ["prepare.sh"]);
  assert.equal(removePrepareScript(), second.script.fingerprint);
  assert.equal(existsSync(dir), false);
  assert.equal(removePrepareScript(), null);
  assert.equal(readPrepareScript(), null);
});

test("a folder over the bounds, with a link, a path that leaves, a hidden file or no prepare.sh is refused whole: the old folder stays", () => {
  const old = installPrepareArchive(archiveOf({ "prepare.sh": "keep" })).script;
  const many = Object.fromEntries(Array.from({ length: PREPARE_BOUNDS.files + 1 }, (_, i) => [i === 0 ? "prepare.sh" : `f${i}.txt`, ""]));
  const big = join(root, "big");
  mkdirSync(big);
  writeFileSync(join(big, "prepare.sh"), Buffer.alloc(PREPARE_BOUNDS.fileBytes + 1));
  const bigTar = join(root, "big.tar");
  writeArchive(bigTar, big, ["prepare.sh"]);
  const sub = join(root, "evil");
  mkdirSync(sub);
  writeFileSync(join(root, "escape"), "out");
  symlinkSync("/etc/passwd", join(sub, "link"));
  const longPath = `${"d".repeat(200)}/${"f".repeat(201)}`;
  const longDir = join(root, "long");
  mkdirSync(join(longDir, "d".repeat(200)), { recursive: true });
  writeFileSync(join(longDir, longPath), "x");
  const tar = (args: string[], cwd: string) => {
    const out = join(root, `${Math.random()}.tar`);
    const r = spawnSync("tar", ["-cf", out, ...args], { cwd, encoding: "utf8", env: { ...process.env, COPYFILE_DISABLE: "1" } });
    assert.equal(r.status, 0, r.stderr);
    return out;
  };
  const cases: [string, RegExp][] = [
    [archiveOf(many), /more than 200 files/],
    [bigTar, /prepare\.sh is larger than 1 MiB/],
    [tar(["-P", "../escape"], sub), /escape is not a path of the preparation script/],
    [tar(["link"], sub), /link is not a regular file or a folder/],
    [archiveOf({ "prepare.sh": "x", ".hidden": "y" }), /\.hidden is not a path of the preparation script/],
    [tar([longPath], longDir), /is not a path of the preparation script/],
    [archiveOf({ "setup.sh": "no entry" }), /no prepare\.sh/],
  ];
  for (const [file, why] of cases) {
    assert.throws(() => installPrepareArchive(file), why);
    assert.equal(readPrepareScript()!.fingerprint, old.fingerprint);
    assert.deepEqual(leftovers(), []);
  }
  // Une archive coupée au milieu d'une connexion.
  const whole = readFileSync(archiveOf({ "prepare.sh": "x".repeat(2000) }));
  const cut = join(root, "cut.tar");
  writeFileSync(cut, whole.subarray(0, 700));
  assert.throws(() => installPrepareArchive(cut), /the archive is incomplete/);
  assert.equal(readPrepareScript()!.fingerprint, old.fingerprint);
});

// Raison 2 : un poste d'avant ne connaît pas le dossier ; son écriture des réglages ne l'efface pas.
test("an older workstation writing the settings keeps the script folder and adds no field to config.json", async () => {
  const { script } = installPrepareArchive(archiveOf({ "prepare.sh": "x" }));
  const project = { project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 } } };
  const ctx = fakeContext();
  const stdin = async () => JSON.stringify({ repositories: { web: { repo: "o/web", deployKey: false, base: null } }, executors: { count: 2, memory: null }, control: { memory: null } });
  writeFileSync(join(root, "agent-forge", "config.json"), JSON.stringify(project));
  assert.equal(await cmdTeam(ctx, ["project-write"], { stdin }), 0);
  assert.equal(readPrepareScript()!.fingerprint, script.fingerprint);
  const written = JSON.parse(readFileSync(join(root, "agent-forge", "config.json"), "utf8")) as Record<string, unknown>;
  assert.ok(!JSON.stringify(written).includes("prepare"), JSON.stringify(written));
});
