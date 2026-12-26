// La vérification de CI de l'hôte (T-127.2) : la commande ne vient que du réglage du projet, elle ne tourne que dans un
// exécuteur libre, sous l'utilisateur de l'agent ; le résultat (vert, rouge, non vérifié) vient du code de sortie
// et se range sur l'hôte ; temps dépassé et panne ne sont jamais rouges (règles 1, 2 et 3).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type FakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { Journal } from "../src/container-api/journal.ts";
import { handleMission, MISSION_KEY, type ApiDeps } from "../src/container-api/missions.ts";
import { ciIdle, CI_KEY } from "../src/container-api/ci-run.ts";
import { CONTROL, executorName, projectMembers } from "../src/services/project/project.ts";
import { parseCiState, type CiState } from "../../shared/src/container-api/ci.ts";

const cfg = parseConfig("/c.json", {
  limits: { memory: "64MiB" },
  project: {
    repositories: { web: { repo: "o/web", ci: { command: "pnpm test", timeoutSeconds: 600 } }, api: { repo: "o/api" } },
    executors: { count: 2 }, tickets: { base: "~/tickets" },
  },
});
const E1 = executorName(1);
const E2 = executorName(2);
const member = (name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;
const TIP = "a".repeat(40);

let home: string;
let fake: FakeIncus;
let ctx: FakeContext;
let d: ApiDeps;
// Le commit que les miroirs rendent par branche, et ce que le script de la commande rend (une réponse par lancement).
let tips: Record<string, string>;
let runs: ((nonce: string) => { code?: number; stdout: string; timedOut?: boolean })[];
let wrapped: string[];

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-ci-run-"));
  process.env.FORGE_HOME = home;
  process.env.XDG_DATA_HOME = join(home, "data");
  process.env.FORGE_MIRRORS = join(home, "mirrors");
  mkdirSync(join(home, "mirrors"), { recursive: true });
  fake = FakeIncus.withRuntime();
  for (const name of [CONTROL, E1, E2]) fake.addInstance("agent-forge", name, { status: "Running" });
  tips = { "refs/heads/agent/T-1.1": TIP, "refs/heads/main": "b".repeat(40) };
  runs = [];
  wrapped = [];
  const own = fakeContext({ incus: fake });
  const inner = own.exec;
  own.exec = async (argv, opts) => {
    const text = argv.join(" ");
    const rev = /--git-dir=\S+ rev-parse --verify --quiet (\S+)/.exec(text);
    if (rev !== null) { own.calls.push(argv); const t = tips[rev[1]!]; return t === undefined ? { code: 1, stdout: "", stderr: "" } : { code: 0, stdout: `${t}\n`, stderr: "" }; }
    const remote = /refs\/remotes\/(?:team|origin)\/(\S+)/.exec(text);
    if (argv[0] === "incus" && remote !== null) { own.calls.push(argv); return { code: 0, stdout: `${tips[`refs/heads/${remote[1]}`]}\n`, stderr: "" }; }
    if (argv[0] === "incus" && text.includes("-- su - aiuser -c bash -c")) {
      own.calls.push(argv);
      wrapped.push(text);
      const nonce = /forge-ci-[0-9a-f]{24}/.exec(text)![0];
      const run = runs.shift();
      const r: { code?: number; stdout: string; timedOut?: boolean } = run === undefined ? { code: 1, stdout: "" } : run(nonce);
      return { code: r.code ?? 0, stdout: r.stdout, stderr: "", ...(r.timedOut ? { timedOut: true } : {}) };
    }
    if (text.includes("index.lock")) { own.calls.push(argv); return { code: 0, stdout: "[]", stderr: "" }; }
    if (text.includes("comm=")) { own.calls.push(argv); return { code: 0, stdout: "bash\n", stderr: "" }; }
    if (argv[0] === "incus" && (text.includes("fetch") || text.includes("worktree") || text.includes("rm -rf"))) { own.calls.push(argv); return { code: 0, stdout: "", stderr: "" }; }
    return inner(argv, opts);
  };
  ctx = own;
  d = { ctx, cfg, journal: Journal.open(join(home, "api", "journal.jsonl")), secrets: ["tok-123"], now: () => new Date("2026-12-22T10:00:00Z"), hostMemory: 2 ** 40 };
});
afterEach(async () => {
  await ciIdle();
  rmSync(home, { recursive: true, force: true });
  for (const k of ["FORGE_HOME", "XDG_DATA_HOME", "FORGE_MIRRORS"]) delete process.env[k];
});

