import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../shared/src/system/context.ts";
import { recordBranch, setBuiltOn } from "../src/services/git/branch-records.ts";
import { proveBranchMerged, replayBranch } from "../src/services/git/replay.ts";
import { repoOriginMirror, repoTeamMirror } from "../src/services/project/project.ts";

// T-190 (le cas de T-184) : une pile livrée, la base avance sur un fichier commun sans conflit de texte, la forge
// rejoue la pile (la branche de l'équipe porte des copies, autres identifiants, autre base de départ), puis la
// pull request est fusionnée avec les commits d'origine. Le contenu de la branche est dans la base : la
// vérification « dans la base » (replace + check) doit le dire, quels que soient les identifiants. Vrai git.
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
const publish = (branch: string, sha: string) => g("push", "-q", "-f", repoTeamMirror(REPO), `${sha}:refs/heads/${branch}`);
const publishMain = () => g("push", "-q", "-f", repoOriginMirror(REPO), "HEAD:refs/heads/main");
const note = (branch: string, base: string, builtOn: string) => {
  recordBranch({ branch, repository: REPO, ticket: "T-1", subtask: branch.slice(6), base, executor: null });
  setBuiltOn(REPO, branch, builtOn);
};
const tipOf = (mirror: string, ref: string) => execFileSync("git", [`--git-dir=${mirror}`, "rev-parse", ref], { encoding: "utf8", env: ENV }).trim();
const lines = (n: number, patch: Record<number, string> = {}) => Array.from({ length: n }, (_, i) => patch[i + 1] ?? `l${i + 1}`).join("\n") + "\n";
let main0: string;

