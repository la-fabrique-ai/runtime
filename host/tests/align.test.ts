import { test, beforeEach, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../shared/src/system/context.ts";
import { branchRecord, recordBranch, setBuiltOn } from "../src/services/git/branch-records.ts";
import { alignBranches, type AlignInput } from "../src/services/git/align.ts";
import { repoOriginMirror, repoTeamMirror } from "../src/services/project/project.ts";

// Vrai git, vrais dépôts jetables : ce que l'hôte compare (des arbres, des parents, des miroirs)
// ne se prouve pas avec un faux. Une pile de deux branches, A sur main et B sur A ; la livraison
// en refait des commits aux mêmes arbres et d'autres identifiants (une autre date de committer).
const REPO = "r";
let root: string;
let work: string;
const saved = { mirrors: process.env.FORGE_MIRRORS, data: process.env.XDG_DATA_HOME };
const ctx = createContext();
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Dev", GIT_AUTHOR_EMAIL: "dev@example.test", GIT_AUTHOR_DATE: "@1700000000 +0000",
  GIT_COMMITTER_NAME: "Bot", GIT_COMMITTER_EMAIL: "bot@example.test", GIT_COMMITTER_DATE: "@1700000000 +0000" };
const g = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8" }).trim();
const bare = (dir: string, ...args: string[]): string => g("/", `--git-dir=${dir}`, ...args);
const team = () => repoTeamMirror(REPO);
const origin = () => repoOriginMirror(REPO);
const A = "agent/T-1.1", B = "agent/T-1.2";

