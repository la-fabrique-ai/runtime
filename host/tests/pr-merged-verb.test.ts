// T-239 : l'hôte refait les deux contrôles d'une pull request fusionnée dans ses miroirs (pr-merged.ts), par le verbe `replace` avec `check`
// et `pr`, annoncé par `replace.pr-merged`. Protège : un squash après lequel `main` change une ligne de la branche est fusionné (le bug de
// T-219) alors que l'épreuve par l'arbre n'y arrive plus ; une autre base n'est pas dite fusionnée ; un commit de fusion absent est « pas
// prouvé » (après un rafraîchissement, une seule fois) ; un identifiant hostile est refusé avant tout appel à git ; le travail de l'équipe
// au-delà de la fusion est dit (nombre, identifiants courts), pas jeté ; `linked` ne laisse jamais l'arbre dire « non » ni « conflit ».
// Vrai git (dépôts jetables), faux incus.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../shared/src/system/context.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { Journal } from "../src/container-api/journal.ts";
import { handleMission, parseMissionRequest, type ApiDeps } from "../src/container-api/missions.ts";
import { recordBranch, setBuiltOn } from "../src/services/git/branch-records.ts";
import { CONTROL, executorName, projectMembers, repoOriginMirror, repoTeamMirror } from "../src/services/project/project.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { PR_MERGED_CAPABILITY } from "../../shared/src/container-api/merged-proof.ts";
import { provePullRequest } from "../src/services/git/pr-merged.ts";

const cfg = parseConfig("/c.json", {
  limits: { memory: "64MiB" },
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/tickets" } },
});
const control = projectMembers(cfg.project!).find((m) => m.name === CONTROL)!;
const BOTTOM = "agent/T-9.1";
const TOP = "agent/T-9.2";
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Dev", GIT_AUTHOR_EMAIL: "dev@example.test", GIT_COMMITTER_NAME: "Bot", GIT_COMMITTER_EMAIL: "bot@example.test" };
const g = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8" }).trim();

let home: string;
let work: string;
let d: ApiDeps;
const call = (req: Record<string, unknown>) => handleMission(d, control, JSON.stringify(req)) as Promise<Record<string, unknown>>;
const replace = (extra: Record<string, unknown> = {}, branch = BOTTOM, base = "origin/main") => call({ op: "replace", repository: "web", branch, base, ...extra });
const teamTip = (branch: string) => g("/", `--git-dir=${repoTeamMirror("web")}`, "rev-parse", `refs/heads/${branch}`);

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-merged-proof-verb-"));
  process.env.FORGE_HOME = home;
  process.env.XDG_DATA_HOME = join(home, "data");
  process.env.FORGE_MIRRORS = join(home, "mirrors");
  mkdirSync(join(home, "mirrors"), { recursive: true });
  const fake = FakeIncus.withRuntime();
  for (const name of [CONTROL, executorName(1)]) fake.addInstance("agent-forge", name, { status: "Running" });
  // Le faux incus pour tout ce qui n'est pas git ; git, lui, est le vrai.
  const incus = fakeContext({ incus: fake });
  const real = createContext();
  const ctx = { ...incus, exec: (argv: string[], opts?: Parameters<typeof real.exec>[1]) => (argv[0] === "git" ? real.exec(argv, opts) : incus.exec(argv, opts)) } as typeof incus;
  d = { ctx, cfg, journal: Journal.open(join(home, "api", "journal.jsonl")), secrets: [], now: () => new Date("2026-12-29T10:00:00Z"), hostMemory: 2 ** 40 };
  g("/", "init", "-q", "--bare", "-b", "main", repoOriginMirror("web"));
  g("/", "init", "-q", "--bare", repoTeamMirror("web"));
  work = join(home, "work");
  mkdirSync(work);
  g(work, "init", "-q", "-b", "main");
  g(work, "config", "commit.gpgsign", "false");
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const k of ["FORGE_HOME", "XDG_DATA_HOME", "FORGE_MIRRORS"]) delete process.env[k];
});


