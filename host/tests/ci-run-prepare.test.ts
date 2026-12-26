// Un exécuteur hors service (T-169) ne reçoit aucune CI : refus par ciRun lui-même (raison 3 : machine à états de la préparation).
// Fixture reprise de ci-run.test.ts ; l'en-tête d'origine suit.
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
import { PREPARE_KEY } from "../src/services/project/prepare-state.ts";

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
const keys = (name: string) => fake.instances.get("agent-forge")!.get(name)!.config;

const markOf = (state: string) => JSON.stringify({ state, fingerprint: state === "redo" ? null : "a".repeat(64), at: "t", seconds: 1 });

test("a failed or to-redo executor is refused a CI check and nothing is recorded; a prepared one is accepted", async () => {
  for (const state of ["failed", "redo"]) {
    keys(E1)[PREPARE_KEY] = markOf(state);
    const r = await run() as { ok: boolean; error: string };
    assert.equal(r.ok, false, state);
    assert.match(r.error, /out of service|waits to be redone/);
    assert.equal(keys(E1)[CI_KEY], undefined, state);
    assert.equal(wrapped.length, 0, state);
  }
  keys(E1)[PREPARE_KEY] = markOf("prepared");
  runs.push((nonce) => ({ code: 0, stdout: `${nonce} 0 1\n` }));
  assert.equal(((await run()) as { ok: boolean }).ok, true);
  await ciIdle();
});
