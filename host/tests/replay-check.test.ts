import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../shared/src/system/context.ts";
import { checkReplacement, type ReplacementQuery } from "../src/services/git/replay-check.ts";
import { repoTeamMirror } from "../src/services/project/project.ts";

// T-154 : ce que l'hôte vérifie à la fin d'une mission de replacement. Vrai git, vrais dépôts jetables : ce que le contrôle
// juge, ce sont des commits écrits par un agent, ce qui ne se prouve pas avec un faux (règle 1 : la frontière de l'agent).
const REPO = "r";
let root: string;
let work: string;
const saved = { mirrors: process.env.FORGE_MIRRORS };
const ctx = createContext();
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Dev One", GIT_AUTHOR_EMAIL: "dev@example.test", GIT_COMMITTER_NAME: "Bot", GIT_COMMITTER_EMAIL: "bot@example.test" };
const g = (...args: string[]): string => execFileSync("git", args, { cwd: work, env: ENV, encoding: "utf8" }).trim();
const write = (f: string, text: string) => { mkdirSync(join(work, f, ".."), { recursive: true }); writeFileSync(join(work, f), text); };
const commit = (msg: string, date = "2026-01-02T03:04:05+0100"): string => {
  g("add", "-A");
  g("commit", "-q", "--allow-empty", "-m", msg, "--date", date);
  return g("rev-parse", "HEAD");
};
let n = 0;
// Les objets d'un état vont dans le miroir des agents, comme la copie de l'hôte les y met.
const stage = (sha: string) => { g("push", "-q", "-f", repoTeamMirror(REPO), `${sha}:refs/forge/test/${n++}`); return sha; };
const start = (sha: string) => { g("checkout", "-q", "-B", `w${n++}`, sha); };

let root0: string; // la base d'avant
let base: string; // la base qui a avancé
const OWN = [
  { file: "a.txt", text: "a2\n", msg: "feat: first" },
  { file: "b.txt", text: "b2\n", msg: "feat: second" },
];
let oldTip: string;

before(() => {
  root = mkdtempSync(join(tmpdir(), "forge-replay-check-"));
  process.env.FORGE_MIRRORS = join(root, "mirrors");
  mkdirSync(process.env.FORGE_MIRRORS, { recursive: true });
  work = join(root, "work");
  mkdirSync(work);
  g("init", "-q", "-b", "main");
  g("config", "commit.gpgsign", "false");
  execFileSync("git", ["init", "-q", "--bare", repoTeamMirror(REPO)], { env: ENV });
  write("a.txt", "a\n");
  write("b.txt", "b\n");
  write("c.txt", "c\n");
  root0 = commit("base");
  for (const [i, o] of OWN.entries()) { write(o.file, o.text); commit(o.msg, `2026-01-0${i + 2}T03:04:05+0100`); }
  oldTip = stage(g("rev-parse", "HEAD"));
  // La base avance : sans conflit (c.txt), le commit d'avant sera rejoué sur elle.
  start(root0);
  write("c.txt", "c2\n");
  base = stage(commit("main moves"));
});
after(() => {
  if (saved.mirrors === undefined) delete process.env.FORGE_MIRRORS; else process.env.FORGE_MIRRORS = saved.mirrors;
  rmSync(root, { recursive: true, force: true });
});

const query = (candidate: string, over: Partial<ReplacementQuery> = {}): ReplacementQuery => ({
  repository: REPO, branch: "agent/T-1.1", candidate, onto: base, oldTip, builtOn: root0, topAllowed: true, ...over,
});
// Ce que l'agent rend : les commits d'avant posés sur la base (`git cherry-pick`), avec ce que `change` y fait.
function replay(change?: (step: number) => void, upTo = OWN.length): string {
  start(base);
  for (let i = 0; i < upTo; i++) {
    execFileSync("git", ["cherry-pick", "--no-commit", `${oldTip}~${OWN.length - 1 - i}`], { cwd: work, env: ENV });
    change?.(i);
    g("add", "-A");
    g("commit", "-q", "--allow-empty", "-C", `${oldTip}~${OWN.length - 1 - i}`);
  }
  return stage(g("rev-parse", "HEAD"));
}
const refused = (p: Promise<unknown>, fragment: RegExp) => assert.rejects(p, (e: Error) => fragment.test(e.message));

