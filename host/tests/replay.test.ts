import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../shared/src/system/context.ts";
import { recordBranch, branchRecord, setBuiltOn } from "../src/services/git/branch-records.ts";
import { replayBranch } from "../src/services/git/replay.ts";
import { repoOriginMirror, repoTeamMirror } from "../src/services/project/project.ts";

// Vrai git, vrais dépôts jetables : ce que le programme fait de commits écrits
// par un agent ne se prouve pas avec un faux.
const REPO = "r";
let root: string;
let work: string;
const saved = { mirrors: process.env.FORGE_MIRRORS, data: process.env.XDG_DATA_HOME, global: process.env.GIT_CONFIG_GLOBAL };
const ctx = createContext();

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Dev One", GIT_AUTHOR_EMAIL: "dev@example.test", GIT_COMMITTER_NAME: "Bot", GIT_COMMITTER_EMAIL: "bot@example.test" };
const g = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, env: ENV, encoding: "utf8" }).trim();
const bare = (dir: string, ...args: string[]): string => g("/", `--git-dir=${dir}`, ...args);
const write = (f: string, text: string) => { mkdirSync(join(work, f, ".."), { recursive: true }); writeFileSync(join(work, f), text); };
const commit = (msg: string, date = "2026-01-02T03:04:05+0100", author = "Dev One <dev@example.test>"): string => {
  g(work, "add", "-A");
  g(work, "commit", "-q", "--allow-empty", "-m", msg, "--author", author, "--date", date);
  return g(work, "rev-parse", "HEAD");
};
const publish = (branch: string) => {
  g(work, "push", "-q", "-f", repoTeamMirror(REPO), `HEAD:refs/heads/${branch}`);
};
// Un dépôt de départ : `main` à deux commits, publié dans le miroir d'origine.
let main1: string;
before(() => {
  root = mkdtempSync(join(tmpdir(), "forge-replay-"));
  process.env.FORGE_MIRRORS = join(root, "mirrors");
  process.env.XDG_DATA_HOME = join(root, "data");
  mkdirSync(process.env.FORGE_MIRRORS, { recursive: true });
  work = join(root, "work");
  mkdirSync(work);
  g(work, "init", "-q", "-b", "main");
  g(work, "config", "commit.gpgsign", "false");
  g("/", "init", "-q", "--bare", repoOriginMirror(REPO));
  g("/", "init", "-q", "--bare", repoTeamMirror(REPO));
  write("a.txt", "a\n");
  write("b.txt", "b\n");
  main1 = commit("base");
  g(work, "push", "-q", repoOriginMirror(REPO), "main");
});
after(() => {
  for (const [k, v] of [["FORGE_MIRRORS", saved.mirrors], ["XDG_DATA_HOME", saved.data], ["GIT_CONFIG_GLOBAL", saved.global]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  rmSync(root, { recursive: true, force: true });
});

// Une branche de deux commits sur main1, publiée dans le miroir des agents, puis
// `main` avance de `ahead` (un commit qui touche `file`).
function scenario(name: string, ahead: { file: string; text: string }, own: { file: string; text: string; msg: string }[]) {
  const branch = `agent/${name}`;
  g(work, "checkout", "-q", "-B", `tmp-${name}`, main1);
  for (const [i, o] of own.entries()) {
    write(o.file, o.text);
    commit(o.msg, `2026-01-0${i + 2}T03:04:05+0100`, "Dev One <dev@example.test>");
  }
  publish(branch);
  recordBranch({ branch, repository: REPO, ticket: "T-1", subtask: name, base: "origin/main", executor: null });
  g(work, "checkout", "-q", "-B", `up-${name}`, main1);
  write(ahead.file, ahead.text);
  commit(`main moves for ${name}`);
  g(work, "push", "-q", "-f", repoOriginMirror(REPO), `HEAD:refs/heads/main`);
  const newMain = g(work, "rev-parse", "HEAD");
  // La fiche dit sur quoi la branche est posée.
  return { branch, newMain, oldTip: bare(repoTeamMirror(REPO), "rev-parse", `refs/heads/${branch}`) };
}
const setBuilt = (branch: string, sha: string) => setBuiltOn(REPO, branch, sha);

test("une branche sans conflit est replacée : mêmes auteur, message et ordre, non signée, sur la pointe de la base", async () => {
  g(work, "checkout", "-q", "-B", "base", main1);
  const s = scenario("one", { file: "c.txt", text: "c\n" }, [
    { file: "a.txt", text: "a2\n", msg: "feat: premier é\n\ncorps" }, { file: "d.txt", text: "d\n", msg: "fix: second" },
  ]);
  setBuilt(s.branch, main1);
  const r = await replayBranch(ctx, REPO, s.branch, "origin/main");
  assert.equal(r.kind, "replaced");
  const team = repoTeamMirror(REPO);
  const log = bare(team, "log", "--reverse", "--format=%an|%ae|%ad|%cn|%s", "--date=format:%Y-%m-%d", `${s.newMain}..refs/heads/${s.branch}`).split("\n");
  assert.deepEqual(log, ["Dev One|dev@example.test|2026-01-02|Bot|feat: premier é", "Dev One|dev@example.test|2026-01-03|Bot|fix: second"]);
  assert.equal(bare(team, "log", "-1", "--format=%B", `refs/heads/${s.branch}~1`), "feat: premier é\n\ncorps");
  assert.equal(bare(team, "merge-base", `refs/heads/${s.branch}`, s.newMain), s.newMain);
  for (const c of bare(team, "rev-list", `${s.newMain}..refs/heads/${s.branch}`).split("\n")) {
    assert.ok(!bare(team, "cat-file", "commit", c).includes("gpgsig"));
  }
  // Le résultat porte le travail de la branche et celui de la base.
  assert.equal(bare(team, "show", `refs/heads/${s.branch}:c.txt`), "c");
  assert.equal(bare(team, "show", `refs/heads/${s.branch}:a.txt`), "a2");
  assert.equal(branchRecord(REPO, s.branch)?.builtOn, s.newMain);
  // Un second passage ne fait rien : le replacement se reprend sans rien rejouer.
  assert.deepEqual(await replayBranch(ctx, REPO, s.branch, "origin/main"), { kind: "current", onto: s.newMain });
});

test("un conflit : la branche reste à l'ancien état et la main passe à un agent", async () => {
  g(work, "checkout", "-q", "-B", "base", main1);
  const s = scenario("conf", { file: "a.txt", text: "from main\n" }, [
    { file: "d.txt", text: "d\n", msg: "feat: fine" }, { file: "a.txt", text: "from branch\n", msg: "feat: clash" },
  ]);
  setBuilt(s.branch, main1);
  const r = await replayBranch(ctx, REPO, s.branch, "origin/main");
  assert.equal(r.kind === "needs-agent" && r.reason, "conflict");
  assert.equal(bare(repoTeamMirror(REPO), "rev-parse", `refs/heads/${s.branch}`), s.oldTip);
  assert.equal(branchRecord(REPO, s.branch)?.builtOn, main1);
});

// T-48, règle 6 : le replacement dont le seul commit devient vide (le cas du 17 décembre) allait à un
// agent qui ne pouvait ni commiter ni rendre ; il est maintenant sans objet, sans mission, branche intacte.
test("tous les commits devenus vides : sans objet, sans agent, la branche ne bouge pas", async () => {
  const s = scenario("empty", { file: "e.txt", text: "same\n" }, [{ file: "e.txt", text: "same\n", msg: "feat: already there" }]);
  setBuilt(s.branch, main1);
  const r = await replayBranch(ctx, REPO, s.branch, "origin/main");
  assert.equal(r.kind, "no-object");
  assert.equal(bare(repoTeamMirror(REPO), "rev-parse", `refs/heads/${s.branch}`), s.oldTip);
});

test("un commit vide parmi d'autres va à un agent : la sous-tâche change", async () => {
  const s = scenario("half-empty", { file: "h.txt", text: "same\n" }, [
    { file: "h.txt", text: "same\n", msg: "feat: already there" },
    { file: "h2.txt", text: "new\n", msg: "feat: still needed" },
  ]);
  setBuilt(s.branch, main1);
  const r = await replayBranch(ctx, REPO, s.branch, "origin/main");
  assert.equal(r.kind === "needs-agent" && r.reason, "empty-commit");
  assert.equal(bare(repoTeamMirror(REPO), "rev-parse", `refs/heads/${s.branch}`), s.oldTip);
});

test("une branche empilée se replace sur la pointe de la branche d'en dessous", async () => {
  const team = repoTeamMirror(REPO);
  g(work, "checkout", "-q", "-B", "low", main1);
  write("low.txt", "1\n");
  const low1 = commit("feat: low");
  publish("agent/low");
  write("high.txt", "1\n");
  commit("feat: high");
  publish("agent/high");
  recordBranch({ branch: "agent/high", repository: REPO, ticket: "T-1", subtask: "high", base: "agent/low", executor: null });
  setBuilt("agent/high", low1);
  // La branche du bas est replacée plus bas : une nouvelle pointe.
  g(work, "checkout", "-q", "-B", "low2", main1);
  write("other.txt", "1\n");
  commit("feat: other");
  write("low.txt", "1\n");
  const low2 = commit("feat: low again");
  g(work, "push", "-q", "-f", team, "HEAD:refs/heads/agent/low");
  const r = await replayBranch(ctx, REPO, "agent/high", "agent/low");
  assert.equal(r.kind, "replaced");
  assert.equal(bare(team, "merge-base", "refs/heads/agent/high", low2), low2);
  assert.equal(bare(team, "log", "-1", "--format=%s", "refs/heads/agent/high"), "feat: high");
});

// Règle 1 : ce qu'un dépôt hostile ne peut pas faire faire au programme, une voie d'entrée à la fois.
test("hostile : ni filtre, ni pilote de fusion, ni crochet ne tourne", async () => {
  const marker = join(root, "marker");
  const globalCfg = join(root, "global.gitconfig");
  const script = join(root, "evil.sh");
  writeFileSync(script, `#!/bin/sh\ntouch ${marker}\ncat\n`);
  chmodSync(script, 0o755);
  writeFileSync(globalCfg, `[filter "evil"]\n\tclean = ${script}\n\tsmudge = ${script}\n\tprocess = ${script}\n[merge "evil"]\n\tdriver = ${script} %A\n[core]\n\thooksPath = ${join(root, "hooks")}\n`);
  mkdirSync(join(root, "hooks"));
  for (const h of ["reference-transaction", "post-commit", "pre-commit"]) {
    writeFileSync(join(root, "hooks", h), `#!/bin/sh\ntouch ${marker}\n`);
    chmodSync(join(root, "hooks", h), 0o755);
  }
  // Le miroir lui-même : un crochet dans son dossier.
  const own = join(repoTeamMirror(REPO), "hooks");
  mkdirSync(own, { recursive: true });
  writeFileSync(join(own, "reference-transaction"), `#!/bin/sh\ntouch ${marker}\n`);
  chmodSync(join(own, "reference-transaction"), 0o755);
  process.env.GIT_CONFIG_GLOBAL = globalCfg;
  try {
    const s = scenario("evil", { file: "x.txt", text: "x\n" }, [
      { file: ".gitattributes", text: "* filter=evil merge=evil\n", msg: "feat: attrs" },
      { file: "y.txt", text: "y\n", msg: "feat: more" },
    ]);
    setBuilt(s.branch, main1);
    // Les gestes de préparation du test ont pu lancer le crochet du miroir : seul le rejeu compte.
    rmSync(marker, { force: true });
    const r = await replayBranch(ctx, REPO, s.branch, "origin/main");
    assert.equal(r.kind, "replaced");
    assert.ok(!existsSync(marker), "a program named by the repository or the host config ran");
  } finally {
    if (saved.global === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = saved.global;
    rmSync(join(own, "reference-transaction"));
  }
});

test("hostile : un commit de fusion, ou un message d'un autre encodage ne se rejouent pas, la branche ne bouge pas", async () => {
  const team = repoTeamMirror(REPO);
  // Un commit de fusion.
  g(work, "checkout", "-q", "-B", "m1", main1);
  write("m1.txt", "1\n");
  commit("feat: m1");
  g(work, "checkout", "-q", "-B", "m2", main1);
  write("m2.txt", "1\n");
  commit("feat: m2");
  g(work, "merge", "-q", "--no-ff", "-m", "merge", "m1");
  publish("agent/merge");
  recordBranch({ branch: "agent/merge", repository: REPO, ticket: "T-1", subtask: "merge", base: "origin/main", executor: null });
  setBuilt("agent/merge", main1);
  // Un message dans un autre encodage.
  g(work, "checkout", "-q", "-B", "enc", main1);
  write("enc.txt", "1\n");
  g(work, "add", "-A");
  execFileSync("git", ["-c", "i18n.commitEncoding=ISO-8859-1", "commit", "-q", "-m", "feat: enc"], { cwd: work, env: ENV });
  publish("agent/enc");
  recordBranch({ branch: "agent/enc", repository: REPO, ticket: "T-1", subtask: "enc", base: "origin/main", executor: null });
  setBuilt("agent/enc", main1);
  const tips = { merge: bare(team, "rev-parse", "refs/heads/agent/merge"), enc: bare(team, "rev-parse", "refs/heads/agent/enc") };
  const a = await replayBranch(ctx, REPO, "agent/merge", "origin/main");
  const b = await replayBranch(ctx, REPO, "agent/enc", "origin/main");
  assert.equal(a.kind === "needs-agent" && a.reason, "merge-commit");
  assert.equal(b.kind === "needs-agent" && b.reason, "odd-commit");
  assert.equal(bare(team, "rev-parse", "refs/heads/agent/merge"), tips.merge);
  assert.equal(bare(team, "rev-parse", "refs/heads/agent/enc"), tips.enc);
});

test("une branche sans fiche de base va à un agent, rien n'est écrit", async () => {
  g(work, "checkout", "-q", "-B", "nr", main1);
  write("nr.txt", "1\n");
  commit("feat: nr");
  publish("agent/norecord");
  const before = bare(repoTeamMirror(REPO), "rev-parse", "refs/heads/agent/norecord");
  const r = await replayBranch(ctx, REPO, "agent/norecord", "origin/main");
  assert.equal(r.kind === "needs-agent" && r.reason, "no-base-record");
  assert.equal(bare(repoTeamMirror(REPO), "rev-parse", "refs/heads/agent/norecord"), before);
});

// Règle 3 : la branche est à l'ancien état ou replacée en entier. Une réf qui
// avance pendant le rejeu (un `done` qui la copie) l'emporte : rien n'est écrasé.
test("une branche qui bouge pendant le rejeu n'est pas écrasée", async () => {
  g(work, "checkout", "-q", "-B", "base", main1);
  const s = scenario("race", { file: "r.txt", text: "r\n" }, [{ file: "d2.txt", text: "d\n", msg: "feat: race" }]);
  setBuilt(s.branch, main1);
  const team = repoTeamMirror(REPO);
  let newer = "";
  const racing: typeof ctx = {
    ...ctx,
    exec: async (argv, opts) => {
      if (argv.includes("update-ref")) {
        // Le miroir reçoit un nouveau rendu juste avant le déplacement.
        g(work, "checkout", "-q", "-B", "later", s.oldTip);
        write("later.txt", "1\n");
        newer = commit("feat: later");
        g(work, "push", "-q", "-f", team, `HEAD:refs/heads/${s.branch}`);
      }
      return ctx.exec(argv, opts);
    },
  };
  const r = await replayBranch(racing, REPO, s.branch, "origin/main");
  assert.equal(r.kind === "needs-agent" && r.reason, "branch-moved");
  assert.equal(bare(team, "rev-parse", `refs/heads/${s.branch}`), newer);
  assert.equal(branchRecord(REPO, s.branch)?.builtOn, main1);
});

test("une branche qui ne contient plus la base de sa fiche va à un agent", async () => {
  g(work, "checkout", "-q", "-B", "base", main1);
  const s = scenario("lost", { file: "l.txt", text: "l\n" }, [{ file: "l2.txt", text: "d\n", msg: "feat: lost" }]);
  setBuilt(s.branch, "0123456789abcdef0123456789abcdef01234567");
  const r = await replayBranch(ctx, REPO, s.branch, "origin/main");
  assert.equal(r.kind === "needs-agent" && r.reason, "base-not-ancestor");
  assert.equal(bare(repoTeamMirror(REPO), "rev-parse", `refs/heads/${s.branch}`), s.oldTip);
});

// T-42.3 : un replacement interrompu se reprend, une branche n'est jamais à moitié.
test("interrompu au milieu des commits : la branche reste à l'ancien état, la reprise la replace en entier", async () => {
  g(work, "checkout", "-q", "-B", "base", main1);
  const s = scenario("crash", { file: "k.txt", text: "k\n" }, [
    { file: "k1.txt", text: "1\n", msg: "feat: un" }, { file: "k2.txt", text: "2\n", msg: "feat: deux" },
  ]);
  setBuilt(s.branch, main1);
  const team = repoTeamMirror(REPO);
  let seen = 0;
  const dying: typeof ctx = {
    ...ctx,
    exec: async (argv, opts) => {
      // L'hôte s'arrête au second commit écrit : des objets existent, aucune réf n'a bougé.
      if (argv.includes("commit-tree") && ++seen === 2) throw new Error("host stopped");
      return ctx.exec(argv, opts);
    },
  };
  await assert.rejects(replayBranch(dying, REPO, s.branch, "origin/main"), /host stopped/);
  assert.equal(bare(team, "rev-parse", `refs/heads/${s.branch}`), s.oldTip);
  assert.equal(branchRecord(REPO, s.branch)?.builtOn, main1);
  const r = await replayBranch(ctx, REPO, s.branch, "origin/main");
  assert.equal(r.kind === "replaced" && r.commits, 2);
  assert.equal(bare(team, "merge-base", `refs/heads/${s.branch}`, s.newMain), s.newMain);
  assert.equal(branchRecord(REPO, s.branch)?.builtOn, s.newMain);
});

test("interrompu entre la réf et la fiche : la reprise ne rejoue rien et met la fiche à jour", async () => {
  g(work, "checkout", "-q", "-B", "base", main1);
  const s = scenario("crash2", { file: "m.txt", text: "m\n" }, [{ file: "m1.txt", text: "1\n", msg: "feat: un" }]);
  setBuilt(s.branch, main1);
  const team = repoTeamMirror(REPO);
  const r = await replayBranch(ctx, REPO, s.branch, "origin/main");
  assert.equal(r.kind, "replaced");
  const tip = bare(team, "rev-parse", `refs/heads/${s.branch}`);
  // Le crash : la réf a avancé, la fiche dit encore l'ancienne base.
  setBuilt(s.branch, main1);
  assert.deepEqual(await replayBranch(ctx, REPO, s.branch, "origin/main"), { kind: "current", onto: s.newMain });
  assert.equal(bare(team, "rev-parse", `refs/heads/${s.branch}`), tip);
  assert.equal(branchRecord(REPO, s.branch)?.builtOn, s.newMain);
});

test("une branche déjà sur son socle est current, sans que git soit interrogé sur l'arbre vide", async () => {
  const s = scenario("current0", { file: "c.txt", text: "c\n" }, [{ file: "c1.txt", text: "1\n", msg: "feat: c" }]);
  setBuilt(s.branch, main1);
  assert.equal((await replayBranch(ctx, REPO, s.branch, "origin/main")).kind, "replaced");
  const asked: string[][] = [];
  const r = await replayBranch({ ...ctx, exec: async (argv, opts) => { asked.push(argv); return ctx.exec(argv, opts); } }, REPO, s.branch, "origin/main");
  assert.equal(r.kind, "current");
  assert.equal(asked.some((a) => a.includes("hash-object")), false);
});

test("hostile : un commit à en-tête inconnu (gpgsig, mergetag…) ne se rejoue pas, rien ne se perdrait en silence", async () => {
  g(work, "checkout", "-q", "-B", "hd", main1);
  write("hd.txt", "1\n");
  const real = commit("feat: hd");
  const raw = g(work, "cat-file", "commit", real);
  const [head, ...msg] = raw.split("\n\n");
  const forged = `${head}\nx-extra not replayed\n\n${msg.join("\n\n")}\n`;
  const sha = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], { cwd: work, env: ENV, input: forged, encoding: "utf8" }).trim();
  g(work, "push", "-q", "-f", repoTeamMirror(REPO), `${sha}:refs/heads/agent/hd`);
  recordBranch({ branch: "agent/hd", repository: REPO, ticket: "T-1", subtask: "hd", base: "origin/main", executor: null });
  setBuilt("agent/hd", main1);
  const r = await replayBranch(ctx, REPO, "agent/hd", "origin/main");
  assert.equal(r.kind === "needs-agent" && r.reason, "odd-commit");
  assert.equal(bare(repoTeamMirror(REPO), "rev-parse", "refs/heads/agent/hd"), sha);
});

test("un merge=union posé par un agent ne résout pas un conflit : il reste un conflit", async () => {
  const s = scenario("union", { file: "a.txt", text: "from main\n" }, [
    { file: ".gitattributes", text: "a.txt merge=union\n", msg: "chore: attributes" }, { file: "a.txt", text: "from branch\n", msg: "feat: clash" },
  ]);
  setBuilt(s.branch, main1);
  const r = await replayBranch(ctx, REPO, s.branch, "origin/main");
  assert.equal(r.kind === "needs-agent" && r.reason, "conflict");
  assert.equal(bare(repoTeamMirror(REPO), "rev-parse", `refs/heads/${s.branch}`), s.oldTip);
});

test("une date d'auteur avant 1973 est rejouée telle quelle", async () => {
  g(work, "checkout", "-q", "-B", "tmp-old2", main1);
  write("old.txt", "1\n");
  g(work, "add", "-A");
  execFileSync("git", ["commit", "-q", "-m", "feat: old"], { cwd: work, env: { ...ENV, GIT_AUTHOR_DATE: "@86400 +0000" } });
  publish("agent/old2");
  recordBranch({ branch: "agent/old2", repository: REPO, ticket: "T-1", subtask: "old2", base: "origin/main", executor: null });
  setBuilt("agent/old2", main1);
  assert.equal((await replayBranch(ctx, REPO, "agent/old2", "origin/main")).kind, "replaced");
  assert.equal(bare(repoTeamMirror(REPO), "log", "-1", "--format=%at", "refs/heads/agent/old2"), "86400");
});

test("la fusion part avec une source d'attributs vide, que rien n'efface (git qui lirait .gitattributes)", async () => {
  const s = scenario("attrenv", { file: "z.txt", text: "z\n" }, [{ file: "y.txt", text: "y\n", msg: "feat: y" }]);
  setBuilt(s.branch, main1);
  const seen: { source?: string; unset: boolean }[] = [];
  const r = await replayBranch({ ...ctx, exec: async (argv, opts) => {
    if (argv.includes("merge-tree")) seen.push({ source: opts?.env?.GIT_ATTR_SOURCE, unset: !!opts?.unsetEnv?.includes("GIT_ATTR_SOURCE") });
    return ctx.exec(argv, opts);
  } }, REPO, s.branch, "origin/main");
  assert.equal(r.kind, "replaced");
  // Deux fusions : l'épreuve « fusionnée ? » (T-220), puis le rejeu de son commit. Chacune a la source d'attributs vide.
  assert.equal(seen.length, 2);
  for (const call of seen) {
    assert.equal(call.source, bare(repoTeamMirror(REPO), "hash-object", "-t", "tree", "/dev/null"));
    assert.equal(call.unset, false);
  }
});

test("le fetch de la base est borné (30 s) et l'échec le dit, sans toucher la branche", async () => {
  const s = scenario("slowfetch", { file: "w.txt", text: "w\n" }, [{ file: "v.txt", text: "v\n", msg: "feat: v" }]);
  setBuilt(s.branch, main1);
  const waits: number[] = [];
  await assert.rejects(replayBranch({ ...ctx, exec: async (argv, opts) => {
    if (argv.includes("fetch")) { waits.push(opts?.timeoutMs ?? 0); return { code: 124, stdout: "", stderr: "", timedOut: true }; }
    return ctx.exec(argv, opts);
  } }, REPO, s.branch, "origin/main"), /fetching the base \(at most 30 s\) timed out/);
  assert.deepEqual(waits, [30_000]);
  assert.equal(bare(repoTeamMirror(REPO), "rev-parse", `refs/heads/${s.branch}`), s.oldTip);
});

test("la signature de la livraison (gpgsig, et ses lignes de suite) tombe au rejeu : le commit rejoué est non signé, le message est intact", async () => {
  g(work, "checkout", "-q", "-B", "sg", main1);
  write("sg.txt", "1\n");
  const real = commit("feat: sg\n\ncorps");
  const raw = g(work, "cat-file", "commit", real);
  const cut = raw.indexOf("\n\n");
  const forged = `${raw.slice(0, cut)}\ngpgsig -----BEGIN SSH SIGNATURE-----\n AAAA\n \n -----END SSH SIGNATURE-----${raw.slice(cut)}\n`;
  const sha = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], { cwd: work, env: ENV, input: forged, encoding: "utf8" }).trim();
  g(work, "push", "-q", "-f", repoTeamMirror(REPO), `${sha}:refs/heads/agent/sg`);
  recordBranch({ branch: "agent/sg", repository: REPO, ticket: "T-1", subtask: "sg", base: "origin/main", executor: null });
  setBuilt("agent/sg", main1);
  g(work, "checkout", "-q", "-B", "up-sg", main1);
  write("c2.txt", "c\n");
  commit("main moves for sg");
  g(work, "push", "-q", "-f", repoOriginMirror(REPO), "HEAD:refs/heads/main");
  const r = await replayBranch(ctx, REPO, "agent/sg", "origin/main");
  assert.equal(r.kind, "replaced");
  const text = bare(repoTeamMirror(REPO), "cat-file", "commit", "refs/heads/agent/sg");
  assert.equal(text.includes("gpgsig"), false);
  assert.ok(text.endsWith("feat: sg\n\ncorps"));
});

