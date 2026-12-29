// T-220 : le verbe `replace` de l'hôte et l'épreuve unique « fusionnée ? » (replay.ts). Contrat entre l'hôte et l'orchestrateur (règle 2) :
// les trois valeurs et leur raison ne se rendent qu'à une demande qui les réclame (`proof`), un hôte annonce sa capacité, et l'ancienne
// forme reste celle d'une demande sans `proof` ; le replacement réel tient pour fusionné ce que la lecture dit fusionné, sans rejeu.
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
import { branchRecord, recordBranch, setBuiltOn } from "../src/services/git/branch-records.ts";
import { CONTROL, executorName, projectMembers, repoOriginMirror, repoTeamMirror } from "../src/services/project/project.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { MERGED_PROOF_CAPABILITY } from "../../shared/src/container-api/merged-proof.ts";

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
// Une pile de deux branches sur main ; `main` n'a rien d'elles.
function stack(): { main0: string; bottom: string; top: string } {
  const main0 = put("a.txt", "a\n", "base");
  g(work, "push", "-q", repoOriginMirror("web"), "main");
  g(work, "checkout", "-q", "-b", "bottom");
  const bottom = put("a.txt", "a2\n", "feat: bottom");
  g(work, "push", "-q", repoTeamMirror("web"), `HEAD:refs/heads/${BOTTOM}`);
  g(work, "checkout", "-q", "-b", "top");
  const top = put("c.txt", "c\n", "feat: top");
  g(work, "push", "-q", repoTeamMirror("web"), `HEAD:refs/heads/${TOP}`);
  recordBranch({ branch: BOTTOM, repository: "web", ticket: "T-9", subtask: "T-9.1", base: "origin/main", executor: null });
  recordBranch({ branch: TOP, repository: "web", ticket: "T-9", subtask: "T-9.2", base: BOTTOM, executor: null });
  setBuiltOn("web", BOTTOM, main0);
  setBuiltOn("web", TOP, bottom);
  g(work, "checkout", "-q", "main");
  return { main0, bottom, top };
}
const squashBottom = () => { g(work, "merge", "-q", "--squash", "bottom"); g(work, "commit", "-q", "-m", "feat: bottom (#1)"); put("later.txt", "x\n", "feat: main moves"); g(work, "push", "-q", "-f", repoOriginMirror("web"), "main"); };

test("the host announces the capability, in its status and in hello", async () => {
  const s = await call({ op: "status" }) as { capabilities: string[] };
  assert.ok(s.capabilities.includes(MERGED_PROOF_CAPABILITY));
  assert.ok((await declaredCapabilities()).includes(MERGED_PROOF_CAPABILITY));
});

test("`proof` renders the three values with their reason; a request without it gets the form it always had", async () => {
  stack();
  // Rien n'est fusionné : « non », l'ancienne forme dit « replaced » (un rejeu à blanc).
  const no = await replace({ check: true, proof: true });
  assert.deepEqual(no, { ok: true, kind: "not-merged", onto: no.onto, teamAhead: false });
  assert.equal((await replace({ check: true })).kind, "current");
  squashBottom();
  // Fusionnée par un squash après que main a bougé : sans objet, dans les deux formes.
  assert.equal((await replace({ check: true, proof: true })).kind, "no-object");
  assert.equal((await replace({ check: true })).kind, "no-object");
  // Pas prouvé : la branche du dessus n'a pas de fiche de sa base de départ ; « pas prouvé » n'est pas « non », et l'ancienne forme n'a rien de neuf.
  setBuiltOn("web", TOP, "0".repeat(40));
  const unproven = await replace({ check: true, proof: true }, TOP);
  assert.deepEqual([unproven.kind, unproven.reason], ["unproven", "no-start-base"]);
  assert.equal(typeof unproven.detail, "string");
  assert.ok(!["unproven", "not-merged"].includes(String((await replace({ check: true }, TOP)).kind)));
});

test("`proof` is a reading: it is refused without `check`, and only as `true`", () => {
  const parse = (r: Record<string, unknown>) => parseMissionRequest(JSON.stringify({ op: "replace", repository: "web", branch: TOP, base: "origin/main", ...r }), "control", []);
  assert.throws(() => parse({ proof: true }), /proof/);
  assert.throws(() => parse({ check: true, proof: "yes" }), /proof/);
  assert.doesNotThrow(() => parse({ check: true, proof: true }));
});

test("the real replacement holds for merged what the reading says merged: nothing is replayed, the branch does not move", async () => {
  stack();
  squashBottom();
  const before = teamTip(BOTTOM);
  const r = await replace();
  assert.equal(r.kind, "no-object");
  assert.equal(teamTip(BOTTOM), before);
});

test("the top of a stack is not merged because its bottom is, and replaced when its bottom is proven merged", async () => {
  const s = stack();
  squashBottom();
  assert.equal((await replace({ check: true, proof: true }, TOP, "origin/main")).kind, "not-merged");
  // Le bas est prouvé fusionné dans la branche par défaut : la suite se replace dessus, la fiche suit.
  const r = await replace({}, TOP, "origin/main");
  assert.equal(r.kind, "replaced");
  assert.equal(branchRecord("web", TOP)!.base, "origin/main");
  assert.notEqual(teamTip(TOP), s.top);
});

test("only the default branch proves a merged bottom: another origin branch that holds it does not move the base of the record", async () => {
  stack();
  squashBottom();
  g(work, "push", "-q", repoOriginMirror("web"), "main:refs/heads/release");
  const refused = await replace({}, TOP, "origin/release");
  assert.equal(refused.ok, false);
  assert.equal(branchRecord("web", TOP)!.base, BOTTOM);
});

test("a bottom that is not merged keeps its refusal, with the code the orchestrator waits on and the reason of the proof", async () => {
  stack();
  const refused = await replace({}, TOP, "origin/main");
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "base-not-merged");
  assert.match(String(refused.error), /not proven merged/);
});
