import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../shared/src/system/context.ts";
import { recordBranch, setBuiltOn } from "../src/services/git/branch-records.ts";
import { proveBranchMerged, proveInBase, replayBranch } from "../src/services/git/replay.ts";
import { BASE_NOT_MERGED, CodedRefusal, refuseReplace } from "../src/container-api/missions.ts";
import { repoOriginMirror, repoTeamMirror } from "../src/services/project/project.ts";

// T-126 puis T-220 : l'épreuve unique « fusionnée ? » (replay.ts, `proveInBase`) reconnaît une fusion que GitHub a réécrite.
// Ce fichier reprend les cas de l'ancienne preuve par le contenu par fichier (`changesInBase`) contre l'épreuve unique. Vrai git, vrais dépôts jetables : ce qu'un agent écrit dans ses commits ne se prouve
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

const proof = (branch: string, base = "origin/main") => proveBranchMerged(ctx, REPO, branch, base);

// (a) T-114 : une pile fusionnée une pull request à la fois, puis réécrite. Trois branches empilées ; la deuxième retouche
// `f.txt` (v1), la troisième la retouche encore (v2). GitHub fusionne l'une après l'autre en réécrivant : main a trois
// commits qui ne sont aucun des leurs.
test("(a) une pile de trois branches fusionnée une à une, commits réécrits : le bas et le haut sont fusionnés, le milieu est « pas prouvé » (conflit)", async () => {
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

  // Ce que l'épreuve unique répond (T-220, la question au mainteneur) : le bas et le haut sont fusionnés par l'arbre ; celui du
  // milieu, dont la suite retouche le même fichier et est déjà dans la base, entre en conflit avec elle : « pas prouvé », jamais « non ».
  for (const [branch, kind] of [["agent/s.1", "merged"], ["agent/s.2", "unproven"], ["agent/s.3", "merged"]] as const) {
    const found = await proof(branch);
    assert.equal(found.kind, kind, `${branch}: ${JSON.stringify(found)}`);
    if (found.kind === "unproven") assert.equal(found.reason, "conflict");
    // La même réponse pour le replacement réel : ce qui est fusionné est sans objet, sans rien rejouer, la branche ne bouge pas.
    if (kind === "merged") {
      const before = tipOf(repoTeamMirror(REPO), `refs/heads/${branch}`);
      assert.equal((await replayBranch(ctx, REPO, branch, "origin/main", { dryRun: true })).kind, "no-object", branch);
      assert.equal((await replayBranch(ctx, REPO, branch, "origin/main")).kind, "no-object", branch);
      assert.equal(tipOf(repoTeamMirror(REPO), `refs/heads/${branch}`), before, branch);
    }
  }
  // La branche du bas d'une base notée `agent/<x>` : la preuve du replacement de la suite ; une base qui n'est pas `origin/` ne prouve rien par l'arbre.
  assert.equal((await proof("agent/s.1")).kind, "merged");
  assert.equal((await proof("agent/s.1", "agent/other")).kind, "unproven");
});

// Règle 1, une voie par cas : aucune de ces branches n'est dite fusionnée. « Non » : la base ne contient pas ce changement.
test("un commit de la branche manque à la base : « non »", async () => {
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
  assert.equal((await proof("agent/p.1")).kind, "no");
  assert.notEqual((await replayBranch(ctx, REPO, "agent/p.1", "origin/main", { dryRun: true })).kind, "no-object");
});

test("le changement de la branche n'est dans la base qu'en partie : « non »", async () => {
  fresh("h-main");
  write("h.txt", "one\ntwo\n");
  const a = commit("feat: h");
  publish("agent/h.1", a);
  note("agent/h.1", "origin/main", main0);
  fresh("main", main0);
  write("h.txt", "one\n");
  commit("feat: h, the first line only");
  publishMain();
  // La fusion changerait l'arbre de la base (ou entre en conflit) : jamais fusionnée.
  assert.notEqual((await proof("agent/h.1")).kind, "merged");
  assert.notEqual((await replayBranch(ctx, REPO, "agent/h.1", "origin/main", { dryRun: true })).kind, "no-object");
});