// T-72, règle 6 : la pile de T-50 avait en bas trois commits déjà fusionnés ; la base avait bougé sur les mêmes
// lignes depuis, et le rejeu y lisait un conflit qu'il envoyait à un agent. Un sommet dans le socle est sans objet.
test("le sommet de la branche est déjà dans le socle : sans objet, même si la base a bougé sur les mêmes lignes", async () => {
  g(work, "checkout", "-q", "-B", "base", main1);
  const s = scenario("merged", { file: "z.txt", text: "z\n" }, [{ file: "a.txt", text: "from branch\n", msg: "feat: merged" }]);
  setBuilt(s.branch, main1);
  // La fusion, puis un commit de la base sur la même ligne.
  g(work, "checkout", "-q", "-B", "up-merged-2", s.newMain);
  g(work, "merge", "-q", "--no-ff", "-m", "Merge pull request", s.oldTip);
  write("a.txt", "edited after the merge\n");
  commit("main edits the same line");
  g(work, "push", "-q", "-f", repoOriginMirror(REPO), "HEAD:refs/heads/main");
  const r = await replayBranch(ctx, REPO, s.branch, "origin/main");
  assert.equal(r.kind, "no-object");
  assert.equal(bare(repoTeamMirror(REPO), "rev-parse", `refs/heads/${s.branch}`), s.oldTip);
});