const put = (f: string, t: string, msg: string) => { writeFileSync(join(work, f), t); g(work, "add", "-A"); g(work, "commit", "-q", "-m", msg); return g(work, "rev-parse", "HEAD"); };
// Une branche sur main ; `main` n'a rien d'elle. `bottom` est le sommet de la pull request.
function setup(): { bottom: string } {
  const main0 = put("a.txt", "a\n", "base");
  g(work, "push", "-q", repoOriginMirror("web"), "main");
  g(work, "checkout", "-q", "-b", "bottom");
  const bottom = put("a.txt", "a2\n", "feat: bottom");
  g(work, "push", "-q", repoTeamMirror("web"), `HEAD:refs/heads/${BOTTOM}`);
  recordBranch({ branch: BOTTOM, repository: "web", ticket: "T-9", subtask: "T-9.1", base: "origin/main", executor: null });
  setBuiltOn("web", BOTTOM, main0);
  g(work, "checkout", "-q", "main");
  return { bottom };
}
// Le squash de GitHub, puis `main` change la ligne que la branche avait changée : la fusion d'essai entre en conflit.
function squashThenMainMoves(): string {
  g(work, "merge", "-q", "--squash", "bottom");
  g(work, "commit", "-q", "-m", "feat: bottom (#1)");
  const merge = g(work, "rev-parse", "HEAD");
  put("a.txt", "a3\n", "feat: main changes the same line");
  g(work, "push", "-q", "-f", repoOriginMirror("web"), "main");
  return merge;
}
const pr = (merge: string, tip: string, base = "main") => ({ pr: { base, merge, tip } });

test("the host announces the capability, in its status and in hello", async () => {
  assert.ok(((await call({ op: "status" })) as { capabilities: string[] }).capabilities.includes(PR_MERGED_CAPABILITY));
  assert.ok((await declaredCapabilities()).includes(PR_MERGED_CAPABILITY));
});

test("a squash after which main changes a line of the branch is merged by the pull request, where the tree proof cannot say; `linked` never says no", async () => {
  const { bottom } = setup();
  const merge = squashThenMainMoves();
  const r = await replace({ check: true, ...pr(merge, bottom) });
  assert.deepEqual([r.kind, r.leftover], ["pr-merged", { count: 0, ids: [] }]);
  // L'épreuve par l'arbre, elle, entre en conflit : « pas prouvé » ; avec un lien connu, elle dit que la pull request n'est pas lue.
  assert.deepEqual([(await replace({ check: true, proof: true })).kind, (await replace({ check: true, proof: true })).reason], ["unproven", "conflict"]);
  const linked = await replace({ check: true, proof: true, linked: true });
  assert.deepEqual([linked.kind, linked.reason], ["unproven", "pr-not-read"]);
});

test("`linked` still lets the tree say merged, and turns a plain no into unproven", async () => {
  const { bottom } = setup();
  assert.deepEqual((await replace({ check: true, proof: true, linked: true })).reason, "pr-not-read");
  g(work, "merge", "-q", "--squash", "bottom");
  g(work, "commit", "-q", "-m", "feat: bottom (#1)");
  g(work, "push", "-q", repoOriginMirror("web"), "main");
  assert.equal((await replace({ check: true, proof: true, linked: true })).kind, "no-object");
  assert.ok(bottom);
});

test("a pull request merged into another branch than the base of the ticket is not said merged, and says which", async () => {
  const { bottom } = setup();
  const merge = squashThenMainMoves();
  const r = await replace({ check: true, ...pr(merge, bottom, "release") });
  assert.deepEqual(r, { ok: true, kind: "pr-other-base", base: "release", onto: "main" });
});

test("work the team has beyond the tip of the pull request is merged and said: how many, which (short ids), never a message", async () => {
  const { bottom } = setup();
  const merge = squashThenMainMoves();
  g(work, "checkout", "-q", "bottom");
  const one = put("b.txt", "1\n", "feat: SECRET message one");
  const two = put("b.txt", "2\n", "feat: SECRET message two");
  g(work, "push", "-q", repoTeamMirror("web"), `HEAD:refs/heads/${BOTTOM}`);
  const r = await replace({ check: true, ...pr(merge, bottom) });
  assert.equal(r.kind, "pr-merged");
  const left = r.leftover as { count: number; ids: string[] };
  assert.equal(left.count, 2);
  assert.deepEqual([...left.ids].sort(), [one, two].map((s) => s.slice(0, 12)).sort());
  assert.ok(!JSON.stringify(r).includes("SECRET"));
});

