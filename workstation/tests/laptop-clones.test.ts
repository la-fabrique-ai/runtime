// Le clone de travail de chaque dépôt, dans la config de la machine de
// l'humain (première installation, plan 1, tâche 5) : les commandes ne
// dépendent plus du dossier courant. De vrais clones, dans un dossier temporaire.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../shared/src/system/context.ts";
import { workingClone } from "../src/services/git/clones.ts";
import { loadHosts, saveHost, type LaptopHost } from "../src/services/host/state.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let dir: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  // Le chemin réel : git rend le sien, et le dossier temporaire de macOS est un lien.
  dir = realpathSync(mkdtempSync(join(tmpdir(), "forge-clones-")));
  process.env.FORGE_HOME = join(dir, "home");
  mkdirSync(process.env.FORGE_HOME);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(dir, { recursive: true, force: true });
});

const host = (clones?: Record<string, string>): LaptopHost => ({
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [], ...(clones ? { clones } : {}),
});
// Un clone : un dépôt git dont l'origine est le dépôt GitHub donné.
function clone(name: string, ownerRepo: string): string {
  const at = join(dir, name);
  mkdirSync(at);
  execFileSync("git", ["init", "-q"], { cwd: at });
  execFileSync("git", ["remote", "add", "origin", `git@github.com:${ownerRepo}.git`], { cwd: at });
  mkdirSync(join(at, "src"));
  return at;
}
const WEB = { name: "web", repo: "acme/web" };

test("a configured clone is used from another directory, and the command says which", async () => {
  const web = clone("web", "acme/web");
  saveHost(host({ web }));
  const r = await workingClone(createContext(), loadHosts()[0]!, WEB, dir);
  assert.deepEqual(r, { root: web, note: `working in ${web}` });
  // Run from inside it, nothing to say.
  assert.deepEqual(await workingClone(createContext(), loadHosts()[0]!, WEB, join(web, "src")), { root: web, note: null });
});

test("a configured path that became a clone of another repository is an error naming the path and the command", async () => {
  const other = clone("other", "acme/api");
  saveHost(host({ web: other }));
  await assert.rejects(workingClone(createContext(), loadHosts()[0]!, WEB, dir),
    { message: `${other} is no longer a clone of acme/web: run this from a clone of it, or set its path with forge project --host forge-local` });
});

test("no path set, run inside a clone of the repository: that clone is recorded and said", async () => {
  const web = clone("web", "acme/web");
  saveHost(host());
  const r = await workingClone(createContext(), loadHosts()[0]!, WEB, join(web, "src"));
  assert.deepEqual(r, { root: web, note: `recorded ${web} as the clone of web` });
  assert.deepEqual(loadHosts()[0]!.clones, { web });
});

test("no path set, run elsewhere: an error naming the repository and the command that sets it", async () => {
  clone("other", "acme/api");
  saveHost(host());
  await assert.rejects(workingClone(createContext(), loadHosts()[0]!, WEB, join(dir, "other")),
    { message: "web (acme/web) has no clone set on this machine: run this from a clone of it, or set its path with forge project --host forge-local" });
  assert.equal(loadHosts()[0]!.clones, undefined);
});

// Relecture finale : un chemin enregistré qui n'est plus un clone du dépôt est remplacé quand la commande est lancée depuis un clone de ce dépôt, et la commande le dit.
test("a recorded path that is no longer a clone of the repository is replaced when run from a clone of it, and said", async () => {
  const gone = join(dir, "gone");
  const web = clone("web", "acme/web");
  saveHost(host({ web: gone }));
  const r = await workingClone(createContext(), loadHosts()[0]!, WEB, join(web, "src"));
  assert.deepEqual(r, { root: web, note: `${gone} is no longer a clone of acme/web: recorded ${web} in its place` });
  assert.deepEqual(loadHosts()[0]!.clones, { web });
});

// Relecture de la PR 226, point 4 : lancé depuis un worktree lié, c'est l'arbre de travail principal qui est enregistré.
test("run from a linked worktree, the main working tree is recorded as the clone", async () => {
  const web = clone("web", "acme/web");
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first"], { cwd: web });
  const wt = join(dir, "web-wt");
  execFileSync("git", ["worktree", "add", "-q", wt], { cwd: web });
  saveHost(host());
  const r = await workingClone(createContext(), loadHosts()[0]!, WEB, wt);
  assert.deepEqual(r, { root: web, note: `recorded ${web} as the clone of web (the main working tree of ${wt})` });
  assert.deepEqual(loadHosts()[0]!.clones, { web });
});
