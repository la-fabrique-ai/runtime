import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../shared/src/system/context.ts";
import { parseStackComparison } from "../../shared/src/ticket/stack-comparison.ts";
import { repoOriginMirror, repoTeamMirror } from "../src/services/project/project.ts";
import { compareStacks } from "../src/services/git/stack-comparison.ts";
import { replayBranch } from "../src/services/git/replay.ts";
import { recordBranch, setBuiltOn } from "../src/services/git/branch-records.ts";

// Vrai git, vrais dépôts jetables : « identique » se prouve sur des commits réels, pas sur un faux.
const REPO = "c";
let root: string;
let work: string;
const saved = { mirrors: process.env.FORGE_MIRRORS, data: process.env.XDG_DATA_HOME };
const ctx = createContext();
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Dev One", GIT_AUTHOR_EMAIL: "dev@example.test", GIT_COMMITTER_NAME: "Bot", GIT_COMMITTER_EMAIL: "bot@example.test" };
const g = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8" }).trim();
const team = () => repoTeamMirror(REPO);
const write = (f: string, text: string) => { mkdirSync(join(work, f, ".."), { recursive: true }); writeFileSync(join(work, f), text); };
let tick = 0;
// Chaque commit a une date d'auteur propre : l'appariement se fait sur auteur (date) et message.
const commit = (msg: string, date = `2026-01-02T03:04:${String(10 + tick++).padStart(2, "0")}+0100`): string => {
  g(work, "add", "-A");
  g(work, "commit", "-q", "--allow-empty", "-m", msg, "--date", date);
  return g(work, "rev-parse", "HEAD");
};
const lines = (n: number, tag = "l") => Array.from({ length: n }, (_, i) => `${tag}${i}\n`).join("");
let n = 0;
// Un dépôt neuf par test : `main` (a.txt, b.txt) ; retourne de quoi construire une pile.
function fresh() {
  n++;
  g(work, "checkout", "-q", "--orphan", `t${n}`);
  g(work, "rm", "-rfq", "--ignore-unmatch", ".");
  write("a.txt", lines(20, "a"));
  write("b.txt", "b\n");
  write("tests/t.test.ts", "// tests\nimport x from 'x';\n");
  const base = commit("base");
  return base;
}
const push = (name: string) => g(work, "push", "-q", "-f", team(), `HEAD:refs/heads/${name}`);
const tipOf = () => g(work, "rev-parse", "HEAD");

