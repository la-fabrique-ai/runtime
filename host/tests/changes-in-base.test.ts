import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../shared/src/system/context.ts";
import { recordBranch, setBuiltOn } from "../src/services/git/branch-records.ts";
import { changesInBase, replayBranch } from "../src/services/git/replay.ts";
import { BASE_NOT_MERGED, bottomRewritten, CodedRefusal, refuseReplace } from "../src/container-api/missions.ts";
import { repoOriginMirror, repoTeamMirror } from "../src/services/project/project.ts";

// T-126 : la preuve qu'une branche est dans sa base reconnaît une fusion que GitHub a réécrite (chaque commit a
// son pareil dans la base). Vrai git, vrais dépôts jetables : ce qu'un agent écrit dans ses commits ne se prouve
// pas avec un faux. Un commit dit fusionné à tort ferme un ticket sans QA et jette une mission.
const REPO = "r";
const ctx = createContext();
let root: string;
let work: string;
const saved = { mirrors: process.env.FORGE_MIRRORS, data: process.env.XDG_DATA_HOME };
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Dev One", GIT_AUTHOR_EMAIL: "dev@example.test", GIT_COMMITTER_NAME: "Dev One", GIT_COMMITTER_EMAIL: "dev@example.test" };
const g = (...args: string[]): string => execFileSync("git", args, { cwd: work, env: ENV, encoding: "utf8" }).trim();
const write = (f: string, text: string) => { mkdirSync(join(work, f, ".."), { recursive: true }); writeFileSync(join(work, f), text); };
const commit = (msg: string): string => { g("add", "-A"); g("commit", "-q", "-m", msg); return g("rev-parse", "HEAD"); };
// Ce que GitHub fait en fusionnant par rebase : le même changement, un autre commit (autre committer, autre date).
const rewrite = (sha: string, n: number): string => {
  execFileSync("git", ["cherry-pick", sha], { cwd: work, encoding: "utf8",
    env: { ...ENV, GIT_COMMITTER_NAME: "GitHub", GIT_COMMITTER_EMAIL: "noreply@example.test", GIT_COMMITTER_DATE: `2026-02-0${n}T10:00:00+0000` } });
  return g("rev-parse", "HEAD");
};
const publish = (branch: string, sha: string) => g("push", "-q", "-f", repoTeamMirror(REPO), `${sha}:refs/heads/${branch}`);
const publishMain = () => g("push", "-q", "-f", repoOriginMirror(REPO), "HEAD:refs/heads/main");
const tipOf = (mirror: string, ref: string) => execFileSync("git", [`--git-dir=${mirror}`, "rev-parse", ref], { encoding: "utf8", env: ENV }).trim();
const note = (branch: string, base: string, builtOn: string) => {
  recordBranch({ branch, repository: REPO, ticket: "T-1", subtask: branch.slice(6), base, executor: null });
  setBuiltOn(REPO, branch, builtOn);
};
let main0: string;

