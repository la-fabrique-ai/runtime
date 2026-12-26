import { test, beforeEach, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../shared/src/system/context.ts";
import { branchRecord, recordBranch, setBuiltOn } from "../src/services/git/branch-records.ts";
import { alignBranches } from "../src/services/git/align.ts";
import { replayBranch } from "../src/services/git/replay.ts";
import { baseMerged, refuseReplace, stackStates } from "../src/container-api/missions.ts";
import { repoOriginMirror, repoTeamMirror } from "../src/services/project/project.ts";

// Real git, end to end (T-74, V1): a stack of two branches is delivered (re-signed commits: other ids, same trees,
// a signature header), aligned, the bottom is merged by a merge commit, and the rest is replaced: no conflict, no
// agent, and the branch stays one the team can ship again by ascendance.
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
  root = mkdtempSync(join(tmpdir(), "forge-signed-stack-"));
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

const commit = (file: string, text: string, msg: string): string => {
  writeFileSync(join(work, file), text);
  g(work, "add", "-A");
  g(work, "commit", "-q", "-m", msg);
  return g(work, "rev-parse", "HEAD");
};
// The delivery's commit: same tree, other id (another committer date), and a signature header as `git commit -S` writes.
let tick = 0;
const resign = (id: string, parent: string): string => {
  const msg = g(work, "log", "-1", "--format=%B", id);
  const raw = execFileSync("git", ["commit-tree", `${id}^{tree}`, "-p", parent, "-m", msg], {
    cwd: work, encoding: "utf8", env: { ...ENV, GIT_COMMITTER_DATE: `@${1800000000 + ++tick} +0000` } }).trim();
  const text = g(work, "cat-file", "commit", raw);
  const cut = text.indexOf("\n\n");
  const signed = `${text.slice(0, cut)}\ngpgsig -----BEGIN SSH SIGNATURE-----\n AAAA\n \n BBBB\n -----END SSH SIGNATURE-----${text.slice(cut)}\n`;
  return execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], { cwd: work, env: ENV, input: signed, encoding: "utf8" }).trim();
};
const pushTo = (dir: string, sha: string, branch: string) => g(work, "push", "-q", "-f", dir, `${sha}:refs/heads/${branch}`);

let w: { main: string; a: string[]; b: string[]; sa: string[]; sb: string[] };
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
  const b = [commit("b1.txt", "1\n", "feat: b1"), commit("b2.txt", "2\n", "feat: b2")];
  pushTo(origin(), main, "main");
  pushTo(team(), a[1]!, A);
  pushTo(team(), b[1]!, B);
  recordBranch({ branch: A, repository: REPO, ticket: "T-1", subtask: "T-1.1", base: "origin/main", executor: null });
  recordBranch({ branch: B, repository: REPO, ticket: "T-1", subtask: "T-1.2", base: A, executor: null });
  setBuiltOn(REPO, A, main);
  setBuiltOn(REPO, B, a[1]!);
  const sa = [resign(a[0]!, main)];
  sa.push(resign(a[1]!, sa[0]!));
  const sb = [resign(b[0]!, sa[1]!)];
  sb.push(resign(b[1]!, sb[0]!));
  pushTo(origin(), sa[1]!, A);
  pushTo(origin(), sb[1]!, B);
  w = { main, a, b, sa, sb };
});

const free = { held: new Set<string>(), defaultBranch: "main" };
const exact = () => [
  { branch: A, pairs: w.a.map((c, i) => [c, w.sa[i]!] as [string, string]) },
  { branch: B, pairs: w.b.map((c, i) => [c, w.sb[i]!] as [string, string]) },
];
// The bottom merged by a merge commit on the default branch, which also moved on (a commit of its own, after).
function mergeBottom(): string {
  g(work, "checkout", "-q", "-B", "m", w.main);
  const other = commit("o.txt", "o\n", "feat: elsewhere");
  g(work, "merge", "-q", "--no-ff", "-m", "Merge a", w.sa[1]!);
  pushTo(origin(), g(work, "rev-parse", "HEAD"), "main");
  void other;
  return g(work, "rev-parse", "HEAD");
}

test("V1: a delivered, aligned stack whose bottom is merged by a merge commit: the rest is replaced without conflict or agent, and its commits keep their order", async () => {
  assert.equal((await alignBranches(ctx, REPO, exact(), free)).kind, "aligned");
  const merged = mergeBottom();
  // The control puts the top on the default branch now; its record still names the bottom.
  assert.equal(branchRecord(REPO, B)!.base, A);
  assert.equal(await baseMerged(ctx, REPO, branchRecord(REPO, B)!, "origin/main", "main"), true);
  assert.doesNotThrow(() => refuseReplace({ repository: REPO, branch: B, base: "origin/main" }, [], { base: "origin/main" }));
  // The bottom has nothing to replace (its tip is in the default branch): not stale, not for an agent.
  const states = await stackStates(ctx, [
    { repository: REPO, branch: A, base: "origin/main" }, { repository: REPO, branch: B, base: "origin/main", top: B },
  ] as Parameters<typeof stackStates>[1]);
  assert.equal(states[0]!.current, true);
  // The top is replayed: the signature header is dropped, the merged commits are not played again.
  const r = await replayBranch(ctx, REPO, B, "origin/main");
  assert.equal(r.kind, "replaced");
  assert.equal((r as { commits: number }).commits, 2);
  const tip = bare(team(), "rev-parse", `refs/heads/${B}`);
  assert.equal(bare(team(), "rev-list", "--count", `${merged}..${tip}`), "2");
  assert.deepEqual(bare(team(), "ls-tree", "--name-only", tip).split("\n"), ["a1.txt", "a2.txt", "b1.txt", "b2.txt", "m.txt", "o.txt"]);
  assert.equal(bare(team(), "cat-file", "commit", tip).includes("gpgsig"), false);
});

test("a branch whose tip is in its base is merged: nothing is replaced and no agent is asked for, whatever its record says", async () => {
  await alignBranches(ctx, REPO, exact(), free);
  mergeBottom();
  setBuiltOn(REPO, A, "0".repeat(40)); // a record that points nowhere
  const r = await replayBranch(ctx, REPO, A, "origin/main");
  assert.equal(r.kind, "no-object");
  assert.equal(bare(team(), "rev-parse", `refs/heads/${A}`), w.sa[1]);
});

test("a base that is not merged stays refused: the record's base is only moved on proof of ascendance", async () => {
  await alignBranches(ctx, REPO, exact(), free);
  // Nothing merged: the default branch does not hold the bottom.
  assert.equal(await baseMerged(ctx, REPO, branchRecord(REPO, B)!, "origin/main", "main"), false);
  // An unsigned base (not aligned) is not in the origin mirror: no proof, the refusal stands.
  assert.equal(await baseMerged(ctx, REPO, { base: A, builtOn: w.a[1]! }, "origin/main", "main"), false);
  assert.throws(() => refuseReplace({ repository: REPO, branch: B, base: "origin/main" }, [], { base: A }), /its base is/);
});

test("only the default branch proves a merged base: another origin branch that holds the bottom does not move the record's base", async () => {
  await alignBranches(ctx, REPO, exact(), free);
  mergeBottom();
  pushTo(origin(), w.sa[1]!, "release");
  assert.equal(await baseMerged(ctx, REPO, branchRecord(REPO, B)!, "origin/release", "main"), false);
  assert.equal(await baseMerged(ctx, REPO, branchRecord(REPO, B)!, "origin/main", null), false);
  assert.equal(await baseMerged(ctx, REPO, branchRecord(REPO, B)!, "origin/main", "main"), true);
});