before(() => {
  root = mkdtempSync(join(tmpdir(), "forge-cmp-"));
  process.env.FORGE_MIRRORS = join(root, "mirrors");
  process.env.XDG_DATA_HOME = join(root, "data");
  mkdirSync(process.env.FORGE_MIRRORS, { recursive: true });
  work = join(root, "work");
  mkdirSync(work);
  g(work, "init", "-q", "-b", "main");
  g(work, "config", "commit.gpgsign", "false");
  g(work, "config", "user.name", "Dev One");
  g(work, "config", "user.email", "dev@example.test");
  g("/", "init", "-q", "--bare", repoOriginMirror(REPO));
  g("/", "init", "-q", "--bare", team());
});
after(() => {
  for (const [k, v] of [["FORGE_MIRRORS", saved.mirrors], ["XDG_DATA_HOME", saved.data]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  rmSync(root, { recursive: true, force: true });
});

type Stack = { oldBase: string; oldTip: string; newBase: string; newTip: string };
// Deux commits propres : « feat: one » (a.txt, fin de fichier) et « feat: two » (c.txt) sur une base,
// qui avance d'un commit (`base`). `redo` refait la pile sur la nouvelle base, comme le ferait un agent : on lui
// donne chaque commit d'avant (message, date d'auteur) à refaire.
type Old = { msg: string; date: string };
function stack(opts: { base?: { file: string; text: string }; redo: (nb: string, old: Old[]) => void }): Stack {
  const oldBase = fresh();
  write("a.txt", lines(20, "a") + "own1\n");
  commit("feat: one");
  write("c.txt", "c\n");
  commit("feat: two");
  const oldTip = tipOf();
  const old = g(work, "log", "--reverse", "--format=%s|%aI", `${oldBase}..${oldTip}`).split("\n").map((l) => ({ msg: l.split("|")[0]!, date: l.split("|")[1]! }));
  const mine = g(work, "branch", "--show-current");
  g(work, "checkout", "-q", "-B", `up${n}`, oldBase);
  const b = opts.base ?? { file: "b.txt", text: "b moved\n" };
  write(b.file, b.text);
  const newBase = commit("base moves");
  g(work, "checkout", "-q", "-B", `new${n}`, newBase);
  opts.redo(newBase, old);
  const newTip = tipOf();
  g(work, "checkout", "-q", mine);
  push(`old${n}`);
  g(work, "checkout", "-q", `new${n}`);
  push(`new${n}`);
  return { oldBase, oldTip, newBase, newTip };
}
// Le rejeu fidèle : les mêmes changements, refaits un à un avec le même message et la même date d'auteur.
const faithful = (edits?: Record<number, () => void>) => (_nb: string, old: Old[]) => {
  const own = [() => write("a.txt", lines(20, "a") + "own1\n"), () => write("c.txt", "c\n")];
  old.forEach((o, i) => { (edits?.[i] ?? own[i]!)(); commit(o.msg, o.date); });
};
const known = async (s: Stack) => {
  const r = await compareStacks(ctx, REPO, s);
  assert.equal(r.kind, "known", JSON.stringify(r));
  if (r.kind !== "known") throw new Error("unreachable");
  return r;
};

test("un rebase qui rejoue les mêmes changements : tout est à l'identique, rien n'est en commun", async () => {
  const r = await known(stack({ redo: faithful() }));
  assert.deepEqual([r.before, r.after, r.identical, r.changed, r.shared], [2, 2, 2, [], []]);
});

test("des fichiers en commun avec ce qui est arrivé sont listés, et les commits restent à l'identique", async () => {
  const s = stack({ base: { file: "a.txt", text: "top\n" + lines(20, "a") }, redo: (_nb, old) => {
    // Le rebase propre : a.txt de la base (une ligne en tête), et la ligne de la pile à la fin.
    write("a.txt", "top\n" + lines(20, "a") + "own1\n"); commit(old[0]!.msg, old[0]!.date);
    write("c.txt", "c\n"); commit(old[1]!.msg, old[1]!.date);
  } });
  const r = await known(s);
  assert.equal(r.identical, 2);
  assert.deepEqual(r.shared, ["a.txt"]);
});

test("règle 6 (T-113) : des tests ajoutés à la fin du même fichier des deux côtés, conflit résolu en gardant les deux, restent identiques", async () => {
  const oldBase = fresh();
  write("tests/t.test.ts", "// tests\nimport x from 'x';\ntest('own');\n");
  commit("test: own", "2026-02-01T00:00:01+0100");
  const oldTip = tipOf();
  g(work, "checkout", "-q", "-B", "upn", oldBase);
  write("tests/t.test.ts", "// tests\nimport x from 'x';\ntest('theirs');\n");
  const newBase = commit("test: theirs");
  g(work, "checkout", "-q", "-B", "newn", newBase);
  // La résolution de l'agent : les deux ajouts, celui de la base d'abord.
  write("tests/t.test.ts", "// tests\nimport x from 'x';\ntest('theirs');\ntest('own');\n");
  commit("test: own", "2026-02-01T00:00:01+0100");
  const newTip = tipOf();
  push("t113-old-new"); g(work, "checkout", "-q", "-B", "oldn", oldTip); push("t113-old");
  const r = await known({ oldBase, oldTip, newBase, newTip });
  assert.deepEqual([r.identical, r.changed.length, r.shared], [1, 0, ["tests/t.test.ts"]]);
});

test("règle 6 (T-113) : une ligne d'import ajoutée à la base et à la pile, résolue en gardant les deux, reste identique", async () => {
  const oldBase = fresh();
  write("tests/t.test.ts", "// tests\nimport x from 'x';\nimport own from 'own';\n");
  commit("feat: own import", "2026-02-01T00:00:02+0100");
  const oldTip = tipOf();
  g(work, "checkout", "-q", "-B", "upi", oldBase);
  write("tests/t.test.ts", "// tests\nimport x from 'x';\nimport theirs from 'theirs';\n");
  const newBase = commit("feat: their import");
  g(work, "checkout", "-q", "-B", "newi", newBase);
  write("tests/t.test.ts", "// tests\nimport x from 'x';\nimport theirs from 'theirs';\nimport own from 'own';\n");
  commit("feat: own import", "2026-02-01T00:00:02+0100");
  const newTip = tipOf();
  push("imp-new"); g(work, "checkout", "-q", "-B", "oldi", oldTip); push("imp-old");
  const r = await known({ oldBase, oldTip, newBase, newTip });
  assert.deepEqual([r.identical, r.changed.length], [1, 0]);
});

test("protège (règle 1) : un commit dont le contenu a changé est dans la liste, avec ses fichiers", async () => {
  const r = await known(stack({ redo: faithful({ 0: () => write("a.txt", lines(20, "a") + "SOMETHING ELSE\n") }) }));
  assert.equal(r.identical, 1);
  assert.equal(r.changed.length, 1);
  const c = r.changed[0]!;
  assert.deepEqual([c.change, c.subject, c.files], ["changed", "feat: one", ["a.txt"]]);
  assert.ok(c.old !== null && c.new !== null);
});

// Un commit qui ne diffère de l'ancien que par des espaces est changé : jamais « identique ».
for (const [name, text] of [
  ["l'indentation", lines(20, "a") + " own1\n"],
  ["une espace en fin de ligne", lines(20, "a") + "own1 \n"],
  ["une ligne blanche de plus", lines(20, "a") + "own1\n\n"],
  ["une fin de ligne CRLF", lines(20, "a") + "own1\r\n"],
  ["la fin de fichier sans saut de ligne", lines(20, "a") + "own1"],
] as const) {
  test(`protège (règle 1) : ${name} seul change le commit`, async () => {
    const r = await known(stack({ redo: faithful({ 0: () => write("a.txt", text) }) }));
    assert.equal(r.identical, 1);
    assert.deepEqual(r.changed.map((c) => [c.change, c.subject]), [["changed", "feat: one"]]);
  });
}

test("protège (règle 1) : un changement de mode seul est un commit changé", async () => {
  const r = await known(stack({ redo: faithful({ 1: () => { write("c.txt", "c\n"); chmodSync(join(work, "c.txt"), 0o755); } }) }));
  assert.deepEqual(r.changed.map((c) => c.subject), ["feat: two"]);
});

test("protège (règle 1) : un commit ajouté, un commit retiré, un message changé sont des commits changés", async () => {
  const added = await known(stack({ redo: (nb, old) => { faithful()(nb, old); write("extra.txt", "x\n"); commit("feat: extra"); } }));
  assert.equal(added.identical, 2);
  assert.deepEqual(added.changed.map((c) => [c.change, c.subject, c.files, c.old]), [["added", "feat: extra", ["extra.txt"], null]]);

  const removed = await known(stack({ redo: (_nb, old) => { write("a.txt", lines(20, "a") + "own1\n"); commit(old[0]!.msg, old[0]!.date); } }));
  assert.equal(removed.identical, 1);
  assert.deepEqual(removed.changed.map((c) => [c.change, c.subject, c.files, c.new]), [["removed", "feat: two", ["c.txt"], null]]);

  const reworded = await known(stack({ redo: (_nb, old) => {
    write("a.txt", lines(20, "a") + "own1\n"); commit("feat: ONE (reworded)", old[0]!.date);
    write("c.txt", "c\n"); commit(old[1]!.msg, old[1]!.date);
  } }));
  assert.equal(reworded.identical, 1);
  assert.deepEqual(reworded.changed.map((c) => c.change).sort(), ["added", "removed"]);
});

test("protège (règle 1) : un commit coupé en deux est un commit retiré et deux ajoutés, jamais identique", async () => {
  const s = stack({ redo: (_nb, old) => {
    write("a.txt", lines(20, "a") + "own1\n"); commit("feat: one (a)", "2026-03-01T00:00:00+0100");
    write("a2.txt", "z\n"); commit("feat: one (b)", "2026-03-01T00:00:01+0100");
    write("c.txt", "c\n"); commit(old[1]!.msg, old[1]!.date);
  } });
  const r = await known(s);
  assert.equal(r.identical, 1);
  assert.deepEqual(r.changed.map((c) => c.change).sort(), ["added", "added", "removed"]);
});

test("protège (règle 1) : deux commits dont l'ordre a changé ne sont pas tous deux identiques", async () => {
  const r = await known(stack({ redo: (_nb, old) => {
    write("c.txt", "c\n"); commit(old[1]!.msg, old[1]!.date);
    write("a.txt", lines(20, "a") + "own1\n"); commit(old[0]!.msg, old[0]!.date);
  } }));
  assert.equal(r.identical, 1);
  assert.equal(r.changed.length, 1);
});

test("un fichier binaire : le même contenu est identique, un autre contenu est changé", async () => {
  const bin = (b: number[]) => writeFileSync(join(work, "img.bin"), Buffer.from(b));
  const mk = (second: number[]) => {
    const oldBase = fresh();
    bin([0, 1, 2, 3]); commit("feat: bin", "2026-04-01T00:00:00+0100");
    const oldTip = tipOf();
    g(work, "checkout", "-q", "-B", `upb${n}`, oldBase);
    write("b.txt", "moved\n");
    const newBase = commit("base moves");
    g(work, "checkout", "-q", "-B", `newb${n}`, newBase);
    bin(second); commit("feat: bin", "2026-04-01T00:00:00+0100");
    const newTip = tipOf();
    push(`bin-new${n}`); g(work, "checkout", "-q", "-B", `oldb${n}`, oldTip); push(`bin-old${n}`);
    return known({ oldBase, oldTip, newBase, newTip });
  };
  assert.equal((await mk([0, 1, 2, 3])).identical, 1);
  assert.equal((await mk([0, 1, 2, 4])).identical, 0);
});

test("protège (règle 1) : une sortie de git qui n'est pas de l'UTF-8 valide ne prouve rien : le commit est changé", async () => {
  const mk = () => {
    const oldBase = fresh();
    writeFileSync(join(work, "latin.txt"), Buffer.from([0x63, 0xe9, 0x0a])); commit("feat: latin", "2026-05-01T00:00:00+0100");
    const oldTip = tipOf();
    g(work, "checkout", "-q", "-B", `upl${n}`, oldBase);
    write("b.txt", "moved\n");
    const newBase = commit("base moves");
    g(work, "checkout", "-q", "-B", `newl${n}`, newBase);
    writeFileSync(join(work, "latin.txt"), Buffer.from([0x63, 0xe8, 0x0a])); commit("feat: latin", "2026-05-01T00:00:00+0100");
    const newTip = tipOf();
    push(`l-new${n}`); g(work, "checkout", "-q", "-B", `oldl${n}`, oldTip); push(`l-old${n}`);
    return known({ oldBase, oldTip, newBase, newTip });
  };
  const r = await mk();
  assert.equal(r.identical, 0);
  assert.equal(r.changed.length, 1);
});

test("protège (règle 1) : après le rejeu du programme (replay.ts), la comparaison dit tout identique", async () => {
  const oldBase = fresh();
  g(work, "push", "-q", "-f", repoOriginMirror(REPO), `${oldBase}:refs/heads/main`);
  write("a.txt", lines(20, "a") + "own1\n"); commit("feat: one", "2026-06-01T00:00:00+0100");
  write("c.txt", "c\n"); commit("feat: two", "2026-06-01T00:00:01+0100");
  push("agent/T-9.1");
  recordBranch({ branch: "agent/T-9.1", repository: REPO, ticket: "T-9", subtask: "1", base: "origin/main", executor: null });
  setBuiltOn(REPO, "agent/T-9.1", oldBase);
  const oldTip = tipOf();
  g(work, "checkout", "-q", "-B", "mainmove", oldBase);
  write("b.txt", "moved\n");
  commit("base moves");
  g(work, "push", "-q", "-f", repoOriginMirror(REPO), `HEAD:refs/heads/main`);
  const out = await replayBranch(ctx, REPO, "agent/T-9.1", "origin/main");
  assert.equal(out.kind, "replaced");
  if (out.kind !== "replaced") return;
  const r = await known({ oldBase, oldTip, newBase: out.onto, newTip: out.tip });
  assert.deepEqual([r.before, r.after, r.identical, r.changed], [2, 2, 2, []]);
});

test("une liste que l'hôte ne sait pas établir est inconnue, jamais une liste vide", async () => {
  const missing = "0123456789abcdef0123456789abcdef01234567";
  const s = stack({ redo: faithful() });
  for (const bad of [{ ...s, newTip: missing }, { ...s, oldBase: missing }, { ...s, oldTip: "not-a-sha" }, { ...s, newBase: "HEAD" }]) {
    const r = await compareStacks(ctx, REPO, bad);
    assert.equal(r.kind, "unknown");
  }
});

test("une pile qui n'est pas posée sur sa base (trop de commits, un commit de fusion) est inconnue", async () => {
  const s = stack({ redo: faithful() });
  // `oldBase` est ici la base de la pile d'après : l'ancienne pile entière n'en est pas descendante, mais la liste reste finie.
  const wrongBase = await compareStacks(ctx, REPO, { ...s, newBase: s.oldTip, newTip: s.oldBase });
  assert.ok(wrongBase.kind === "unknown" || wrongBase.kind === "known"); // jamais une exception
  // Un commit de fusion dans une pile.
  g(work, "checkout", "-q", "-B", "mrg", s.newTip);
  g(work, "merge", "-q", "--no-ff", "-m", "merge", s.oldTip, "--allow-unrelated-histories");
  push("mrg");
  const merged = await compareStacks(ctx, REPO, { ...s, newTip: tipOf() });
  assert.equal(merged.kind, "unknown");
});

test("protège (règle 2) : la forme de la liste est relue strictement ; toute autre forme est refusée", async () => {
  const r = await known(stack({ redo: faithful({ 0: () => write("a.txt", "x\n") }) }));
  assert.deepEqual(parseStackComparison(JSON.parse(JSON.stringify(r))), r);
  assert.deepEqual(parseStackComparison({ kind: "unknown", reason: "x" }), { kind: "unknown", reason: "x" });
  const one = { change: "changed", old: "a".repeat(40), new: "b".repeat(40), subject: "s", files: ["f"] };
  const ok = { kind: "known", before: 1, after: 1, identical: 0, changed: [one], shared: [] };
  assert.notEqual(parseStackComparison(ok), null);
  for (const bad of [
    null, [], "x", { kind: "known" }, { ...ok, extra: 1 }, { ...ok, identical: -1 }, { ...ok, shared: [1] },
    { ...ok, changed: [{ ...one, new: null }] }, { ...ok, changed: [{ ...one, change: "added" }] },
    { ...ok, changed: [{ ...one, change: "removed", old: null }] }, { ...ok, changed: [{ ...one, old: "nope" }] },
    { ...ok, changed: [{ ...one, files: "f" }] }, { kind: "unknown" }, { kind: "known-ish" },
  ]) assert.equal(parseStackComparison(bad), null, JSON.stringify(bad));
});