before(() => {
  root = mkdtempSync(join(tmpdir(), "forge-by-tree-"));
  process.env.FORGE_MIRRORS = join(root, "mirrors");
  process.env.XDG_DATA_HOME = join(root, "data");
  mkdirSync(process.env.FORGE_MIRRORS, { recursive: true });
  work = join(root, "work");
  mkdirSync(work);
  g("init", "-q", "-b", "main");
  g("config", "commit.gpgsign", "false");
  execFileSync("git", ["init", "-q", "--bare", repoOriginMirror(REPO)], { env: ENV });
  execFileSync("git", ["init", "-q", "--bare", repoTeamMirror(REPO)], { env: ENV });
  write("shared.txt", lines(30));
  main0 = commit("base");
  publishMain();
});
after(() => {
  for (const [k, v] of [["FORGE_MIRRORS", saved.mirrors], ["XDG_DATA_HOME", saved.data]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  rmSync(root, { recursive: true, force: true });
});

// La pile livrée : un commit `own` (une ligne de tête du fichier commun, plus un fichier à lui) ; la base avance
// sur la fin du même fichier ; le rejeu pose une copie sur la nouvelle base ; la branche de l'équipe est la copie.
function delivered(name: string, merge: (own: string, main1: string) => void): string {
  g("checkout", "-q", "-B", `${name}-work`, main0);
  write("shared.txt", lines(30, { 2: "mine" }));
  write(`${name}.txt`, "own\n");
  const own = commit(`feat: ${name}`);
  g("checkout", "-q", "-B", `${name}-main`, main0);
  write("shared.txt", lines(30, { 29: "theirs" }));
  const main1 = commit("feat: other ticket");
  g("checkout", "-q", "-B", `${name}-copy`, main1);
  g("cherry-pick", own);
  // le rejeu : la copie est la pointe de la branche de l'équipe, posée sur main1
  const copy = g("rev-parse", "HEAD");
  publish(`agent/${name}.1`, copy);
  note(`agent/${name}.1`, "origin/main", main1);
  g("checkout", "-q", "-B", "main", main1);
  merge(own, main1);
  publishMain();
  return copy;
}

// T-220 : la même réponse en lecture et en replacement réel, sans rejeu : la branche ne bouge pas.
async function mergedBoth(branch: string): Promise<void> {
  const before = tipOf(repoTeamMirror(REPO), `refs/heads/${branch}`);
  const found = await proveBranchMerged(ctx, REPO, branch, "origin/main");
  assert.equal(found.kind, "merged", `${branch}: ${JSON.stringify(found)}`);
  assert.equal((await replayBranch(ctx, REPO, branch, "origin/main", { dryRun: true })).kind, "no-object", branch);
  assert.equal((await replayBranch(ctx, REPO, branch, "origin/main")).kind, "no-object", branch);
  assert.equal(tipOf(repoTeamMirror(REPO), `refs/heads/${branch}`), before, branch);
}

test("T-184 : fusion de la pull request avec les commits d'origine après un rejeu : dite fusionnée", async () => {
  delivered("ff", (own) => { g("merge", "-q", "--no-ff", "-m", "Merge pull request", own); });
  await mergedBoth("agent/ff.1");
});

test("T-184 : fusion par rebase des commits d'origine après un rejeu : dite fusionnée", async () => {
  delivered("rb", (own) => { execFileSync("git", ["cherry-pick", own], { cwd: work, encoding: "utf8", env: { ...ENV, GIT_COMMITTER_NAME: "GitHub", GIT_COMMITTER_DATE: "2026-02-01T10:00:00+0000" } }); });
  await mergedBoth("agent/rb.1");
});

test("T-184 : fusion par écrasement après un rejeu : dite fusionnée", async () => {
  delivered("sq", (own) => { g("cherry-pick", "--no-commit", own); g("commit", "-q", "-m", "squash"); });
  await mergedBoth("agent/sq.1");
});

// Ce cas ne passait que par le contenu par fichier (`changesInBase`, retiré). L'épreuve unique répond « pas prouvé » (conflit) : la
// fusion de la branche dans la base entre en conflit avec la retouche de la ligne voisine. Jamais « non » ni « fusionnée » ; la
// question est posée au mainteneur (compte rendu de T-220.1) : un second critère limité, ou le geste de l'humain.
test("T-184 : fusion par rebase, puis la base retouche les lignes de la branche : « pas prouvé », conflit", async () => {
  delivered("lt", (own) => {
    execFileSync("git", ["cherry-pick", own], { cwd: work, encoding: "utf8", env: { ...ENV, GIT_COMMITTER_NAME: "GitHub", GIT_COMMITTER_DATE: "2026-02-01T10:00:00+0000" } });
    write("shared.txt", lines(30, { 2: "mine", 29: "theirs", 3: "later" }));
    commit("feat: later change on the same file");
  });
  const found = await proveBranchMerged(ctx, REPO, "agent/lt.1", "origin/main");
  assert.deepEqual([found.kind, found.kind === "unproven" && found.reason], ["unproven", "conflict"]);
  assert.notEqual((await replayBranch(ctx, REPO, "agent/lt.1", "origin/main", { dryRun: true })).kind, "no-object");
});

// Une pile de deux commits qui retouchent la même ligne (A puis B), fusionnée par écrasement : la base n'a que B.
// Le rejeu commit par commit pose A sur une base qui a B : conflit. Seul l'arbre dit que tout y est.
function twoCommits(name: string, squash: boolean): void {
  g("checkout", "-q", "-B", `${name}-work`, main0);
  write("shared.txt", lines(30, { 2: "A" }));
  const c1 = commit(`feat: ${name} one`);
  write("shared.txt", lines(30, { 2: "B" }));
  const c2 = commit(`feat: ${name} two`);
  g("checkout", "-q", "-B", `${name}-main`, main0);
  write("shared.txt", lines(30, { 29: "theirs" }));
  const main1 = commit("feat: other ticket");
  g("checkout", "-q", "-B", `${name}-copy`, main1);
  g("cherry-pick", c1, c2);
  const copy = g("rev-parse", "HEAD");
  publish(`agent/${name}.1`, copy);
  note(`agent/${name}.1`, "origin/main", main1);
  g("checkout", "-q", "-B", "main", main1);
  if (squash) { g("merge", "-q", "--squash", c2); g("commit", "-q", "-m", "squash"); } else g("merge", "-q", "--no-ff", "-m", "Merge pull request", c2);
  publishMain();
}

test("T-184 : deux commits sur la même ligne, fusion par écrasement après un rejeu : dite fusionnée", async () => {
  twoCommits("tc", true);
  await mergedBoth("agent/tc.1");
});

test("une branche qui diffère de la base d'un seul octet n'est jamais dite fusionnée", async () => {
  g("checkout", "-q", "-B", "ob-work", main0);
  write("shared.txt", lines(30, { 2: "A" }));
  const c1 = commit("feat: ob one");
  write("shared.txt", lines(30, { 2: "B" }));
  const c2 = commit("feat: ob two");
  publish("agent/ob.1", c2);
  note("agent/ob.1", "origin/main", main0);
  g("checkout", "-q", "-B", "main", main0);
  g("merge", "-q", "--squash", c2);
  write("shared.txt", lines(30, { 2: "B " })); // la base a un espace de plus que la branche
  g("add", "-A"); g("commit", "-q", "-m", "squash");
  publishMain();
  assert.ok(c1);
  // Un octet de plus dans la base : la fusion entre en conflit (« pas prouvé ») ou change l'arbre (« non ») ; jamais « fusionnée ».
  assert.notEqual((await proveBranchMerged(ctx, REPO, "agent/ob.1", "origin/main")).kind, "merged");
  assert.notEqual((await replayBranch(ctx, REPO, "agent/ob.1", "origin/main", { dryRun: true })).kind, "no-object");
});

test("une branche sans commit propre, ou dont les commits ne changent rien, n'est pas dite fusionnée", async () => {
  g("checkout", "-q", "-B", "main", main0);
  write("shared.txt", lines(30, { 29: "later" }));
  commit("feat: later");
  publishMain();
  // Sans commit propre : la pointe est celle de la base de départ (une sous-tâche qui vient d'être donnée).
  publish("agent/em.1", main0);
  note("agent/em.1", "origin/main", main0);
  const none = await proveBranchMerged(ctx, REPO, "agent/em.1", "origin/main");
  assert.deepEqual([none.kind, none.kind === "unproven" && none.reason], ["unproven", "no-own-commit"]);
  // Un commit propre vide : l'arbre de la branche est celui de sa base de départ.
  g("checkout", "-q", "-B", "em2-work", main0);
  g("commit", "-q", "--allow-empty", "-m", "chore: nothing");
  publish("agent/em2.1", g("rev-parse", "HEAD"));
  note("agent/em2.1", "origin/main", main0);
  const empty = await proveBranchMerged(ctx, REPO, "agent/em2.1", "origin/main");
  assert.deepEqual([empty.kind, empty.kind === "unproven" && empty.reason], ["unproven", "no-own-commit"]);
  assert.notEqual((await replayBranch(ctx, REPO, "agent/em2.1", "origin/main", { dryRun: true })).kind, "replaced");
});

test("l'épreuve par l'arbre ne vaut que pour une base du miroir origin/", async () => {
  g("checkout", "-q", "-B", "ag-work", main0);
  write("shared.txt", lines(30, { 2: "A" }));
  write("ag.txt", "x\n");
  const c1 = commit("feat: ag one");
  write("shared.txt", lines(30, { 2: "B" }));
  const c2 = commit("feat: ag two");
  publish("agent/ag.2", c2);
  note("agent/ag.2", "agent/ag.1", main0);
  g("checkout", "-q", "-B", "agent-ag1", main0);
  g("merge", "-q", "--squash", c2);
  g("commit", "-q", "-m", "squash");
  publish("agent/ag.1", g("rev-parse", "HEAD"));
  assert.ok(c1);
  assert.notEqual((await replayBranch(ctx, REPO, "agent/ag.2", "agent/ag.1", { dryRun: true })).kind, "no-object");
  assert.equal((await proveBranchMerged(ctx, REPO, "agent/ag.2", "agent/ag.1")).kind, "no");
});