test("a tip of the pull request that the team mirror does not have is unproven, not refused", async () => {
  setup();
  const merge = squashThenMainMoves();
  const r = await replace({ check: true, ...pr(merge, "1".repeat(40)) });
  assert.deepEqual([r.kind, r.reason], ["unproven", "pr-tip-not-in-mirror"]);
});

test("a merge commit the origin mirror lacks is unproven after one refresh and one reading; when the refresh brings it, it is merged", async () => {
  const { bottom } = setup();
  const merge = squashThenMainMoves();
  const absent = "2".repeat(40);
  const r = await replace({ check: true, ...pr(absent, bottom) });
  assert.deepEqual([r.kind, r.reason], ["unproven", "merge-not-in-mirror"]);
  // Un miroir en retard : le commit n'y entre qu'au rafraîchissement, appelé une fois.
  g("/", `--git-dir=${repoOriginMirror("web")}`, "update-ref", "-d", "refs/heads/main");
  g(work, "branch", "-f", "late", "main");
  let refreshed = 0;
  const mirrors = { team: repoTeamMirror("web"), origin: repoOriginMirror("web") };
  g("/", `--git-dir=${mirrors.origin}`, "symbolic-ref", "HEAD", "refs/heads/late");
  g(work, "push", "-q", mirrors.origin, "late:refs/heads/late");
  const proved = await provePullRequest(d.ctx, mirrors, { branch: BOTTOM, base: "main", prBase: "main", merge, tip: bottom }, {
    refresh: async () => { refreshed++; g(work, "push", "-q", mirrors.origin, "main:refs/heads/main"); },
  });
  assert.equal(refreshed, 1);
  assert.equal(proved.kind, "pr-merged");
});

test("a hostile or malformed report is refused before any call to git", async () => {
  const parse = (r: Record<string, unknown>) => parseMissionRequest(JSON.stringify({ op: "replace", repository: "web", branch: BOTTOM, base: "origin/main", check: true, ...r }), "control", []);
  const ok = "a".repeat(40);
  assert.doesNotThrow(() => parse({ pr: { base: "main", merge: ok, tip: "b".repeat(64) } }));
  for (const bad of [
    { base: "main", merge: "--upload-pack=touch /tmp/x", tip: ok }, { base: "main", merge: ok, tip: "HEAD" }, { base: "main", merge: ok.toUpperCase(), tip: ok },
    { base: "--evil", merge: ok, tip: ok }, { base: "main", merge: ok, tip: ok, extra: 1 }, { base: "main", merge: ok },
  ]) assert.throws(() => parse({ pr: bad }));
  assert.throws(() => parse({ pr: { base: "main", merge: ok, tip: ok }, check: undefined }), /check/);
  assert.throws(() => parse({ pr: { base: "main", merge: ok, tip: ok }, proof: true }), /pr/);
  assert.throws(() => parseMissionRequest(JSON.stringify({ op: "replace", repository: "web", branch: BOTTOM, base: BOTTOM.replace("T-9.1", "T-9.2"), check: true, pr: { base: "main", merge: ok, tip: ok } }), "control", []), /origin/);
  assert.throws(() => parse({ linked: true }), /proof/);
  // Et la fonction elle-même ne lance pas git pour un identifiant qui n'en est pas un.
  const calls: string[][] = [];
  const spy = { ...d.ctx, exec: (argv: string[], o?: never) => { calls.push(argv); return d.ctx.exec(argv, o); } } as typeof d.ctx;
  const m = { team: repoTeamMirror("web"), origin: repoOriginMirror("web") };
  for (const q of [{ merge: "-x", tip: ok, base: "main" }, { merge: ok, tip: "--all", base: "main" }, { merge: ok, tip: ok, base: "-main" }]) {
    const r = await provePullRequest(spy, m, { branch: BOTTOM, prBase: q.base, ...q });
    assert.equal(r.kind, "unproven");
  }
  assert.deepEqual(calls, []);
});