// Une branche sans rien à elle n'est pas « fusionnée » (point 4) : une sous-tâche qui vient d'être donnée, une branche
// vidée par un agent (ses commits ne changent rien, ou sa pointe est celle de sa base de départ) : « pas prouvé »,
// et le replacement garde « sans objet » pour la première, comme avant.
test("une branche sans commit propre n'est pas fusionnée, même si la base a des copies de ses commits", async () => {
  fresh("n-main");
  write("n.txt", "n\n");
  const a = commit("feat: n");
  publish("agent/n.1", a);
  note("agent/n.1", "origin/main", a);
  fresh("main", main0);
  rewrite(a, 5);
  publishMain();
  const found = await proof("agent/n.1");
  assert.deepEqual([found.kind, found.kind === "unproven" && found.reason], ["unproven", "no-own-commit"]);
});

test("une branche vidée par un agent n'est jamais dite fusionnée : sa pointe dans la base, ou un commit qui ne change rien", async () => {
  fresh("v-main");
  write("v.txt", "v\n");
  const a = commit("feat: v");
  fresh("main", a);
  publishMain();
  // Sa pointe est dans la base (par ascendance), mais rien d'elle n'y est entré : builtOn est la pointe.
  publish("agent/v.1", a);
  note("agent/v.1", "origin/main", a);
  const inBase = await proof("agent/v.1");
  assert.deepEqual([inBase.kind, inBase.kind === "unproven" && inBase.reason], ["unproven", "no-own-commit"]);
  // Le replacement réel ne la rejoue pas (elle est déjà sur sa base) et ne la dit pas fusionnée : jamais sans objet par l'épreuve.
  assert.equal((await replayBranch(ctx, REPO, "agent/v.1", "origin/main", { dryRun: true })).kind, "current");
  // Un agent vide la branche : un seul commit vide, l'arbre est celui de sa base de départ.
  g("checkout", "-q", "-B", "v2-work", main0);
  g("commit", "-q", "--allow-empty", "-m", "chore: nothing");
  publish("agent/v.2", g("rev-parse", "HEAD"));
  note("agent/v.2", "origin/main", main0);
  const empty = await proof("agent/v.2");
  assert.deepEqual([empty.kind, empty.kind === "unproven" && empty.reason], ["unproven", "no-own-commit"]);
  // Un agent défait son travail : l'arbre de la pointe est celui de la base de départ.
  g("checkout", "-q", "-B", "v3-work", main0);
  write("w.txt", "w\n");
  commit("feat: w");
  g("rm", "-q", "w.txt");
  commit("revert: w");
  publish("agent/v.3", g("rev-parse", "HEAD"));
  note("agent/v.3", "origin/main", main0);
  const undone = await proof("agent/v.3");
  assert.deepEqual([undone.kind, undone.kind === "unproven" && undone.reason], ["unproven", "no-own-commit"]);
});