test("the same commits replayed, nothing else: checked, no commit on top", async () => {
  assert.deepEqual(await checkReplacement(ctx, query(replay())), { kind: "checked", replayed: 2, onTop: 0 });
});

test("a replayed commit that changes a file beyond its conflict is refused, with the file named", async () => {
  const tip = replay((i) => { if (i === 0) write("c.txt", "c2\nsneaked in\n"); });
  await refused(checkReplacement(ctx, query(tip)), /differs from the same commit replayed by the host in c\.txt.*had no conflict/);
});

test("a commit added inside a replayed commit, as a new file, is refused too", async () => {
  const tip = replay((i) => { if (i === 1) write("new.txt", "x\n"); });
  await refused(checkReplacement(ctx, query(tip)), /new\.txt/);
});

test("a commit on top is counted; it enters only on the top of the stack", async () => {
  const tip = replay();
  write("c.txt", "c3\n");
  const onTop = stage(commit("fix: adapt to the new contract"));
  assert.deepEqual(await checkReplacement(ctx, query(onTop)), { kind: "checked", replayed: 2, onTop: 1 });
  await refused(checkReplacement(ctx, query(onTop, { topAllowed: false, above: "agent/T-1.2" })), /agent\/T-1\.2 stands on this branch/);
  // Sans rien par-dessus, la même branche passe encore quand un autre est au-dessus.
  assert.deepEqual(await checkReplacement(ctx, query(tip, { topAllowed: false })), { kind: "checked", replayed: 2, onTop: 0 });
});

test("a commit of the earlier branch left out is refused, unless it became empty on its parent", async () => {
  const tip = replay(undefined, 1);
  await refused(checkReplacement(ctx, query(tip)), /is not in the replay/);
});

test("a merge commit never enters the branch", async () => {
  const tip = replay();
  g("checkout", "-q", "-B", `m${n++}`, base);
  write("side.txt", "s\n");
  commit("side");
  const side = g("rev-parse", "HEAD");
  g("checkout", "-q", "-B", `m${n++}`, tip);
  g("merge", "-q", "--no-ff", "-m", "Merge side", side);
  await refused(checkReplacement(ctx, query(stage(g("rev-parse", "HEAD")))), /merge commit entered/);
});

test("a branch that does not stand on the tip of its base is refused", async () => {
  start(root0);
  write("a.txt", "a2\n");
  await refused(checkReplacement(ctx, query(stage(commit("feat: first")))), /does not stand on the tip of its base/);
});

test("a conflict: only the files in conflict may differ from the host's own replay", async () => {
  // La base touche a.txt aussi : le premier commit d'avant (a.txt) entre en conflit.
  start(root0);
  write("a.txt", "a-from-main\n");
  const conflicting = stage(commit("main touches a"));
  const q = (candidate: string) => query(candidate, { onto: conflicting });
  const resolve = (extra?: () => void): string => {
    start(conflicting);
    for (let i = 0; i < OWN.length; i++) {
      try { execFileSync("git", ["cherry-pick", "--no-commit", `${oldTip}~${OWN.length - 1 - i}`], { cwd: work, env: ENV, stdio: "ignore" }); } catch { /* le conflit */ }
      if (i === 0) write("a.txt", "a-resolved\n");
      if (i === 0) extra?.();
      g("add", "-A");
      g("commit", "-q", "--allow-empty", "-C", `${oldTip}~${OWN.length - 1 - i}`);
    }
    return stage(g("rev-parse", "HEAD"));
  };
  assert.deepEqual(await checkReplacement(ctx, q(resolve())), { kind: "checked", replayed: 2, onTop: 0 });
  await refused(checkReplacement(ctx, q(resolve(() => write("c.txt", "touched while resolving\n")))), /c\.txt.*not among the files in conflict \(a\.txt\)/);
});

test("a branch the host cannot replay (no record of its base) is not compared, and says why; and says why", async () => {
  const tip = replay();
  const r = await checkReplacement(ctx, query(tip, { builtOn: null }));
  assert.equal(r.kind, "unchecked");
  assert.match((r as { why: string }).why, /no record of the base/);
});