const call = (caller: string, req: Record<string, unknown>) => handleMission(d, member(caller), JSON.stringify(req));
const run = (extra: Record<string, unknown> = {}) => call(CONTROL, { op: "ci-run", to: E1, repository: "web", branch: "agent/T-1.1", ...extra });
const result = async (branch = "agent/T-1.1"): Promise<CiState> => {
  const r = await call(CONTROL, { op: "ci-result", repository: "web", branch }) as { ok: boolean; ci: unknown };
  assert.equal(r.ok, true);
  const s = parseCiState(r.ci);
  assert.notEqual(s, null);
  return s!;
};
const sentinel = (code: number, seconds = 5) => (nonce: string) => ({ code, stdout: `some output\n${nonce} ${code} ${seconds}\n` });
const finish = async () => { await ciIdle(); return result(); };
const keys = (name: string) => fake.instances.get("agent-forge")!.get(name)!.config;

test("the exit code decides: 0 is green, another code is red with the cleaned end of the output", async () => {
  runs.push(sentinel(0));
  assert.deepEqual((await run() as unknown as { ci: CiState }).ci, { state: "running" });
  let s = await finish();
  assert.equal(s.state === "done" && s.result.outcome, "green");
  assert.equal(s.state === "done" && s.result.output, "");
  assert.equal(s.state === "done" && s.result.tip, TIP);

  tips["refs/heads/agent/T-1.1"] = "c".repeat(40);
  runs.push((nonce) => ({ code: 2, stdout: `\u001b[31mFAIL\u001b[0m token tok-123\n${nonce} 2 7\n` }));
  await run();
  s = await finish();
  assert.ok(s.state === "done");
  assert.equal(s.result.outcome, "red");
  assert.equal(s.result.exitCode, 2);
  assert.equal(s.result.output, "FAIL token [removed]");
});