// Un agent pose un `.gitattributes` (`-diff`, `merge=union`) avec un changement de `g.txt` que la base fait autrement :
// les attributs sont neutralisés, la réponse ne change pas.
test("un .gitattributes posé par un agent ne change pas la réponse", async () => {
  fresh("x-main");
  write(".gitattributes", "* -diff\n* binary\n* merge=union\n");
  write("g.txt", "evil\n");
  const a = commit("feat: g");
  publish("agent/x.1", a);
  note("agent/x.1", "origin/main", main0);
  fresh("main", main0);
  write(".gitattributes", "* -diff\n* binary\n* merge=union\n");
  write("g.txt", "good\n");
  commit("feat: g, the other way");
  publishMain();
  assert.notEqual((await proof("agent/x.1")).kind, "merged");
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

// (c) Le même bloc, avec les mêmes lignes autour, ajouté à deux endroits d'un fichier donnait le même `patch-id` :
// l'arbre dit où. Seule la première branche est fusionnée.
test("(c) le même bloc ajouté à deux endroits d'un fichier : la seconde branche n'est pas fusionnée", async () => {
  fresh("d-base");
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
  fresh("main", d0);
  rewrite(one, 6);
  publishMain();
  assert.equal((await proof("agent/d.1")).kind, "merged");
  const second = await proof("agent/d.2");
  assert.notEqual(second.kind, "merged", JSON.stringify(second));
  assert.notEqual((await replayBranch(ctx, REPO, "agent/d.2", "origin/main", { dryRun: true })).kind, "no-object");
  assert.notEqual((await replayBranch(ctx, REPO, "agent/d.2", "origin/main")).kind, "no-object");
});

// Sur une base `agent/<x>`, l'arbre ne prouve rien : ici la base porte une copie de chaque commit du haut ; une
// sous-tâche du haut n'est pas rendue « sans objet » parce que celle du dessous l'est.
test("une base agent/<x> : l'épreuve par l'arbre ne joue pas", async () => {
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
  rewrite(a, 7);
  rewrite(b, 8);
  const tip = rewrite(c, 9);
  publish("agent/e.2", tip);
  assert.notEqual((await replayBranch(ctx, REPO, "agent/e.3", "agent/e.2", { dryRun: true })).kind, "no-object");
  assert.equal((await proof("agent/e.3", "agent/e.2")).kind, "no");
});

// Une pile : le dessus n'est pas fusionné parce que le dessous l'est (fusion classique du bas, `main` a bougé après).
test("une pile : le bas fusionné par une fusion classique, le dessus n'est pas fusionné", async () => {
  fresh("k-work");
  write("k1.txt", "1\n");
  const bottom = commit("feat: k1");
  publish("agent/k.1", bottom);
  write("k2.txt", "2\n");
  const top = commit("feat: k2");
  publish("agent/k.2", top);
  note("agent/k.1", "origin/main", main0);
  note("agent/k.2", "agent/k.1", bottom);
  fresh("main", main0);
  g("merge", "-q", "--no-ff", "-m", "Merge pull request", bottom);
  write("later.txt", "later\n");
  commit("feat: someone else, after the merge");
  publishMain();
  assert.equal((await proof("agent/k.1")).kind, "merged");
  assert.equal((await proof("agent/k.2")).kind, "no");
  assert.equal((await replayBranch(ctx, REPO, "agent/k.2", "origin/main", { dryRun: true })).kind, "replaced");
});

// Un squash, lu comme replacé : la même réponse, sans rejeu ni refaire de commit.
test("un squash, après que main a bougé : fusionnée en lecture comme en replacement réel, sans rejeu", async () => {
  fresh("q-work");
  write("q.txt", "q1\n");
  const one = commit("feat: q1");
  write("q.txt", "q2\n");
  const two = commit("feat: q2");
  publish("agent/q.1", two);
  note("agent/q.1", "origin/main", main0);
  fresh("main", main0);
  write("later2.txt", "x\n");
  commit("feat: main moves first");
  g("cherry-pick", "--no-commit", one, two);
  g("commit", "-q", "-m", "squash (#1)");
  write("later3.txt", "y\n");
  commit("feat: main moves again");
  publishMain();
  assert.equal((await proof("agent/q.1")).kind, "merged");
  const before = tipOf(repoTeamMirror(REPO), "refs/heads/agent/q.1");
  assert.equal((await replayBranch(ctx, REPO, "agent/q.1", "origin/main", { dryRun: true })).kind, "no-object");
  const real = await replayBranch(ctx, REPO, "agent/q.1", "origin/main");
  assert.equal(real.kind, "no-object");
  assert.equal(tipOf(repoTeamMirror(REPO), "refs/heads/agent/q.1"), before);
});

// Les raisons de « pas prouvé » (liste fermée), une par cas, et « pas prouvé » n'est jamais « non ».
test("pas prouvé : conflit, aucun ancêtre commun, base de départ inconnue, miroir pas à jour, git en échec", async () => {
  const origin = repoOriginMirror(REPO);
  const reason = async (branch: string) => {
    const r = await proof(branch);
    return r.kind === "unproven" ? r.reason : r.kind;
  };
  // Conflit : la base a retouché la même ligne autrement.
  fresh("u1-work");
  write("f.txt", "mine\n");
  const c1 = commit("feat: u1");
  publish("agent/u.1", c1);
  note("agent/u.1", "origin/main", main0);
  fresh("main", main0);
  write("f.txt", "theirs\n");
  commit("feat: u1, the other way");
  publishMain();
  assert.equal(await reason("agent/u.1"), "conflict");
  // Aucun ancêtre commun : une histoire sans lien avec la base.
  g("checkout", "-q", "--orphan", "u2-work");
  g("rm", "-rf", "-q", ".");
  write("orphan.txt", "o\n");
  const orphan = commit("feat: unrelated");
  write("orphan.txt", "o2\n");
  const orphan2 = commit("feat: unrelated 2");
  publish("agent/u.2", orphan2);
  note("agent/u.2", "origin/main", orphan);
  assert.equal(await reason("agent/u.2"), "no-common-ancestor");
  // Base de départ inconnue : aucune fiche, ou une fiche dont la base de départ n'est plus dans la branche.
  publish("agent/u.3", c1);
  assert.equal(await reason("agent/u.3"), "no-start-base");
  publish("agent/u.4", c1);
  note("agent/u.4", "origin/main", orphan);
  assert.equal(await reason("agent/u.4"), "no-start-base");
  // Git en échec : la branche n'existe pas dans le miroir de l'équipe.
  assert.equal(await reason("agent/u.5"), "git-error");
  // Miroir pas à jour : le « non » devient « pas prouvé », avec la date du miroir ; un fetch récent le rend « non ».
  g("checkout", "-q", "-B", "u6-work", main0);
  write("u6.txt", "6\n");
  const c6 = commit("feat: u6");
  publish("agent/u.6", c6);
  note("agent/u.6", "origin/main", main0);
  assert.equal(await reason("agent/u.6"), "no");
  const old = new Date(Date.now() - 3 * 3600_000);
  writeFileSync(join(origin, "FETCH_HEAD"), "");
  try {
    utimesSync(join(origin, "FETCH_HEAD"), old, old);
    const stale = await proof("agent/u.6");
    assert.equal(stale.kind, "unproven");
    assert.equal(stale.kind === "unproven" && stale.reason, "mirror-stale");
    assert.match(stale.kind === "unproven" ? stale.detail : "", new RegExp(old.toISOString().slice(0, 10)));
    // Une branche fusionnée l'est quel que soit l'âge du miroir : seul le négatif dépend de lui.
    publish("agent/u.7", tipOf(origin, "refs/heads/main"));
    note("agent/u.7", "origin/main", main0);
    assert.equal((await proof("agent/u.7")).kind, "merged");
  } finally {
    rmSync(join(origin, "FETCH_HEAD"), { force: true });
  }
});
test("pas prouvé : borne dépassée (un git qui n'a pas fini)", async () => {
  fresh("o-work");
  write("o.txt", "o\n");
  const c = commit("feat: o");
  publish("agent/o.1", c);
  note("agent/o.1", "origin/main", main0);
  const slow = { ...ctx, exec: async (argv: string[], opts?: Parameters<typeof ctx.exec>[1]) =>
    argv.includes("merge-tree") ? { code: 0, stdout: "", stderr: "", timedOut: true } : ctx.exec(argv, opts) } as typeof ctx;
  const found = await proveInBase(slow, repoTeamMirror(REPO), { branch: "agent/o.1", tip: c, onto: tipOf(repoOriginMirror(REPO), "refs/heads/main"), builtOn: main0, origin: { mirror: repoOriginMirror(REPO), ref: "refs/heads/main" } });
  assert.deepEqual([found.kind, found.kind === "unproven" && found.reason], ["unproven", "over-limit"]);
});

// L'équipe porte un correctif pas encore livré : l'arbre de la branche de l'équipe n'est pas celui que GitHub a fusionné.
test("l'équipe porte un commit que GitHub n'a pas : « non », et l'épreuve le dit seulement si le miroir d'origine porte la branche", async () => {
  fresh("t-work");
  write("t.txt", "t1\n");
  const shipped = commit("feat: t1");
  fresh("main", main0);
  g("merge", "-q", "--no-ff", "-m", "Merge pull request", shipped);
  publishMain();
  g("push", "-q", "-f", repoOriginMirror(REPO), `${shipped}:refs/heads/agent/t.1`);
  // L'équipe a livré cela, puis un correctif de plus.
  g("checkout", "-q", "-B", "t-fix", shipped);
  write("t.txt", "t1 fixed\n");
  const fix = commit("fix: t1");
  publish("agent/t.1", fix);
  note("agent/t.1", "origin/main", main0);
  rmSync(join(repoOriginMirror(REPO), "FETCH_HEAD"), { force: true });
  const ahead = await proof("agent/t.1");
  assert.deepEqual(ahead, { kind: "no", onto: tipOf(repoOriginMirror(REPO), "refs/heads/main"), teamAhead: true });
  // Le miroir d'origine ne porte pas la branche : « la base ne contient pas ce changement », sans plus.
  g("push", "-q", repoOriginMirror(REPO), ":refs/heads/agent/t.1");
  assert.equal(((await proof("agent/t.1")) as { teamAhead: boolean }).teamAhead, false);
  // Sans le correctif, la même branche est fusionnée.
  publish("agent/t.1", shipped);
  assert.equal((await proof("agent/t.1")).kind, "merged");
});