before(() => {
  root = mkdtempSync(join(tmpdir(), "forge-align-"));
  process.env.FORGE_MIRRORS = join(root, "mirrors");
  process.env.XDG_DATA_HOME = join(root, "data");
  mkdirSync(process.env.FORGE_MIRRORS, { recursive: true });
});
after(() => {
  for (const [k, v] of [["FORGE_MIRRORS", saved.mirrors], ["XDG_DATA_HOME", saved.data]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  rmSync(root, { recursive: true, force: true });
});

// Un commit de plus sur la branche courante de `work` : son identifiant.
const commit = (file: string, text: string, msg: string): string => {
  writeFileSync(join(work, file), text);
  g(work, "add", "-A");
  g(work, "commit", "-q", "-m", msg);
  return g(work, "rev-parse", "HEAD");
};
// La même chaîne de commits, aux mêmes arbres, sur `parent`, avec une autre date : d'autres identifiants.
const resign = (ids: string[], parent: string): string[] => {
  const out: string[] = [];
  for (const id of ids) {
    const msg = g(work, "log", "-1", "--format=%B", id);
    parent = execFileSync("git", ["commit-tree", `${id}^{tree}`, "-p", parent, "-m", msg], {
      cwd: work, encoding: "utf8", env: { ...ENV, GIT_COMMITTER_DATE: `@${1800000000 + out.length} +0000` } }).trim();
    out.push(parent);
  }
  return out;
};
const pushTo = (dir: string, sha: string, branch: string) => g(work, "push", "-q", "-f", dir, `${sha}:refs/heads/${branch}`);

type World = { main: string; a: string[]; b: string[]; sa: string[]; sb: string[] };
let w: World;
beforeEach(() => {
  rmSync(join(root, "work"), { recursive: true, force: true });
  rmSync(join(root, "data"), { recursive: true, force: true });
  for (const d of [origin(), team()]) { rmSync(d, { recursive: true, force: true }); g("/", "init", "-q", "--bare", d); }
  work = join(root, "work");
  mkdirSync(work);
  g(work, "init", "-q", "-b", "main");
  g(work, "config", "commit.gpgsign", "false");
  const main = commit("m.txt", "m\n", "base");
  const a = [commit("a1.txt", "1\n", "feat: a1"), commit("a2.txt", "2\n", "feat: a2")];
  const b = [commit("b1.txt", "1\n", "feat: b1")];
  pushTo(origin(), main, "main");
  pushTo(team(), a[1]!, A);
  pushTo(team(), b[0]!, B);
  recordBranch({ branch: A, repository: REPO, ticket: "T-1", subtask: "T-1.1", base: "origin/main", executor: null });
  recordBranch({ branch: B, repository: REPO, ticket: "T-1", subtask: "T-1.2", base: A, executor: null });
  setBuiltOn(REPO, A, main);
  setBuiltOn(REPO, B, a[1]!);
  const sa = resign(a, main);
  const sb = resign(b, sa[1]!);
  pushTo(origin(), sa[1]!, A);
  pushTo(origin(), sb[0]!, B);
  w = { main, a, b, sa, sb };
});

const exact = (): AlignInput[] => [
  { branch: A, pairs: [[w.a[0]!, w.sa[0]!], [w.a[1]!, w.sa[1]!]] },
  { branch: B, pairs: [[w.b[0]!, w.sb[0]!]] },
];
const free = { held: new Set<string>(), defaultBranch: "main" };
const tips = () => [A, B].map((b) => bare(team(), "rev-parse", `refs/heads/${b}`));
const built = () => [A, B].map((b) => branchRecord(REPO, b)!.builtOn);

// Un refus ne bouge rien : ni réf de l'équipe, ni fiche.
async function refused(lists: AlignInput[], reason: string, opts: Parameters<typeof alignBranches>[3] = free) {
  const before = [tips(), built()];
  const r = await alignBranches(ctx, REPO, lists, opts);
  assert.equal(r.kind, "refused");
  assert.equal((r as { reason: string }).reason, reason, JSON.stringify(r));
  assert.deepEqual([tips(), built()], before);
}

test("une liste exacte aligne toute la pile sur les commits signés, et les fiches suivent", async () => {
  const r = await alignBranches(ctx, REPO, exact(), free);
  assert.equal(r.kind, "aligned");
  assert.deepEqual(tips(), [w.sa[1], w.sb[0]]);
  assert.deepEqual(built(), [w.main, w.sa[1]]);
  // Les arbres sont ceux de l'équipe, au commit près.
  assert.equal(bare(team(), "rev-parse", `${B}^{tree}`), bare(origin(), "rev-parse", `${B}^{tree}`));
  // Rejouée : plus rien à faire.
  assert.equal((await alignBranches(ctx, REPO, exact(), free)).kind, "current");
});

test("la liste dans le désordre des branches s'aligne aussi : l'hôte ordonne par la pile", async () => {
  assert.equal((await alignBranches(ctx, REPO, exact().reverse(), free)).kind, "aligned");
  assert.deepEqual(tips(), [w.sa[1], w.sb[0]]);
});

test("refus : un commit signé absent du miroir d'origine", async () => {
  const lone = execFileSync("git", ["commit-tree", `${w.a[0]}^{tree}`, "-p", w.main, "-m", "feat: a1"], { cwd: work, encoding: "utf8", env: { ...ENV, GIT_COMMITTER_DATE: "@1900000000 +0000" } }).trim();
  const l = exact();
  l[0]!.pairs[0]![1] = lone;
  await refused(l, "not-in-mirror");
});

test("refus : une paire aux arbres différents", async () => {
  const l = exact();
  // Le commit signé de B porte un autre contenu que celui de l'équipe, même d'un octet.
  g(work, "checkout", "-q", "-B", "other", w.sa[1]!);
  const other = commit("b1.txt", "1 \n", "feat: b1");
  pushTo(origin(), other, B);
  l[1]!.pairs[0]![1] = other;
  await refused(l, "tree-differs");
});

test("refus : un commit de l'équipe sans paire", async () => {
  const l = exact();
  // La liste de A oublie son premier commit : celui-là n'a pas de paire.
  l[0]!.pairs = [l[0]!.pairs[1]!];
  await refused(l, "unpaired");
});

test("refus : un commit signé en trop entre deux commits signés", async () => {
  // Un commit signé de plus, vide, que la liste ne nomme pas, entre les deux de A.
  const extra = execFileSync("git", ["commit-tree", `${w.sa[0]}^{tree}`, "-p", w.sa[0]!, "-m", "extra"], { cwd: work, encoding: "utf8", env: { ...ENV, GIT_COMMITTER_DATE: "@1900000000 +0000" } }).trim();
  const sa1 = execFileSync("git", ["commit-tree", `${w.a[1]}^{tree}`, "-p", extra, "-m", "feat: a2"], { cwd: work, encoding: "utf8", env: { ...ENV, GIT_COMMITTER_DATE: "@1900000001 +0000" } }).trim();
  pushTo(origin(), sa1, A);
  const l = exact();
  l[0]!.pairs[1]![1] = sa1;
  await refused([l[0]!], "extra-signed");
});

test("refus : l'ordre n'est pas celui de la branche", async () => {
  // Trois commits : on échange les deux premiers, la pointe reste.
  g(work, "checkout", "-q", "-B", "three", w.a[1]!);
  const a3 = commit("a3.txt", "3\n", "feat: a3");
  pushTo(team(), a3, A);
  const sa3 = resign([a3], w.sa[1]!)[0]!;
  pushTo(origin(), sa3, A);
  await refused([{ branch: A, pairs: [[w.a[1]!, w.sa[1]!], [w.a[0]!, w.sa[0]!], [a3, sa3]] }], "order");
});

test("refus : une branche qui a bougé depuis la livraison (liste périmée)", async () => {
  g(work, "checkout", "-q", "-B", "moved", w.a[1]!);
  pushTo(team(), commit("late.txt", "x\n", "fix: late"), A);
  await refused(exact(), "stale");
});

test("refus : un exécuteur tient la branche, ou sa clé de mission est illisible", async () => {
  await refused(exact(), "held", { held: new Set([B]), defaultBranch: "main" });
  await refused(exact(), "held", { held: "unreadable", defaultBranch: "main" });
});

test("tout ou rien : la branche d'en bas ne bouge pas quand celle du haut ne tient pas", async () => {
  const l = exact();
  l[1]!.pairs[0]![1] = w.sa[1]!; // un commit signé qui n'a pas l'arbre de b1
  await refused(l, "tree-differs");
});

test("refus : une branche posée sur une de la liste et absente de la liste", async () => {
  await refused([exact()[0]!], "unlisted-above");
});

test("une pile repose sur le commit signé d'en dessous, pas sur un autre commit de même arbre", async () => {
  // B signée sur un commit qui a l'arbre de A mais n'est pas le commit signé de A.
  const twin = execFileSync("git", ["commit-tree", `${w.a[1]}^{tree}`, "-p", w.main, "-m", "twin"], { cwd: work, encoding: "utf8", env: { ...ENV, GIT_COMMITTER_DATE: "@1950000000 +0000" } }).trim();
  const sb = resign(w.b, twin)[0]!;
  pushTo(origin(), sb, B);
  const l = exact();
  l[1]!.pairs[0]![1] = sb;
  await refused(l, "base");
});

test("une branche déjà alignée ne laisse la fiche suivre qu'une base de même arbre que celle qu'elle note", async () => {
  await alignBranches(ctx, REPO, exact(), free);
  // La fiche de A est restée sur l'ancienne base (réponse perdue) : elle rattrape, la base signée a le même arbre.
  setBuiltOn(REPO, A, w.main);
  assert.equal((await alignBranches(ctx, REPO, exact(), free)).kind, "current");
  // Une fiche sur une base d'un autre arbre n'est pas réécrite : le refus ne touche à rien.
  setBuiltOn(REPO, A, w.a[0]!);
  await refused(exact(), "base");
});