test("the command comes from the project setting only, and runs in the executor as the agent, never on the host", async () => {
  runs.push(sentinel(0));
  assert.equal(((await run({ command: "rm -rf /" })) as { ok: boolean }).ok, false);
  assert.equal(wrapped.length, 0);
  await run();
  await ciIdle();
  assert.equal(wrapped.length, 1);
  assert.match(wrapped[0]!, /^incus --project agent-forge exec agent-executor-1 -- su - aiuser -c /);
  assert.match(wrapped[0]!, /'pnpm test' '20000' 'forge-ci-/);
  assert.match(wrapped[0]!, /'600'/);
  assert.ok(!ctx.calls.some((c) => c[0] === "sh" || c[0] === "bash" || c.join(" ").includes("pnpm test") && c[0] !== "incus"));
  // Un exécuteur n'a pas ce verbe.
  assert.deepEqual(await call(E1, { op: "ci-run", to: E1, repository: "web", branch: "agent/T-1.1" }), { ok: false, error: "ci-run is not a verb of the executor container" });
});

test("a timeout is never red: the time reached with 124 or 137 is unverified; a command that returns 124 on its own is red", async () => {
  runs.push(sentinel(124, 600));
  await run();
  let s = await finish();
  assert.ok(s.state === "done");
  assert.equal(s.result.outcome, "unverified");
  assert.equal(s.result.reason, "timeout");
  assert.equal(s.result.exitCode, null);

  tips["refs/heads/agent/T-1.1"] = "c".repeat(40);
  runs.push(sentinel(124, 2));
  await run();
  s = await finish();
  assert.equal(s.state === "done" && s.result.outcome, "red");

  tips["refs/heads/agent/T-1.1"] = "d".repeat(40);
  runs.push(() => ({ stdout: "", timedOut: true, code: 1 }));
  await run();
  s = await finish();
  assert.equal(s.state === "done" && s.result.reason, "timeout");
});

test("a breakdown is retried once, then unverified, never red; a retry that works is the result", async () => {
  // Pas de ligne finale : l'appel a échoué avant la commande.
  runs.push(() => ({ code: 1, stdout: "Error: instance is not running\n" }), () => ({ code: 1, stdout: "" }));
  await run();
  let s = await finish();
  assert.ok(s.state === "done");
  assert.equal(s.result.outcome, "unverified");
  assert.equal(s.result.reason, "breakdown");
  assert.equal(wrapped.length, 2);

  tips["refs/heads/agent/T-1.1"] = "c".repeat(40);
  runs.push(() => ({ code: 1, stdout: "" }), sentinel(0));
  await run();
  s = await finish();
  assert.equal(s.state === "done" && s.result.outcome, "green");
});

test("a branch that kills the script and writes the closing line itself does not make a green: the call's own exit code must agree", async () => {
  runs.push((nonce) => ({ code: 143, stdout: `\n${nonce} 0 1\n` }), (nonce) => ({ code: 143, stdout: `\n${nonce} 0 1\n` }));
  await run();
  const s = await finish();
  assert.ok(s.state === "done");
  assert.equal(s.result.outcome, "unverified");
  assert.equal(s.result.reason, "breakdown");
});

test("a result is kept on the host: asking again does not run again, a new commit does; the base keeps its own", async () => {
  runs.push(sentinel(0));
  await run();
  await finish();
  const again = await run() as unknown as { ci: CiState };
  assert.equal(again.ci.state, "done");
  assert.equal(wrapped.length, 1);
  // La base est une branche comme une autre, sur le miroir d'origine : son résultat reste pour le ticket suivant.
  runs.push(sentinel(1));
  await call(CONTROL, { op: "ci-run", to: E2, repository: "web", branch: "origin/main" });
  await ciIdle();
  const base = await result("origin/main");
  assert.equal(base.state === "done" && base.result.outcome, "red");
  assert.equal(base.state === "done" && base.result.tip, "b".repeat(40));
  assert.equal(((await call(CONTROL, { op: "ci-run", to: E2, repository: "web", branch: "origin/main" })) as unknown as { ci: CiState }).ci.state, "done");
  assert.equal(wrapped.length, 2);
});

test("a stored result is never one a clone wrote: the file is on the host, and a damaged file gives no result", async () => {
  runs.push(sentinel(0));
  await run();
  await finish();
  const file = [join(home, "data", "agent-forge", "api"), join(home, "data", "api")].map((p) => join(p, "ci-results.json")).find(existsSync);
  assert.ok(file !== undefined, "ci-results.json is under the host's API data folder");
  assert.match(readFileSync(file, "utf8"), /"outcome":"green"/);
  rmSync(file);
  assert.equal((await result()).state, "none");
});

test("refused without a ci setting, for a branch that is not in the mirror, or for an executor that is not free", async () => {
  const noCi = await call(CONTROL, { op: "ci-run", to: E1, repository: "api", branch: "agent/T-1.1" }) as { ok: boolean; error: string };
  assert.equal(noCi.ok, false);
  assert.match(noCi.error, /no ci setting/);
  const missing = await call(CONTROL, { op: "ci-run", to: E1, repository: "web", branch: "agent/T-9.9" }) as { ok: boolean; error: string };
  assert.match(missing.error, /not in the team mirror/);
  keys(E1)[MISSION_KEY] = JSON.stringify({ kind: "dev", ticket: "T-1", subtask: "T-1.2", repository: "web", branch: "agent/T-1.2", base: "origin/main" });
  const busy = await run() as { ok: boolean; error: string };
  assert.match(busy.error, /holds T-1\.2/);
  assert.equal(wrapped.length, 0);
  assert.equal(keys(E1)[CI_KEY], undefined);
  for (const bad of [{ branch: "main" }, { branch: "agent/x" }, { to: "web" }, { repository: "../x" }]) {
    assert.equal(((await run(bad)) as { ok: boolean }).ok, false);
  }
});

test("an executor that runs a check is not handed a mission; it is free again afterwards", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const inner = ctx.exec;
  let started!: () => void;
  const hasStarted = new Promise<void>((r) => { started = r; });
  ctx.exec = async (argv, opts) => {
    if (argv.join(" ").includes("-- su - aiuser -c bash -c")) { started(); await gate; }
    return inner(argv, opts);
  };
  runs.push(sentinel(0));
  await run();
  await hasStarted;
  assert.notEqual(keys(E1)[CI_KEY], undefined);
  const spec = { kind: "dev", ticket: "T-1", subtask: "T-1.2", repository: "web", branch: "agent/T-1.2", base: "origin/main", instruction: "x", files: { spec: null, answers: null, split: null }, briefs: [] };
  const refusedAssign = await call(CONTROL, { op: "assign", to: E1, mission: spec }) as { ok: boolean; error: string; code?: string };
  assert.equal(refusedAssign.ok, false);
  // T-189 : le code que l'orchestrateur reconnaît (la mission va à un autre, sans problème) ; la phrase dit toujours le passage.
  assert.equal(refusedAssign.code, "executor-not-ready");
  assert.match(refusedAssign.error, /runs a CI check/);
  // Un second lancement du même commit n'en ouvre pas un autre.
  assert.deepEqual((await run({ to: E2 }) as unknown as { ci: CiState }).ci, { state: "running" });
  release();
  await ciIdle();
  assert.equal(keys(E1)[CI_KEY], undefined);
  assert.equal(wrapped.length, 1);
});