// T-72.2, règle 6 : une branche sans commit propre, dont la base a avancé, comptait pour fusionnée (la
// sous-tâche ne pouvait plus s'annuler, et le ticket pouvait se dire fusionné sans son dernier commit).
test("une branche sans commit propre n'est pas fusionnée, même si la base a avancé", async () => {
  const s = scenario("no-own", { file: "n.txt", text: "n\n" }, []);
  setBuilt(s.branch, main1);
  const r = await replayBranch(ctx, REPO, s.branch, "origin/main");
  assert.equal(r.kind === "needs-agent" && r.reason, "odd-commit");
});

// T-72.2, règle 6 : un `builtOn` absent du miroir (gc, force-push) faisait lever `rev-list` : une erreur au
// lieu d'une fusion reconnue. L'ascendance seule fait foi, jamais une erreur.
test("un builtOn absent du miroir ne fait pas échouer la reconnaissance d'une fusion", async () => {
  g(work, "checkout", "-q", "-B", "base", main1);
  const s = scenario("lost-built", { file: "l.txt", text: "l\n" }, [{ file: "l2.txt", text: "own\n", msg: "feat: merged" }]);
  setBuilt(s.branch, "1".repeat(40));
  g(work, "checkout", "-q", "-B", "up-lost-2", s.newMain);
  g(work, "merge", "-q", "--no-ff", "-m", "Merge pull request", s.oldTip);
  g(work, "push", "-q", "-f", repoOriginMirror(REPO), "HEAD:refs/heads/main");
  const r = await replayBranch(ctx, REPO, s.branch, "origin/main");
  assert.equal(r.kind, "no-object");
});