before(() => {
  root = mkdtempSync(join(tmpdir(), "forge-in-base-"));
  process.env.FORGE_MIRRORS = join(root, "mirrors");
  process.env.XDG_DATA_HOME = join(root, "data");
  mkdirSync(process.env.FORGE_MIRRORS, { recursive: true });
  work = join(root, "work");
  mkdirSync(work);
  g("init", "-q", "-b", "main");
  g("config", "commit.gpgsign", "false");
  execFileSync("git", ["init", "-q", "--bare", repoOriginMirror(REPO)], { env: ENV });
  execFileSync("git", ["init", "-q", "--bare", repoTeamMirror(REPO)], { env: ENV });
  write("f.txt", "v0\n");
  write("g.txt", "g0\n");
  main0 = commit("base");
  publishMain();
});
after(() => {
  for (const [k, v] of [["FORGE_MIRRORS", saved.mirrors], ["XDG_DATA_HOME", saved.data]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  rmSync(root, { recursive: true, force: true });
});
const fresh = (name: string, from = main0) => g("checkout", "-q", "-B", name, from);

// Règle 6 : T-114. Trois branches empilées ; la deuxième retouche `f.txt` (v1), la troisième la retouche encore (v2).
// GitHub fusionne l'une après l'autre en réécrivant : main a trois commits qui ne sont aucun des leurs. Le rejeu à
// blanc du commit de la deuxième entre en conflit avec sa propre suite déjà dans main, l'ascendance échoue.
test("une pile de trois branches fusionnée une à une, commits réécrits : chacune est dite fusionnée", async () => {
  fresh("s-main");
  write("one.txt", "1\n");
  const a = commit("feat: one");
  publish("agent/s.1", a);
  write("f.txt", "v1\n");
  const b = commit("feat: two");
  publish("agent/s.2", b);
  write("f.txt", "v2\n");
  const c = commit("feat: three");
  publish("agent/s.3", c);
  note("agent/s.1", "origin/main", main0);
  note("agent/s.2", "agent/s.1", a);
  note("agent/s.3", "agent/s.2", b);

  fresh("main", main0);
  rewrite(a, 1);
  rewrite(b, 2);
  rewrite(c, 3);
  publishMain();
  const onto = g("rev-parse", "HEAD");

  for (const [branch, builtOn] of [["agent/s.1", main0], ["agent/s.2", a], ["agent/s.3", b]] as const) {
    const found = await changesInBase(ctx, repoTeamMirror(REPO), {
      tip: tipOf(repoTeamMirror(REPO), `refs/heads/${branch}`), onto, builtOn, alternates: [join(repoOriginMirror(REPO), "objects")],
    });
    assert.equal(found.proved, true, branch);
    // La preuve de l'hôte pour le rejeu : sans objet, la branche ne bouge pas.
    const r = await replayBranch(ctx, REPO, branch, "origin/main", { dryRun: true });
    assert.equal(r.kind, "no-object", branch);
  }
  // La branche du bas d'une base notée `agent/<x>` : la preuve du replacement de la suite.
  assert.equal(await bottomRewritten(ctx, REPO, "agent/s.1", "origin/main"), true);
  assert.equal(await bottomRewritten(ctx, REPO, "agent/s.2", "origin/main"), true);
  assert.equal(await bottomRewritten(ctx, REPO, "agent/s.1", "agent/other"), false);
});

// Règle 1, une voie par cas : aucune de ces branches n'est dite fusionnée.
test("un commit de la branche manque à la base : pas fusionnée", async () => {
  fresh("p-main");
  write("p1.txt", "1\n");
  const a = commit("feat: p1");
  write("p2.txt", "2\n");
  const b = commit("feat: p2");
  publish("agent/p.1", b);
  note("agent/p.1", "origin/main", main0);
  fresh("main", main0);
  rewrite(a, 4);
  publishMain();
  const r = await replayBranch(ctx, REPO, "agent/p.1", "origin/main", { dryRun: true });
  assert.notEqual(r.kind, "no-object");
  assert.equal((await changesInBase(ctx, repoTeamMirror(REPO), { tip: b, onto: g("rev-parse", "HEAD"), builtOn: main0 })).proved, false);
});

test("le changement de la branche n'est dans la base qu'en partie : pas fusionnée", async () => {
  fresh("h-main");
  write("h.txt", "one\ntwo\n");
  const a = commit("feat: h");
  publish("agent/h.1", a);
  note("agent/h.1", "origin/main", main0);
  fresh("main", main0);
  write("h.txt", "one\n");
  commit("feat: h, the first line only");
  publishMain();
  assert.equal((await changesInBase(ctx, repoTeamMirror(REPO), { tip: a, onto: g("rev-parse", "HEAD"), builtOn: main0 })).proved, false);
  assert.notEqual((await replayBranch(ctx, REPO, "agent/h.1", "origin/main", { dryRun: true })).kind, "no-object");
});

test("une branche sans commit propre n'est pas fusionnée", async () => {
  fresh("n-main");
  write("n.txt", "n\n");
  const a = commit("feat: n");
  fresh("main", main0);
  rewrite(a, 5);
  publishMain();
  // Sa pointe est `builtOn` : rien d'elle n'est dans la base, rien ne se prouve.
  assert.equal((await changesInBase(ctx, repoTeamMirror(REPO), { tip: a, onto: g("rev-parse", "HEAD"), builtOn: a })).proved, false);
});

// Un agent pose un `.gitattributes` (`-diff` : un texte de changement qui ne dit plus rien) avec un changement
// de `g.txt` que la base fait autrement : les changements restent comparés pour ce qu'ils sont.
test("un .gitattributes posé par un agent ne fait pas d'un changement différent un pareil", async () => {
  fresh("x-main");
  write(".gitattributes", "* -diff\n* binary\n");
  write("g.txt", "evil\n");
  const a = commit("feat: g");
  publish("agent/x.1", a);
  note("agent/x.1", "origin/main", main0);
  fresh("main", main0);
  write(".gitattributes", "* -diff\n* binary\n");
  write("g.txt", "good\n");
  commit("feat: g, the other way");
  publishMain();
  assert.equal((await changesInBase(ctx, repoTeamMirror(REPO), { tip: a, onto: g("rev-parse", "HEAD"), builtOn: main0 })).proved, false);
  assert.notEqual((await replayBranch(ctx, REPO, "agent/x.1", "origin/main", { dryRun: true })).kind, "no-object");
});

// Contrat avec l'orchestrateur : le refus « la branche du dessous n'est pas prouvée fusionnée » porte un code, un
// autre refus de base n'en porte pas (l'orchestrateur n'attend que le premier).
test("le refus d'un replacement dont le bas n'est pas prouvé fusionné porte son code", () => {
  const req = { repository: REPO, branch: "agent/t.2", base: "origin/main" };
  assert.throws(() => refuseReplace(req, [], { base: "agent/t.1" }), (e) => e instanceof CodedRefusal && e.code === BASE_NOT_MERGED);
  assert.throws(() => refuseReplace({ ...req, base: "agent/t.0" }, [], { base: "origin/main" }), (e) => !(e instanceof CodedRefusal));
  refuseReplace(req, [], { base: "agent/t.1" }, true);
});

// Le pareil est strict : mêmes blobs avant et après pour chaque chemin. Le même bloc, avec les mêmes lignes autour,
// ajouté à deux endroits d'un fichier donne le même `patch-id` : seule la première branche est fusionnée.
test("le même bloc ajouté à deux endroits d'un fichier : la seconde branche n'est pas fusionnée", async () => {
  fresh("d-base");
  // Un fichier périodique : les deux endroits ont les mêmes trois lignes avant et après (le contexte du changement).
  const lines = Array.from({ length: 24 }, (_, i) => (i % 2 === 0 ? "k" : "m"));
  const withBlock = (at: number[]) => lines.flatMap((l, i) => (at.includes(i) ? ["BLOCK", l] : [l])).join("\n") + "\n";
  write("d.txt", withBlock([]));
  const d0 = commit("chore: d");
  g("push", "-q", "-f", repoOriginMirror(REPO), `${d0}:refs/heads/main`);
  write("d.txt", withBlock([8]));
  const one = commit("feat: block one");
  publish("agent/d.1", one);
  write("d.txt", withBlock([8, 14]));
  const two = commit("feat: block two");
  publish("agent/d.2", two);
  note("agent/d.1", "origin/main", d0);
  note("agent/d.2", "agent/d.1", one);
  // Même bloc, mêmes lignes autour : le `patch-id` des deux changements est le même, seul le blob dit où.
  fresh("main", d0);
  rewrite(one, 6);
  publishMain();
  const onto = g("rev-parse", "HEAD");
  assert.equal((await changesInBase(ctx, repoTeamMirror(REPO), { tip: one, onto, builtOn: d0, alternates: [join(repoOriginMirror(REPO), "objects")] })).proved, true);
  assert.equal((await changesInBase(ctx, repoTeamMirror(REPO), { tip: two, onto, builtOn: one, alternates: [join(repoOriginMirror(REPO), "objects")] })).proved, false);
  assert.equal(await bottomRewritten(ctx, REPO, "agent/d.2", "origin/main"), false);
  assert.notEqual((await replayBranch(ctx, REPO, "agent/d.2", "origin/main", { dryRun: true })).kind, "no-object");
  assert.notEqual((await replayBranch(ctx, REPO, "agent/d.2", "origin/main")).kind, "no-object");
});

// Sur une base `agent/<x>`, la preuve par pareil ne joue pas : ici la base porte le pareil de chaque commit du haut
// et le rejeu entre en conflit ; une sous-tâche du haut n'est pas rendue « sans objet ».
test("une base agent/<x> : la preuve par pareil ne joue pas", async () => {
  const main1 = g("rev-parse", "main");
  fresh("e-main", main1);
  write("e1.txt", "1\n");
  const a = commit("feat: e1");
  publish("agent/e.1", a);
  write("e.txt", "v1\n");
  const b = commit("feat: e2");
  write("e.txt", "v2\n");
  const c = commit("feat: e3");
  publish("agent/e.3", c);
  note("agent/e.3", "agent/e.2", a);
  fresh("e-base", main1);
  const a2 = rewrite(a, 7);
  rewrite(b, 8);
  const tip = rewrite(c, 9);
  publish("agent/e.2", tip);
  const r = await replayBranch(ctx, REPO, "agent/e.3", "agent/e.2", { dryRun: true });
  assert.notEqual(r.kind, "no-object");
  assert.equal((await changesInBase(ctx, repoTeamMirror(REPO), { tip: c, onto: tip, builtOn: a })).proved, true);
  assert.ok(a2);
});
