import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../shared/src/system/context.ts";
import { refuseReplace } from "../src/container-api/missions.ts";
import { recordBranch, branchRecord, setBuiltOn } from "../src/services/git/branch-records.ts";
import { proveBranchMerged, replayBranch } from "../src/services/git/replay.ts";
import { repoOriginMirror, repoTeamMirror } from "../src/services/project/project.ts";

// T-65, la machine à états du socle de `replace` : une suite posée sur la branche du bas ne se replace sur
// `origin/<b>` qu'une fois le bas fusionné (par commit de fusion ou par écrasement) ; un socle faux reste refusé,
// et le refus ne touche à rien. Vrai git, dépôts jetables.
let root: string;
const saved = { mirrors: process.env.FORGE_MIRRORS, data: process.env.XDG_DATA_HOME };
const ctx = createContext();
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Dev One", GIT_AUTHOR_EMAIL: "dev@example.test", GIT_COMMITTER_NAME: "Bot", GIT_COMMITTER_EMAIL: "bot@example.test" };
const g = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8" }).trim();
const bare = (dir: string, ...args: string[]): string => g("/", `--git-dir=${dir}`, ...args);

before(() => {
  root = mkdtempSync(join(tmpdir(), "forge-socle-"));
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

// Une pile de deux branches sur `main` : `agent/T-9.1` (bas, change a.txt) et `agent/T-9.2` (suite, change c.txt),
// dans le miroir des agents, fiches posées comme `assign` les écrit. Rien n'est fusionné.
function stack(repo: string) {
  const work = join(root, `work-${repo}`);
  mkdirSync(work);
  g(work, "init", "-q", "-b", "main");
  g(work, "config", "commit.gpgsign", "false");
  g("/", "init", "-q", "--bare", repoOriginMirror(repo));
  g("/", "init", "-q", "--bare", repoTeamMirror(repo));
  const put = (f: string, t: string, msg: string) => { writeFileSync(join(work, f), t); g(work, "add", "-A"); g(work, "commit", "-q", "-m", msg); };
  put("a.txt", "a\n", "base");
  g(work, "push", "-q", repoOriginMirror(repo), "main");
  const main1 = g(work, "rev-parse", "HEAD");
  g(work, "checkout", "-q", "-b", "bottom");
  put("a.txt", "a2\n", "feat: bottom");
  const bottom = g(work, "rev-parse", "HEAD");
  g(work, "push", "-q", repoTeamMirror(repo), "HEAD:refs/heads/agent/T-9.1");
  g(work, "checkout", "-q", "-b", "top");
  put("c.txt", "c\n", "feat: top");
  g(work, "push", "-q", repoTeamMirror(repo), "HEAD:refs/heads/agent/T-9.2");
  const top = g(work, "rev-parse", "HEAD");
  recordBranch({ branch: "agent/T-9.1", repository: repo, ticket: "T-9", subtask: "T-9.1", base: "origin/main", executor: null });
  recordBranch({ branch: "agent/T-9.2", repository: repo, ticket: "T-9", subtask: "T-9.2", base: "agent/T-9.1", executor: null });
  setBuiltOn(repo, "agent/T-9.1", main1);
  setBuiltOn(repo, "agent/T-9.2", bottom);
  g(work, "checkout", "-q", "main");
  return { work, main1, top, put };
}
const publishMain = (work: string, repo: string) => g(work, "push", "-q", "-f", repoOriginMirror(repo), "HEAD:refs/heads/main");
const request = (repo: string, base = "origin/main") => ({ repository: repo, branch: "agent/T-9.2", base });

// La séquence de l'hôte : la preuve, le refus, puis le replacement.
async function replace(repo: string, base = "origin/main") {
  const record = branchRecord(repo, "agent/T-9.2");
  const merged = record !== null && record.base !== base ? (await proveBranchMerged(ctx, repo, record.base, base)).kind === "merged" : false;
  refuseReplace(request(repo, base), [], record, merged);
  return replayBranch(ctx, repo, "agent/T-9.2", base);
}

test("bottom merged by a merge commit: the stack is replaced on main", async () => {
  const s = stack("merge");
  g(s.work, "merge", "-q", "--no-ff", "-m", "Merge pull request", "bottom");
  publishMain(s.work, "merge");
  const r = await replace("merge");
  assert.equal(r.kind, "replaced");
  assert.equal(bare(repoTeamMirror("merge"), "rev-parse", "refs/heads/agent/T-9.2~1"), g(s.work, "rev-parse", "main"));
});

test("bottom merged by a squash: the stack is replaced on main", async () => {
  const s = stack("squash");
  g(s.work, "merge", "-q", "--squash", "bottom");
  g(s.work, "commit", "-q", "-m", "feat: bottom (#1)");
  publishMain(s.work, "squash");
  const r = await replace("squash");
  assert.equal(r.kind, "replaced");
  assert.equal(bare(repoTeamMirror("squash"), "rev-parse", "refs/heads/agent/T-9.2~1"), g(s.work, "rev-parse", "main"));
});

test("a false base stays refused, and nothing moves", async () => {
  const s = stack("false");
  const team = repoTeamMirror("false");
  const before = bare(team, "show-ref");
  const noted = branchRecord("false", "agent/T-9.2");
  // Le bas n'est pas fusionné : `main` n'a pas ses changements.
  await assert.rejects(replace("false"), /its base is agent\/T-9\.1, not origin\/main/);
  // Une base qui n'est pas la pointe de pile : une autre branche d'équipe, un `origin/<b>` absent.
  await assert.rejects(replace("false", "agent/T-0.9"), /its base is agent\/T-9\.1, not agent\/T-0\.9/);
  await assert.rejects(replace("false", "origin/nope"), /its base is agent\/T-9\.1, not origin\/nope/);
  // Même un `main` qui change autre chose : un conflit avec le bas n'est pas une fusion.
  s.put("a.txt", "other\n", "main moves");
  publishMain(s.work, "false");
  await assert.rejects(replace("false"), /its base is agent\/T-9\.1/);
  assert.equal(bare(team, "show-ref"), before);
  assert.deepEqual(branchRecord("false", "agent/T-9.2"), noted);
});

test("the proof of a bottom: only a stack branch noted against origin/<b>", async () => {
  const s = stack("only");
  g(s.work, "merge", "-q", "--no-ff", "-m", "m", "bottom");
  publishMain(s.work, "only");
  const kind = async (noted: string, base: string) => (await proveBranchMerged(ctx, "only", noted, base)).kind;
  assert.equal(await kind("agent/T-9.1", "origin/main"), "merged");
  // Aucune branche d'équipe de ce nom, ou une base qui n'est pas dans le miroir d'origine : jamais fusionnée.
  assert.notEqual(await kind("origin/main", "origin/main"), "merged");
  assert.notEqual(await kind("agent/T-0.9", "origin/main"), "merged");
});