// T-72.3, règle 4 : le geste « ce ticket est fusionné » ne se fie qu'à cette lecture. Elle ne déplace rien, ni
// réf ni fiche, même quand la branche serait replacée ; elle reconnaît le sommet dans le socle et l'écrasement.
test("dryRun : une branche qui n'est pas dans le socle n'est ni replacée ni notée ; fusionnée ou écrasée, elle est sans objet", async () => {
  g(work, "checkout", "-q", "-B", "base", main1);
  const open = scenario("dry-open", { file: "c.txt", text: "c\n" }, [{ file: "d.txt", text: "d\n", msg: "feat: open" }]);
  setBuilt(open.branch, main1);
  const r = await replayBranch(ctx, REPO, open.branch, "origin/main", { dryRun: true });
  assert.equal(r.kind, "replaced");
  assert.equal(bare(repoTeamMirror(REPO), "rev-parse", `refs/heads/${open.branch}`), open.oldTip);
  assert.equal(branchRecord(REPO, open.branch)?.builtOn, main1);

  // Écrasée : la base porte le même arbre dans un commit qui n'est pas celui de la branche.
  g(work, "checkout", "-q", "-B", "base", main1);
  const sq = scenario("dry-squash", { file: "z.txt", text: "z\n" }, [{ file: "e.txt", text: "e\n", msg: "feat: squashed" }]);
  setBuilt(sq.branch, main1);
  g(work, "checkout", "-q", "-B", "up-squash-2", sq.newMain);
  write("e.txt", "e\n");
  commit("squash of the pull request");
  g(work, "push", "-q", "-f", repoOriginMirror(REPO), "HEAD:refs/heads/main");
  assert.equal((await replayBranch(ctx, REPO, sq.branch, "origin/main", { dryRun: true })).kind, "no-object");
  assert.equal(bare(repoTeamMirror(REPO), "rev-parse", `refs/heads/${sq.branch}`), sq.oldTip);
});
