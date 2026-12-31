import { TICKET_TITLE_MAX } from "../shared/src/ticket/model.ts";
import { agentSettingsPath, applyChange, defaultSettings, writeAgentSettings } from "../host/src/services/project/agents.ts";
import { parseTarget } from "../shared/src/config/agent.ts";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fakeContext, type ExecRule, type FakeContext } from "./lib/fake-context.ts";
import { FakeIncus } from "./lib/fake-incus.ts";
import { parseConfig } from "../host/src/services/config/config.ts";
import type { ApiDeps } from "../host/src/container-api/missions.ts";
import { Journal } from "../host/src/container-api/journal.ts";
import { hostSocketPath, serveApi } from "../host/src/container-api/server.ts";
import { arrivedSince, clearStaleLocks, cloneStates, commitsBehind, forgetCloneStates, handleMission, humanRelease, overlapWith, MISSION_FILES_DIR, MISSION_KEY, QA_SHIPS_KEY, parseMissionRequest, parseQaReport, SESSIONS_KEY, stackStates } from "../host/src/container-api/missions.ts";
import { createContext, ForgeError } from "../shared/src/system/context.ts";
import { MISSION_DIR } from "../containers/control/src/orchestrator/instruction.ts";
import { branchRecord, readBranchRecords, recordBranch, setBuiltOn } from "../host/src/services/git/branch-records.ts";
import { markPushed, markPushReceived } from "../host/src/services/project/pushed.ts";
import { recordBase } from "../host/src/services/git/repo-base.ts";
import { socketHost } from "../containers/control/src/orchestrator/host-client.ts";
import type { HeldMission, MissionSpec } from "../shared/src/container-api/missions.ts";
import { isReadRefusal, PROBABLY_A_READ } from "../shared/src/ticket/prepare-messages.ts";
import { ASIDE_CAPABILITY } from "../shared/src/container-api/aside.ts";
import { PILOT_DRAFTS_CAPABILITY } from "../shared/src/container-api/drafts.ts";
import { CI_STATE_CAPABILITY } from "../shared/src/container-api/ci-state.ts";
import { MERGED_PROOF_CAPABILITY, PR_MERGED_CAPABILITY } from "../shared/src/container-api/merged-proof.ts";
import { REBUILD_CAPABILITY } from "../shared/src/container-api/rebuild.ts";
import { BASE_CONTAINS_MAX } from "../shared/src/container-api/missions.ts";
import { CONTROL, executorName, projectMembers, repoOriginMirror, repoTeamMirror } from "../host/src/services/project/project.ts";
import { TRUST_SCRIPT, trustedDirs } from "../host/src/services/project/provision.ts";
import { RESTART_FAILED_KEY, RESTART_KEY } from "../host/src/services/incus/containers.ts";
import { withMissionLock } from "../host/src/container-api/mission-lock.ts";
import { PR_BODY_MAX } from "../shared/src/safe-text/pr-text.ts";

// readStoreFile vérifie le fichier ouvert par /proc/self/fd, que seul Linux a (l'hôte est sous Linux) :
// ailleurs, les tests qui lisent un fichier du magasin sont sautés, avec cette raison.
const NEEDS_PROC = process.platform === "linux" ? false : "readStoreFile reads /proc/self/fd, which only Linux has";

const cfg = parseConfig("/c.json", {
  // Des limites petites : la règle de la mémoire (T-18) lit celles des instances en place.
  limits: { memory: "64MiB" },
  project: {
    repositories: { web: { repo: "o/web" }, api: { repo: "o/api" } },
    executors: { count: 2 },
    tickets: { base: "~/tickets" },
  },
});
const E1 = executorName(1);
const E2 = executorName(2);
const member = (name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;

const spec = (over: Partial<MissionSpec> = {}): MissionSpec => ({
  kind: "dev", ticket: "T-1", subtask: "T-1.1", repository: "web", branch: "agent/T-1.1", base: "origin/main",
  instruction: "Fais la sous-tâche 1", files: { spec: null, answers: null, split: null }, briefs: [], ...over,
});
const TOP = "a".repeat(40);
const REVIEW = { commit: TOP, findings: [], notRead: [], deduced: [] };
const PRS = [{ subtask: "T-1.1", title: "feat: x", body: "b" }, { subtask: "T-1.2", title: "feat: y", body: "b" }];
// T-147 : le dossier qu'un ok porte (qa-dossier.test.ts le contrôle) ; les autres tests du rapport le prennent tel quel.
const PIECES = { summary: "It does the thing.", deliveryNotes: [], humanTests: [], frameGap: "Nothing." };
const held = (over: Partial<MissionSpec> = {}): HeldMission => {
  const { instruction: _, files: _f, briefs: _b, ...rest } = spec(over);
  return rest;
};

let home: string;
let fake: FakeIncus;
let ctx: FakeContext;
let d: ApiDeps;
// L'état que `hc get agent` rend, par container ; `hc ls` échoue pour ceux de `hcDown`.
let sessions: Record<string, string>;
let hcDown: Set<string>;
// Ce que `hc ls` écrit, par container ; aucun terminal par défaut (la forme de hc).
const NO_TERMINAL = JSON.stringify({ hidden_finished: 0, terminals: [] });
let lsOut: Record<string, string>;
// Les appels qui ne finiraient jamais : sans délai, le test le dit ; avec, le délai les coupe.
let hangs: string[];
// Avant de préparer un clone, l'hôte regarde si un git tourne (`ps`) puis lève les verrous orphelins
// (un script dans la VM) : par container, les processus que `ps` rend et les verrous que le script retire.
let processes: Record<string, string>;
// Des réponses de `ps` servies une à une avant `processes` : l'exécuteur change d'un regard à l'autre.
let psQueue: Record<string, string[]>;
let locksRemoved: Record<string, string[]>;

function setup(rules: ExecRule[] = []): void {
  // L'état gardé d'un clone vit dans le module : un test ne lit pas celui du précédent.
  forgetCloneStates(E1); forgetCloneStates(E2);
  const own = fakeContext({ incus: fake, rules });
  ctx = own;
  // T-92 : ce faux exec est lié à son propre ctx et à ses propres files `ps` (celles de ce test, prises ici) ;
  // une tâche qu'un test précédent a laissée ne peut pas écrire dans les appels ou les files du suivant.
  const myPs = psQueue, myProcesses = processes, myLocks = locksRemoved;
  const inner = own.exec;
  own.exec = async (argv, opts) => {
    if (hangs.some((h) => argv.join(" ").includes(h))) {
      own.calls.push(argv);
      return opts?.timeoutMs === undefined
        ? { code: 99, stdout: "", stderr: "no timeout: this call would hang the queue" }
        : { code: 124, stdout: "", stderr: "", timedOut: true };
    }
    const container = argv[0] === "incus" ? argv[argv.indexOf("exec") + 1] : "";
    if (argv.includes("comm=")) {
      own.calls.push(argv);
      const out = myPs[container]?.shift() ?? myProcesses[container];
      return out === "FAIL" ? { code: 1, stdout: "", stderr: "ps: boom" } : { code: 0, stdout: out ?? "bash\nps\n", stderr: "" };
    }
    if (argv[argv.indexOf("--") + 1] === "node" && argv.includes("-e") && argv.some((a) => a.includes("index.lock"))) {
      own.calls.push(argv);
      return { code: 0, stdout: JSON.stringify(myLocks[container] ?? []), stderr: "" };
    }
    // Le contrôle de sortie avant une mission neuve (T-183) : l'exécuteur atteint le fournisseur.
    if (argv.includes("api.anthropic.com") && argv.includes("-e")) {
      own.calls.push(argv);
      return { code: 0, stdout: '{"ok":true}\n', stderr: "" };
    }
    const hc = argv.indexOf("hc");
    if (hc > 0 && argv[0] === "incus") {
      const container = argv[argv.indexOf("exec") + 1];
      const verb = argv[hc + 1];
      if (verb === "get") {
        own.calls.push(argv);
        const state = sessions[container] ?? "none";
        if (state === "none") return { code: 3, stdout: "", stderr: '{"error":{"kind":"not_found"}}' };
        return { code: 0, stdout: JSON.stringify(
          state === "exited" ? { state: "finished", exit_code: 0, status: null }
            : state === "lost" ? { argv: ["/bin/bash"], state: "live", status: null }
              : { argv: ["/usr/local/bin/forge-agent"], state: "live", status: { state } }), stderr: "" };
      }
      if (verb === "ls") {
        own.calls.push(argv);
        return hcDown.has(container) ? { code: 1, stdout: "", stderr: "cannot reach the core" } : { code: 0, stdout: lsOut[container] ?? NO_TERMINAL, stderr: "" };
      }
      if (verb === "kill") sessions[container] = "exited";
      if (verb === "run") sessions[container] = "idle";
    }
    return inner(argv, opts);
  };
  d = { ctx, cfg, journal: Journal.open(join(home, "api", "journal.jsonl")), secrets: ["tok-123"], now: () => new Date("2026-11-25T10:00:00Z"), hostMemory: 2 ** 40 };
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-api-missions-"));
  process.env.FORGE_HOME = home;
  process.env.XDG_DATA_HOME = join(home, "data");
  process.env.FORGE_WORKSPACES = join(home, "workspaces");
  process.env.FORGE_MIRRORS = join(home, "mirrors");
  // A mission starts only with its tool's credential on the host: a Claude token here.
  mkdirSync(join(home, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(home, ".config", "agent-forge", "claude-token"), "tok-123\n");
  fake = FakeIncus.withRuntime();
  for (const name of [CONTROL, E1, E2]) fake.addInstance("agent-forge", name, { status: "Running" });
  sessions = {};
  hcDown = new Set();
  lsOut = {};
  hangs = [];
  processes = {};
  psQueue = {};
  locksRemoved = {};
  setup();
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const k of ["FORGE_HOME", "XDG_DATA_HOME", "FORGE_WORKSPACES", "FORGE_MIRRORS"]) delete process.env[k];
});

const call = (caller: string, req: Record<string, unknown>) => handleMission(d, member(caller), JSON.stringify(req));
const keys = (name: string) => fake.instances.get("agent-forge")!.get(name)!.config;
const joined = () => ctx.calls.map((c) => c.join(" "));
const hold = (name: string, m: HeldMission) => { keys(name)[MISSION_KEY] = JSON.stringify(m); };
// A refusal: ok false, and the fragment that tells it from the verb's other refusals.
const refused = (r: unknown, fragment: RegExp) => {
  assert.equal((r as { ok: boolean }).ok, false);
  assert.match((r as { error: string }).error, fragment);
};

// Git dans le clone d'un exécuteur : les options qui coupent ce que sa config
// pourrait lancer.
const GIT = "git -C /workspace/web -c core.fsmonitor=false -c core.hooksPath=/dev/null " +
  "-c remote.origin.uploadpack=git-upload-pack -c remote.team.uploadpack=git-upload-pack " +
  "-c protocol.allow=never -c protocol.file.allow=always --no-optional-locks";

// Une branche absente du miroir d'équipe et du clone : `rev-parse --verify` échoue.
const absent = (ref: string): ExecRule => ({ match: `rev-parse --verify --quiet ${ref}`, code: 1 });

// --------------------------------------------------------------- les sockets

test("an executor asking for a control verb, or the control calling done: refused by the socket", async () => {
  for (const op of ["assign", "events", "release"]) {
    const r = await call(E1, { op, to: E2, after: 0 });
    assert.deepEqual(r, { ok: false, error: `${op} is not a verb of the executor container` });
  }
  assert.deepEqual(await call(CONTROL, { op: "done" }), { ok: false, error: "done is not a verb of the control container" });
  assert.equal(ctx.calls.length, 0);
  assert.ok(d.journal.entries().every((e) => e.outcome === "refused"));
  assert.equal(d.journal.entries().length, 4);
});

test("the request is checked field by field: exact mission keys, branch, base, instruction size", () => {
  const assign = (m: unknown) => () => parseMissionRequest(JSON.stringify({ op: "assign", to: E1, mission: m }), "control", ["tok-123"]);
  assert.throws(assign({ ...spec(), extra: 1 }), /mission: unknown field: "extra"/);
  assert.throws(assign({ ...spec(), kind: "rebase", branch: "agent/T-1.2" }), /branch must be agent\/T-1\.1/);
  assert.throws(assign({ ...spec(), subtask: "T-2.1", branch: "agent/T-2.1" }), /subtask T-2\.1 is not a sub-task of T-1/);
  assert.throws(assign({ ...spec(), base: "main" }), /base must be origin\/<branch> or agent\/<sub-task>/);
  assert.throws(assign({ ...spec(), base: "agent/T-1.1" }), /cannot start from itself/);
  assert.throws(assign({ ...spec(), instruction: "x".repeat(70_000) }), /instruction is longer than 65536 bytes/);
  assert.throws(assign({ ...spec(), instruction: "voici tok-123" }), /secret/);
  assert.throws(() => parseMissionRequest('{"op":"events","after":-1}', "control", []), /after must be a non-negative integer/);
  assert.deepEqual(parseMissionRequest('{"op":"events","after":3}', "control", []), { op: "events", after: 3 });
});

test("an instruction of 70 000 bytes is refused and journaled", async () => {
  const r = await call(CONTROL, { op: "assign", to: E1, mission: spec({ instruction: "é".repeat(35_000) }) });
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /longer than 65536 bytes/);
  assert.equal(d.journal.entries()[0].outcome, "refused");
  assert.equal(keys(E1)[MISSION_KEY], undefined);
});

// --------------------------------------------------------------- assign

test("assign of a first sub-task: git switch -c from origin/main in /workspace/web as aiuser, branch recorded, key set, session in the clone", async () => {
  setup([absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")]);
  const r = await call(CONTROL, { op: "assign", to: E1, mission: spec() });
  assert.deepEqual(r, { ok: true });
  const calls = joined();
  const sw = calls.find((c) => c.includes(`${GIT} switch`));
  assert.ok(sw, calls.join("\n"));
  assert.ok(sw.includes(`exec ${E1} --user 1001 --group 1001`), sw);
  assert.ok(sw.endsWith("switch -c agent/T-1.1 origin/main"), sw);
  const fetchTeam = calls.findIndex((c) => c.endsWith(`${GIT} fetch team`));
  const fetchOrigin = calls.findIndex((c) => c.endsWith(`${GIT} fetch origin`));
  assert.ok(fetchTeam >= 0 && fetchOrigin > fetchTeam);
  const run = calls.find((c) => c.includes("hc run") && c.includes("--cwd /workspace/web"));
  assert.ok(run, calls.join("\n"));
  // Un exécuteur travaille sans boîte de permission : le container est son bac à sable.
  // Claude Code reçoit l'id de sa conversation, gardé dans les sessions de l'exécuteur (agent-usage.ts).
  const id = /--permission-mode bypassPermissions --session-id ([\da-f-]{36})$/.exec(run)?.[1];
  assert.ok(id, run);
  assert.deepEqual(JSON.parse(keys(E1)[SESSIONS_KEY]).map((m: { id: string }) => m.id), [id]);
  assert.deepEqual(JSON.parse(keys(E1)[MISSION_KEY]), held());
  assert.deepEqual(readBranchRecords(), [{ branch: "agent/T-1.1", repository: "web", ticket: "T-1", subtask: "T-1.1", base: "origin/main", executor: E1, builtOn: null }]);
  const e = d.journal.entries()[0];
  assert.deepEqual([e.op, e.to, e.outcome, e.text, e.mission], ["assign", E1, "ok", "Fais la sous-tâche 1", held()]);
});

// Les réglages des agents (agent-settings.ts) : une mission d'un ticket réglé en
// Codex lance codex avec son modèle ; sans connexion Codex sur l'hôte, refusée
// avant de rien toucher.
test("a ticket set to Codex: its mission runs codex with its model; without a Codex login on the host, refused first", async (t) => {
  const configDir = join(home, ".config", "agent-forge");
  mkdirSync(configDir, { recursive: true });
  // The settings sit next to the config: in the test's home, whatever the runner's XDG_CONFIG_HOME.
  const xdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = join(home, ".config");
  t.after(() => { if (xdg === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = xdg; });
  writeAgentSettings(applyChange(defaultSettings(), parseTarget("T-1/dev"), { agent: "codex", model: "gpt-6.2-sol", effort: null }), agentSettingsPath());
  setup([absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")]);
  const refused = await call(CONTROL, { op: "assign", to: E1, mission: spec() });
  assert.equal(refused.ok, false);
  assert.match((refused as { error: string }).error, /forge add codex/);
  assert.ok(!joined().some((c) => c.includes("hc run")));
  writeFileSync(join(configDir, "codex-auth.json"), "{}");
  setup([absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
  const run = joined().find((c) => c.includes("hc run"))!;
  assert.ok(run.includes("--forge-agent codex --forge-model gpt-6.2-sol --permission-mode bypassPermissions"), run);
});

test("a role set to OpenCode: without a login it runs a free model; with one, the mission runs opencode without a screen", async (t) => {
  const configDir = join(home, ".config", "agent-forge");
  mkdirSync(configDir, { recursive: true });
  const xdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = join(home, ".config");
  t.after(() => { if (xdg === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = xdg; });
  writeAgentSettings(applyChange(defaultSettings(), parseTarget("dev"), { agent: "opencode", model: "opencode/big-pickle", effort: null }), agentSettingsPath());
  setup([absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
  assert.ok(joined().find((c) => c.includes("hc run"))!.includes("--forge-agent opencode --forge-model opencode/big-pickle --forge-mission"));
  writeAgentSettings(applyChange(defaultSettings(), parseTarget("dev"), { agent: "opencode", model: "anthropic/claude-sonnet-5-5", effort: null }), agentSettingsPath());
  writeFileSync(join(configDir, "opencode-auth.json"), JSON.stringify({ anthropic: { type: "api", key: "k".repeat(30) } }));
  setup([absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
  const run = joined().find((c) => c.includes("hc run"))!;
  assert.ok(run.includes("--forge-agent opencode --forge-model anthropic/claude-sonnet-5-5 --forge-mission --permission-mode bypassPermissions"), run);
});

test("strict executors: a Codex mission is not refused for a list that lacks Codex's hosts: forge adds them", async (t) => {
  const xdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = join(home, ".config");
  cfg.project!.executors.strict = true;
  t.after(() => {
    cfg.project!.executors.strict = false;
    if (xdg === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = xdg;
  });
  writeAgentSettings(applyChange(defaultSettings(), parseTarget("dev"), { agent: "codex", model: null, effort: null }), agentSettingsPath());
  writeFileSync(join(home, ".config", "agent-forge", "codex-auth.json"), JSON.stringify({ tokens: { access_token: "a".repeat(30) } }));
  setup([absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
});

// Le défaut de la recette R1 : la session démarrait dans un dossier que le
// ~/.claude.json de l'exécuteur n'acceptait pas, et restait à l'écran de
// confiance de Claude Code. Le .claude.json qu'un exécuteur reçoit
// (containers/common/claude.json, puis le script de confiance de project-provision)
// doit accepter chaque dossier où assign lance une session.
test("the .claude.json an executor gets trusts every folder assign starts a session in", async () => {
  const cwds: string[] = [];
  for (const [to, repository, subtask] of [[E1, "web", "T-1.1"], [E2, "api", "T-2.1"]] as const) {
    setup([absent(`refs/remotes/team/agent/${subtask}`), absent(`refs/heads/agent/${subtask}`)]);
    const r = await call(CONTROL, { op: "assign", to, mission: spec({ repository, subtask, ticket: subtask.split(".")[0], branch: `agent/${subtask}` }) });
    assert.deepEqual(r, { ok: true });
    const run = ctx.calls.find((c) => c.includes("hc") && c.includes("run"))!;
    cwds.push(run[run.indexOf("--cwd", run.indexOf("hc")) + 1]);
  }
  assert.deepEqual(cwds, ["/workspace/web", "/workspace/api"]);
  const file = join(home, "claude.json");
  copyFileSync(join(import.meta.dirname, "..", "containers", "common", "claude.json"), file);
  const trust = spawnSync(process.execPath, ["-e", TRUST_SCRIPT, file, ...trustedDirs(cfg.project!)], { encoding: "utf8" });
  assert.equal(trust.status, 0, trust.stderr);
  const projects = JSON.parse(readFileSync(file, "utf8")).projects;
  for (const cwd of cwds) {
    assert.deepEqual([projects[cwd]?.hasTrustDialogAccepted, projects[cwd]?.hasCompletedProjectOnboarding], [true, true], cwd);
  }
});

// Raison 3 (spec 5.5) : une VM marquée pour un redémarrage ne reçoit pas de
// nouvelle mission ; rien n'est écrit.
test("assign refuses a VM executor that waits for a restart, and writes nothing", async () => {
  fake.addInstance("agent-forge", E1, { status: "Running", vm: true, config: { [RESTART_KEY]: "memory" } });
  setup([absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")]);
  refused(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), /waits for a restart \(memory\)/);
  assert.equal(keys(E1)[MISSION_KEY], undefined);
  assert.ok(!joined().some((c) => c.includes("hc run")), joined().join("\n"));
});

// T-13, raison 3 : l'hôte redémarre lui-même une VM libre marquée, puis lui donne la mission.
// Le faux redémarreur fait ce que le converge fait : retire la marque.
const absentBranch = () => [absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")];
function restarter(fail: string | null = null): { calls: string[] } {
  const seen = { calls: [] as string[] };
  d = {
    ...d,
    restartWaitMs: 2_000,
    restartVm: async (_c, _cfg, m) => {
      seen.calls.push(m.name);
      if (fail !== null) throw new ForgeError(fail);
      delete keys(m.name)[RESTART_KEY];
    },
  };
  return seen;
}

test("a free VM that waits for a restart is restarted by the host, then receives the mission", async () => {
  fake.addInstance("agent-forge", E1, { status: "Running", vm: true, config: { [RESTART_KEY]: "cpu" } });
  setup(absentBranch());
  const seen = restarter();
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
  assert.deepEqual(seen.calls, [E1]);
  assert.equal(keys(E1)[RESTART_KEY], undefined);
  assert.deepEqual(JSON.parse(keys(E1)[MISSION_KEY]), held());
});

// T-69 : attendre un effet de fond par sa valeur (borne large, sans assertion sur la durée), pas par un délai fixe que la charge dépasse.
const until = async (done: () => boolean) => { for (let i = 0; i < 3000 && !done(); i++) await new Promise((r) => setTimeout(r, 10)); };

// forge team pause : une VM en pause qui attend un redémarrage n'est ni redémarrée ni
// démarrée par l'hôte, ni à l'attribution ni à la libération ; resume seul la rend.
test("a paused VM that waits for a restart is never restarted nor started by the host", async () => {
  fake.addInstance("agent-forge", E1, { status: "Stopped", vm: true, config: {
    [RESTART_KEY]: "cpu", "user.forge.paused": JSON.stringify({ at: "2026-12-14T10:00:00.000Z", session: null }) } });
  setup(absentBranch());
  const seen = restarter();
  refused(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), /is paused/);
  assert.deepEqual(await call(CONTROL, { op: "release", to: E1 }), { ok: true });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(seen.calls, []);
  assert.equal(fake.instances.get("agent-forge")!.get(E1)!.status, "Stopped");
});

test("a VM that holds a mission is never restarted, and its mission resumes", async () => {
  fake.addInstance("agent-forge", E1, { status: "Running", vm: true, config: { [RESTART_KEY]: "cpu" } });
  hold(E1, held());
  setup(absentBranch());
  const seen = restarter();
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
  // Releasing it makes it free: only then does the host restart it.
  assert.deepEqual(seen.calls, []);
  assert.equal(keys(E1)[RESTART_KEY], "cpu");
});

// Bug arrivé (raison 6) : après la libération d'une VM marquée, l'attribution suivante passait
// seulement après `forge team converge`.
test("after the release of a marked VM, the next assign goes through without a converge", async () => {
  fake.addInstance("agent-forge", E1, { status: "Running", vm: true, config: { [RESTART_KEY]: "cpu" } });
  hold(E1, held());
  setup(absentBranch());
  const seen = restarter();
  assert.deepEqual(await call(CONTROL, { op: "release", to: E1 }), { ok: true });
  await until(() => seen.calls.length > 0);
  assert.deepEqual(seen.calls, [E1]);
  assert.equal(keys(E1)[RESTART_KEY], undefined);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec({ ticket: "T-2", subtask: "T-2.1", branch: "agent/T-2.1" }) }), { ok: true });
});

test("a failed restart keeps the mark, is refused with the executor named, and is not tried again", async () => {
  fake.addInstance("agent-forge", E1, { status: "Running", vm: true, config: { [RESTART_KEY]: "cpu" } });
  setup(absentBranch());
  const seen = restarter("the VM did not come back");
  for (let i = 0; i < 3; i++) {
    const r = await call(CONTROL, { op: "assign", to: E1, mission: spec() });
    refused(r, new RegExp(`${E1}.*could not restart it \\(the VM did not come back\\)`));
  }
  assert.equal(seen.calls.length, 1);
  assert.equal(keys(E1)[RESTART_KEY], "cpu");
  assert.match(keys(E1)[RESTART_FAILED_KEY], /did not come back/);
  assert.equal(keys(E1)[MISSION_KEY], undefined);
});

test("a restart that fails at the release keeps the mark, records the reason and is not tried at the next assign", async () => {
  fake.addInstance("agent-forge", E1, { status: "Running", vm: true, config: { [RESTART_KEY]: "cpu" } });
  hold(E1, held());
  setup(absentBranch());
  const seen = restarter("the VM did not come back");
  assert.deepEqual(await call(CONTROL, { op: "release", to: E1 }), { ok: true });
  await until(() => keys(E1)[RESTART_FAILED_KEY] !== undefined);
  assert.match(keys(E1)[RESTART_FAILED_KEY], /did not come back/);
  refused(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), /did not come back/);
  assert.equal(seen.calls.length, 1);
  assert.equal(keys(E1)[RESTART_KEY], "cpu");
});

test("two concurrent assigns to a marked VM start one restart", async () => {
  fake.addInstance("agent-forge", E1, { status: "Running", vm: true, config: { [RESTART_KEY]: "cpu" } });
  setup(absentBranch());
  const seen = restarter();
  const inner = d.restartVm!;
  d = { ...d, restartVm: async (...a) => { await new Promise((r) => setTimeout(r, 100)); await inner(...a); } };
  const [a, b] = await Promise.all([
    call(CONTROL, { op: "assign", to: E1, mission: spec() }),
    call(CONTROL, { op: "assign", to: E1, mission: spec({ ticket: "T-2", subtask: "T-2.1", branch: "agent/T-2.1" }) }),
  ]);
  assert.equal(seen.calls.length, 1);
  assert.equal([a, b].filter((r) => (r as { ok: boolean }).ok).length, 1);
});

test("a restart longer than the assign waits is refused once; the restart goes on and the next assign passes", async () => {
  fake.addInstance("agent-forge", E1, { status: "Running", vm: true, config: { [RESTART_KEY]: "cpu" } });
  setup(absentBranch());
  restarter();
  const inner = d.restartVm!;
  d = { ...d, restartWaitMs: 50, restartVm: async (...a) => { await new Promise((r) => setTimeout(r, 300)); await inner(...a); } };
  refused(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), /is restarting/);
  assert.equal(keys(E1)[MISSION_KEY], undefined);
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
});

// Raison 3 : une VM arrêtée est démarrée ; un agent qui ne répond pas à temps
// donne un refus « starting », sans mission ; une fois qu'il répond, l'assign
// suivant passe.
test("a stopped VM whose agent does not answer in time is refused as starting with no mission; the next assign succeeds", async () => {
  fake.addInstance("agent-forge", E1, { status: "Stopped", vm: true, config: { "limits.memory": "64MiB" } });
  const rules = [absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")];
  setup(rules);
  d = { ...d, vmStartMs: 300 };
  hangs = [`exec ${E1} -- true`];
  refused(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), /starting/);
  assert.ok(joined().some((c) => c.endsWith(`start ${E1}`)), joined().join("\n"));
  assert.equal(keys(E1)[MISSION_KEY], undefined);
  assert.ok(!joined().some((c) => c.includes("hc run")), joined().join("\n"));
  hangs = [];
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
  assert.deepEqual(JSON.parse(keys(E1)[MISSION_KEY]), held());
});

// T-18 : une VM laissée arrêtée ne démarre pas pour une mission si la mémoire en place ne le permet pas.
test("a stopped VM whose limit does not fit the host is not started by an assign, and nothing is recorded", async () => {
  fake.addInstance("agent-forge", E1, { status: "Stopped", vm: true, config: { "limits.memory": "2GiB" } });
  setup([absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")]);
  d = { ...d, hostMemory: 1 * 2 ** 30 };
  refused(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), /memory/);
  assert.ok(!joined().some((c) => c.endsWith(`start ${E1}`)), joined().join("\n"));
  assert.equal(keys(E1)[MISSION_KEY], undefined);
});

test("assign of a branch that is in the team mirror: git switch -C from team/<branch>", async () => {
  setup([absent("refs/heads/agent/T-1.1")]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E2, mission: spec() }), { ok: true });
  assert.ok(joined().some((c) => c.endsWith(`${GIT} switch -C agent/T-1.1 team/agent/T-1.1`)), joined().join("\n"));
  assert.ok(!joined().some((c) => c.includes("switch -c")));
});

test("a second sub-task's assign starts from team/agent/<first sub-task>", async () => {
  setup([absent("refs/remotes/team/agent/T-1.2"), absent("refs/heads/agent/T-1.2")]);
  const r = await call(CONTROL, { op: "assign", to: E1, mission: spec({ subtask: "T-1.2", branch: "agent/T-1.2", base: "agent/T-1.1" }) });
  assert.deepEqual(r, { ok: true });
  assert.ok(joined().some((c) => c.endsWith(`${GIT} switch -c agent/T-1.2 team/agent/T-1.1`)), joined().join("\n"));
});

test("a stacked base missing from the team mirror is refused, nothing recorded", async () => {
  setup([absent("refs/remotes/team/agent/T-1.2"), absent("refs/heads/agent/T-1.2"), absent("refs/remotes/team/agent/T-1.1")]);
  const r = await call(CONTROL, { op: "assign", to: E1, mission: spec({ subtask: "T-1.2", branch: "agent/T-1.2", base: "agent/T-1.1" }) });
  assert.deepEqual(r, { ok: false, error: "base agent/T-1.1 is not in the team mirror" });
  assert.equal(keys(E1)[MISSION_KEY], undefined);
  assert.deepEqual(readBranchRecords(), []);
});

test("an executor that is not free: refused, unless it holds the same sub-task (its session restarts)", async () => {
  hold(E1, held({ subtask: "T-1.3", branch: "agent/T-1.3" }));
  const busy = await call(CONTROL, { op: "assign", to: E1, mission: spec() });
  refused(busy, /holds T-1\.3/);
  assert.ok(!joined().some((c) => c.includes("git ")));

  hold(E1, held());
  sessions[E1] = "exited";
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
  assert.ok(joined().some((c) => c.includes("hc run")));
});

// La reprise de l'orchestrateur (tick.ts, recover) : `release` puis `assign` de
// la même mission, par son client. À l'assign, la clé est vide : c'est le clone,
// déjà sur agent/T-1.1, qui dit la reprise.
test("recovery as the orchestrator does it, release then assign: on the branch with uncommitted work, no clean check, no switch, a new session", async () => {
  hold(E1, held());
  sessions[E1] = "lost";
  setup([{ match: "symbolic-ref --short HEAD", stdout: "agent/T-1.1\n" }, { match: "status --porcelain", stdout: " M a.ts\n" }]);
  await withHost(async (host) => {
    assert.deepEqual((await host.status()).find((e) => e.name === E1)?.session, "lost");
    await host.release(E1);
    assert.equal(keys(E1)[MISSION_KEY], undefined);
    const before = ctx.calls.length;
    await host.assign(E1, spec());
    const after = ctx.calls.slice(before).map((c) => c.join(" "));
    assert.ok(after.some((c) => c.includes("fetch team")), after.join("\n"));
    assert.ok(!after.some((c) => c.includes(" switch")), after.join("\n"));
    assert.ok(!after.some((c) => c.includes("status --porcelain")), after.join("\n"));
    assert.ok(after.some((c) => c.includes("hc run")));
  });
  assert.equal(keys(E1)[MISSION_KEY], JSON.stringify(held()));
});

// Le clone déjà sur la branche, face à team/<branche> : `--is-ancestor` rend 1
// pour « non ».
const onBranch: ExecRule = { match: "symbolic-ref --short HEAD", stdout: "agent/T-1.1\n" };
const notAncestor = (x: string, y: string): ExecRule => ({ match: `merge-base --is-ancestor ${x} ${y}`, code: 1 });
const TEAM = "team/agent/T-1.1";

test("on the branch, team/<branch> already in it: the clone is kept, no switch, no merge", async () => {
  setup([onBranch]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
  assert.ok(joined().some((c) => c.endsWith(`${GIT} merge-base --is-ancestor ${TEAM} HEAD`)), joined().join("\n"));
  assert.ok(!joined().some((c) => c.includes(" switch") || c.includes(" merge --ff-only")), joined().join("\n"));
});

test("on the branch, clean, team/<branch> ahead: fast-forward", async () => {
  setup([onBranch, notAncestor(TEAM, "HEAD")]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
  assert.ok(joined().some((c) => c.endsWith(`${GIT} merge --ff-only ${TEAM}`)), joined().join("\n"));
  assert.ok(!joined().some((c) => c.includes(" switch")));
});

test("on the branch, dirty, team/<branch> ahead: refused, nothing changed", async () => {
  setup([onBranch, notAncestor(TEAM, "HEAD"), { match: "status --porcelain", stdout: " M a.ts\n" }]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: false, error:
    `${E1}: /workspace/web is on agent/T-1.1 with uncommitted changes, and ${TEAM} has moved beyond it: commit or discard them, then assign again` });
  assert.ok(!joined().some((c) => c.includes(" switch") || c.includes(" merge --ff-only")));
  assert.equal(keys(E1)[MISSION_KEY], undefined);
  assert.deepEqual(readBranchRecords(), []);
});

const DIVERGED = `agent/T-1.1 in ${E1} has commits that ${TEAM} does not have, and the reverse: ` +
  `forge team abandon ${E1} agent/T-1.1 --repository web drops the clone's branch (it says what, and asks first), then assign again`;

test("on the branch, diverged from team/<branch>: refused", async () => {
  setup([onBranch, notAncestor(TEAM, "HEAD"), notAncestor("HEAD", TEAM)]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: false, error: DIVERGED });
  assert.ok(!joined().some((c) => c.includes(" switch") || c.includes(" merge --ff-only")));
  assert.equal(keys(E1)[MISSION_KEY], undefined);
});

test("off the branch, a local branch diverged from team/<branch>: refused, never switch -C", async () => {
  setup([{ match: "symbolic-ref --short HEAD", stdout: "main\n" },
    notAncestor("agent/T-1.1", TEAM), notAncestor(TEAM, "agent/T-1.1")]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: false, error: DIVERGED });
  assert.ok(!joined().some((c) => c.includes(" switch")), joined().join("\n"));
  assert.equal(keys(E1)[MISSION_KEY], undefined);
});

test("off the branch, a local branch ahead of team/<branch>: switched to as it is", async () => {
  setup([{ match: "symbolic-ref --short HEAD", stdout: "main\n" }, notAncestor("agent/T-1.1", TEAM)]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
  assert.ok(joined().some((c) => c.endsWith(`${GIT} switch agent/T-1.1`)), joined().join("\n"));
  assert.ok(!joined().some((c) => c.includes("switch -C")));
});

test("a clone off the branch with tracked changes is refused, released or not; a held sub-task with another base is refused", async () => {
  setup([{ match: "symbolic-ref --short HEAD", stdout: "main\n" }, { match: "status --porcelain --untracked-files=no", stdout: " M a.ts\n" }]);
  refused(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), /has 1 uncommitted change and is not on agent\/T-1\.1/);
  hold(E1, held());
  refused(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), /has 1 uncommitted change and is not on agent\/T-1\.1/);
  assert.ok(!joined().some((c) => c.includes(" switch")));
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec({ base: "origin/dev" }) }),
    { ok: false, error: "T-1.1 is held with another repository or base" });
});

test("a git call that times out refuses the verb, and the queue goes on", async () => {
  hangs = ["fetch team"];
  setup([absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")]);
  const r = await call(CONTROL, { op: "assign", to: E1, mission: spec() });
  assert.deepEqual(r, { ok: false, error: `${E1}: cannot prepare the clone of web: git fetch in ${E1}:/workspace/web timed out after 60 s` });
  hangs = ["fetch --no-tags src"];
  hold(E2, held({ subtask: "T-1.2", branch: "agent/T-1.2" }));
  setup([{ match: "rev-list --count", stdout: "1\n" }]);
  assert.deepEqual(await call(E2, { op: "done", report: "r" }), { ok: false, error: "copying agent/T-1.2 to the team mirror timed out after 120 s" });
  hangs = [];
  assert.deepEqual(await call(CONTROL, { op: "release", to: E2 }), { ok: true });
});

test("a sub-task held by another executor is refused", async () => {
  hold(E1, held());
  const r = await call(CONTROL, { op: "assign", to: E2, mission: spec() });
  assert.deepEqual(r, { ok: false, error: `T-1.1 is held by ${E1}` });
  assert.equal(keys(E2)[MISSION_KEY], undefined);
});

test("a dirty clone (tracked changes only), an unknown executor and an undeclared repository are refused", async () => {
  setup([{ match: `${GIT} status --porcelain --untracked-files=no`, stdout: " M a.ts\n" }]);
  refused(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), /has 1 uncommitted change and is not on agent\/T-1\.1/);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: executorName(3), mission: spec() }),
    { ok: false, error: "agent-executor-3 is not an executor of this project" });
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec({ repository: "docs" }) }),
    { ok: false, error: "repository docs is not declared in the project" });
});

test("a session that does not start: the mission key is unset", async () => {
  setup([absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1"), { match: "hc run", code: 1, stderr: "boom" }]);
  const r = await call(CONTROL, { op: "assign", to: E1, mission: spec() });
  assert.equal(r.ok, false);
  assert.equal(keys(E1)[MISSION_KEY], undefined);
});

// --------------------------------------------------------------- release, status

test("release unsets the key and stops the session", async () => {
  hold(E1, held());
  sessions[E1] = "working";
  assert.deepEqual(await call(CONTROL, { op: "release", to: E1 }), { ok: true });
  assert.equal(keys(E1)[MISSION_KEY], undefined);
  assert.equal(sessions[E1], "exited");
});

test("status: none only with hc up and no mission; held without terminal is lost; stopped or hc down is unknown", async () => {
  fake.addInstance("agent-forge", "agent-executor-2", { status: "Stopped", config: { [MISSION_KEY]: JSON.stringify(held()) } });
  let r = await call(CONTROL, { op: "status" });
  assert.deepEqual(r, { ok: true, capabilities: [ASIDE_CAPABILITY, REBUILD_CAPABILITY, CI_STATE_CAPABILITY, MERGED_PROOF_CAPABILITY, PR_MERGED_CAPABILITY, "executors.pause-state", PILOT_DRAFTS_CAPABILITY], executors: [
    { name: E1, mission: null, session: "none" },
    { name: E2, mission: held(), session: "unknown" },
  ] });
  fake.instances.get("agent-forge")!.get(E2)!.status = "Running";
  r = await call(CONTROL, { op: "status" });
  assert.equal((r as unknown as { executors: { session: string }[] }).executors[1].session, "lost");
  hcDown.add(E1);
  r = await call(CONTROL, { op: "status" });
  assert.equal((r as unknown as { executors: { session: string }[] }).executors[0].session, "unknown");
});

test("status: a free executor whose clone has tracked changes, or whose git status hangs, is unknown; a busy one is not looked at", async () => {
  hold(E2, held());
  sessions[E2] = "working";
  setup([{ match: "/workspace/api -c core.fsmonitor=false", stdout: " M a.ts\n" }]);
  let r = await call(CONTROL, { op: "status" });
  assert.deepEqual(r, { ok: true, capabilities: [ASIDE_CAPABILITY, REBUILD_CAPABILITY, CI_STATE_CAPABILITY, MERGED_PROOF_CAPABILITY, PR_MERGED_CAPABILITY, "executors.pause-state", PILOT_DRAFTS_CAPABILITY], executors: [
    { name: E1, mission: null, session: "unknown" },
    { name: E2, mission: held(), session: "working" },
  ] });
  const looked = joined().filter((c) => c.includes("status --porcelain --untracked-files=no"));
  assert.ok(looked.length === 2 && looked.every((c) => c.includes(`exec ${E1} `)), looked.join("\n"));
  setup();
  hangs = ["/workspace/web -c core.fsmonitor=false"];
  r = await call(CONTROL, { op: "status" });
  assert.equal((r as unknown as { executors: { session: string }[] }).executors[0].session, "unknown");
  hangs = [];
  r = await call(CONTROL, { op: "status" });
  assert.equal((r as unknown as { executors: { session: string }[] }).executors[0].session, "none");
});

test("status: a hc get or hc ls that hangs is unknown, never lost, for an executor that holds a mission", async () => {
  hold(E1, held());
  for (const h of [["hc get"], ["hc ls"]]) {
    hangs = h.map((x) => `-- ${x}`);
    const r = await call(CONTROL, { op: "status" });
    assert.equal((r as unknown as { executors: { session: string }[] }).executors[0].session, "unknown", h[0]);
  }
  hangs = [];
  const r = await call(CONTROL, { op: "status" });
  assert.equal((r as unknown as { executors: { session: string }[] }).executors[0].session, "lost");
});

test("the incus and hc calls of assign and release have a timeout: a hang refuses naming the step, and the key is not left set", async () => {
  const fresh = [absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")];
  fake.instances.get("agent-forge")!.get(E1)!.status = "Stopped";
  hangs = [`start ${E1}`];
  setup(fresh);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }),
    { ok: false, error: `incus start ${E1} timed out after 30 s` });
  fake.instances.get("agent-forge")!.get(E1)!.status = "Running";
  hangs = [`set ${E1} ${MISSION_KEY}`];
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }),
    { ok: false, error: `recording the mission of ${E1} timed out after 30 s` });
  hangs = ["-- hc run"];
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }),
    { ok: false, error: `hc run in ${E1} timed out after 30 s` });
  assert.equal(keys(E1)[MISSION_KEY], undefined);
  // Un `hc kill` muet ne refuse pas la libération : la clé est retirée, l'humain prévenu.
  hold(E1, held());
  hangs = ["-- hc kill"];
  assert.deepEqual(await call(CONTROL, { op: "release", to: E1 }), { ok: true });
  assert.equal(keys(E1)[MISSION_KEY], undefined);
  assert.ok(ctx.err_lines.some((l) => l.includes(`could not stop ${E1}'s session`)), ctx.err_lines.join("\n"));
  hangs = [`unset ${E1} ${MISSION_KEY}`];
  hold(E1, held());
  assert.deepEqual(await call(CONTROL, { op: "release", to: E1 }), { ok: false, error: `clearing the mission of ${E1} timed out after 30 s` });
});

test("a switch has 60 s", async () => {
  hangs = ["switch -c agent/T-1.1"];
  setup([absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }),
    { ok: false, error: `${E1}: cannot prepare the clone of web: git switch in ${E1}:/workspace/web timed out after 60 s` });
});

test("an executor's status is its mission", async () => {
  assert.deepEqual(await call(E1, { op: "status" }), { ok: true, mission: null });
  hold(E1, held());
  assert.deepEqual(await call(E1, { op: "status" }), { ok: true, mission: held() });
});

// --------------------------------------------------------------- done, events

test("done with nothing beyond the base is refused", async () => {
  hold(E1, held());
  setup([{ match: "rev-list --count origin/main..agent/T-1.1", stdout: "0\n" }]);
  assert.equal((await call(E1, { op: "done" }) as { code?: string }).code, "report-required");
  refused(await call(E1, { op: "done", report: "r" }), /nothing committed on agent\/T-1\.1 beyond origin\/main.*no-object/);
  assert.ok(!joined().some((c) => c.includes("fetch --no-tags src")));
});

// Accepté sur un clone sale, le done libérerait un exécuteur que `status` dit
// ensuite `unknown` : il ne recevrait plus de mission.
test("done with tracked changes in any of the executor's clones, or a clone that does not answer, is refused: nothing copied, nothing journaled", async () => {
  hold(E1, held());
  for (const [rules, error] of [
    [[{ match: `${GIT} status --porcelain --untracked-files=no`, stdout: " M package-lock.json\n" }],
      `${E1}: /workspace/web has uncommitted changes: commit or discard them, then report done again`],
    [[{ match: "/workspace/api -c core.fsmonitor=false", stdout: " M a.ts\n" }],
      `${E1}: /workspace/api has uncommitted changes: commit or discard them, then report done again`],
    [[{ match: "/workspace/api -c core.fsmonitor=false", code: 128, stderr: "fatal" }],
      `${E1}: git status in /workspace/api did not answer: try done again`],
  ] as [ExecRule[], string][]) {
    setup([...rules, { match: "rev-list --count origin/main..agent/T-1.1", stdout: "2\n" }]);
    assert.deepEqual(await call(E1, { op: "done", report: "r" }), { ok: false, error });
    assert.ok(!joined().some((c) => c.includes("fetch --no-tags src")));
  }
  assert.ok(d.journal.entries().every((e) => e.outcome !== "ok"));
});

// Règle 3 : un état gardé « propre » n'est jamais lu par un rendu ni après une libération.
test("a kept clean clone state is not what done reads, and a release forgets it", async () => {
  hold(E1, held());
  setup([{ match: `${GIT} status --porcelain --untracked-files=no`, stdout: " M package-lock.json\n" },
    { match: "rev-list --count origin/main..agent/T-1.1", stdout: "2\n" }]);
  const clean = fakeContext();
  clean.exec = async () => ({ code: 0, stdout: "", stderr: "" });
  await cloneStates(clean, E1, cfg.project!);
  refused(await call(E1, { op: "done", report: "r" }), /uncommitted changes/);
  // Kept clean again, then the release: the next read goes to the clone.
  await cloneStates(clean, E1, cfg.project!);
  assert.equal(await call(CONTROL, { op: "release", to: E1 }).then((r) => r.ok), true);
  const before = joined().filter((c) => c.includes("status --porcelain")).length;
  await cloneStates(ctx, E1, cfg.project!);
  assert.ok(joined().filter((c) => c.includes("status --porcelain")).length > before);
});

test("done without a mission is refused", async () => {
  refused(await call(E1, { op: "done", report: "r" }), /holds no mission/);
});

test("done in an executor that has no clone of a repository added to the config says so, not that git did not answer (#190)", async () => {
  hold(E1, held());
  setup([{ match: "/workspace/api -c core.fsmonitor=false", code: 128, stderr: "fatal: cannot change to '/workspace/api'" },
    { match: "-- test -d /workspace/api/.git", code: 1 }, { match: "rev-list --count origin/main..agent/T-1.1", stdout: "2\n" }]);
  const r = await call(E1, { op: "done", report: "r" });
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /\/workspace\/api.*forge team converge/);
});

test("done fetches the branch into repo-web.agents.git, and events(0) returns it with last", async () => {
  hold(E1, held());
  setup([{ match: "rev-list --count origin/main..agent/T-1.1", stdout: "2\n" }]);
  const r = await call(E1, { op: "done", report: "r" });
  assert.deepEqual(r, { ok: true, id: 1 });
  const fetch = ctx.calls.find((c) => c[0] === "git" && c.includes("fetch"))!;
  assert.ok(fetch.includes(`--git-dir=${repoTeamMirror("web")}`), fetch.join(" "));
  assert.ok(fetch.includes("remote.src.url=/workspace/web"));
  assert.ok(fetch.some((a) => a.startsWith("remote.src.uploadpack=") && a.endsWith(` upload-pack ${E1}`)));
  assert.equal(fetch.at(-1), "+refs/heads/agent/T-1.1:refs/heads/agent/T-1.1");
  // Chaque objet reçu de l'exécuteur est vérifié (règle 1).
  assert.ok(fetch.includes("fetch.fsckObjects=true"), fetch.join(" "));
  const ev = await call(CONTROL, { op: "events", after: 0 });
  assert.deepEqual(ev, { ok: true, events: [{ id: 1, kind: "done", executor: E1, ticket: "T-1", subtask: "T-1.1", branch: "agent/T-1.1", report: "r", mission: "dev", qa: null }], last: 1 });
  // Les lectures acceptées du contrôle ne vont pas au journal : `last` ne bouge pas.
  assert.deepEqual(await call(CONTROL, { op: "events", after: 1 }), { ok: true, events: [], last: 1 });
  await call(CONTROL, { op: "status" });
  assert.deepEqual(d.journal.entries().map((e) => e.op), ["done"]);
  // Un refus du contrôle, si.
  await call(CONTROL, { op: "events", after: -1 });
  assert.deepEqual(d.journal.entries().map((e) => [e.op, e.outcome]), [["done", "ok"], [null, "refused"]]);
});

test("two done calls racing: event ids follow their append order", async () => {
  hold(E1, held());
  hold(E2, held({ subtask: "T-1.2", branch: "agent/T-1.2", base: "agent/T-1.1" }));
  setup([{ match: "rev-list --count", stdout: "1\n" }]);
  const [a, b] = await Promise.all([call(E1, { op: "done", report: "r" }), call(CONTROL, { op: "status" }), call(E2, { op: "done", report: "r" })]).then(([x, , y]) => [x, y]);
  const ev = await call(CONTROL, { op: "events", after: 0 }) as unknown as { events: { id: number; executor: string }[]; last: number };
  const order = d.journal.entries().filter((e) => e.op === "done").map((e) => e.id);
  assert.deepEqual(ev.events.map((e) => e.id), order);
  assert.deepEqual(ev.events.map((e) => e.executor), [E1, E2]);
  assert.deepEqual([(a as unknown as { id: number }).id, (b as unknown as { id: number }).id], order);
  assert.ok(ev.events.every((e) => e.id <= ev.last));
});

// --------------------------------------------------------------- le contrat

test("status and events replies pass the orchestrator's client", async () => {
  hold(E1, held());
  setup([{ match: "rev-list --count", stdout: "1\n" }]);
  await call(E1, { op: "done", report: "r" });
  await withHost(async (host) => {
    const status = await host.status();
    assert.deepEqual(status.map((e) => [e.name, e.mission?.subtask ?? null]), [[E1, "T-1.1"], [E2, null]]);
    const ev = await host.events(0);
    assert.deepEqual(ev.events.map((e) => [e.executor, e.kind === "done" ? e.branch : null]), [[E1, "agent/T-1.1"]]);
    await host.release(E1);
  });
});

// Le client de l'orchestrateur (socketHost) sur une socket que sert handleMission
// pour le contrôle, comme le service.
async function withHost(fn: (host: ReturnType<typeof socketHost>) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "forge-mission-sock-"));
  const path = join(dir, "api.sock");
  const sockets: Socket[] = [];
  const server: Server = createServer((s) => {
    sockets.push(s);
    let buf = "";
    s.setEncoding("utf8");
    s.on("data", (c) => {
      buf += c;
      if (!buf.includes("\n")) return;
      void handleMission(d, member(CONTROL), buf.split("\n")[0]).then((r) => s.end(`${JSON.stringify(r)}\n`));
    });
  });
  await new Promise<void>((r) => server.listen(path, r));
  try {
    await fn(socketHost(path));
  } finally {
    sockets.forEach((s) => s.destroy());
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
}

test("with a project, the server opens one socket per project container and answers with the mission verbs", async () => {
  process.env.FORGE_API_RUNTIME = join(home, "run");
  const stop = new AbortController();
  const served = serveApi(d, stop.signal);
  try {
    for (let i = 0; i < 3000 && !existsSync(hostSocketPath(E2)); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok([CONTROL, E1, E2].every((n) => existsSync(hostSocketPath(n))));
    const reply = await new Promise<string>((resolve, reject) => {
      const s = connect(hostSocketPath(E1));
      let out = "";
      s.setEncoding("utf8");
      s.on("data", (c) => (out += c));
      s.on("end", () => resolve(out));
      s.on("error", reject);
      s.write('{"op":"events","after":0}\n');
    });
    assert.deepEqual(JSON.parse(reply), { ok: false, error: "events is not a verb of the executor container" });
  } finally {
    stop.abort();
    await served;
    delete process.env.FORGE_API_RUNTIME;
  }
});

const mirrorFetch = () => ctx.calls.some((c) => c[0] === "git" && c.includes("fetch") && c.some((a) => a.startsWith("--git-dir=")));

test("done with a report gives an event with that report; {op:done} alone still works; an unknown field is refused", async () => {
  hold(E1, held());
  setup([{ match: "rev-list --count origin/main..agent/T-1.1", stdout: "1\n" }]);
  const r = await call(E1, { op: "done", report: "Did x; checked y." }) as unknown as { id: number };
  const ev = await call(CONTROL, { op: "events", after: 0 }) as unknown as { events: { report: string | null }[] };
  assert.equal(ev.events[0].report, "Did x; checked y.");
  assert.ok(r.id > 0);
  hold(E2, held({ subtask: "T-1.2", branch: "agent/T-1.2" }));
  setup([{ match: "rev-list --count", stdout: "1\n" }]);
  assert.equal((await call(E2, { op: "done", report: "r" })).ok, true);
  assert.deepEqual(await call(E2, { op: "done", force: true }), { ok: false, error: 'done: unknown field: "force"' });
});

// --------------------------------------------------------------- les fichiers de mission (plan 2b)

const FRESH = [absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")];
const files = (over: Partial<MissionSpec["files"]> = {}) => ({ spec: null, answers: null, split: null, ...over });

test("the mission files folder is the one the instruction names", () => {
  assert.equal(MISSION_FILES_DIR, MISSION_DIR);
});

test("assign with files.spec: the folder is reset as root, spec.md pushed by root in mode 444, no answers.md; the key holds no files", async () => {
  setup(FRESH);
  const r = await call(CONTROL, { op: "assign", to: E1, mission: spec({ files: files({ spec: "# The spec" }) }) });
  assert.deepEqual(r, { ok: true });
  const calls = joined();
  const rm = calls.findIndex((c) => c === `incus --project agent-forge exec ${E1} -- rm -rf -- ${MISSION_FILES_DIR}`);
  const mk = calls.findIndex((c) => c === `incus --project agent-forge exec ${E1} -- mkdir -m 755 -- ${MISSION_FILES_DIR}`);
  const push = calls.findIndex((c) => c.includes("file push") && c.includes(`${E1}${MISSION_FILES_DIR}/spec.md`));
  const run = calls.findIndex((c) => c.includes("-- hc run "));
  assert.ok(rm >= 0 && mk > rm && push > mk && run > push, calls.join("\n"));
  assert.ok(calls[push].includes("--uid 0 --gid 0 --mode 444"), calls[push]);
  assert.ok(!calls.some((c) => c.includes("answers.md")));
  assert.deepEqual(JSON.parse(keys(E1)[MISSION_KEY]), held());
  assert.ok(!readFileSync(join(home, "api", "journal.jsonl"), "utf8").includes("# The spec"));
});

test("T-141: files.reports is pushed as reports.md in mode 444 and holds a secret nowhere; an assign without it pushes none", async () => {
  setup(FRESH);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec({ files: files({ spec: "# The spec", reports: "## T-1.1\n> done" }) }) }), { ok: true });
  const push = joined().find((c) => c.includes("file push") && c.includes(`${E1}${MISSION_FILES_DIR}/reports.md`));
  assert.ok(push?.includes("--uid 0 --gid 0 --mode 444"), push);
  const secret = await call(CONTROL, { op: "assign", to: E1, mission: spec({ files: files({ reports: "tok-123" }) }) });
  refused(secret, /mission\.files\.reports holds a secret/);
  assert.ok(!joined().some((c) => c.includes("reports.md") && c.includes("tok-123")));
});

test("Review Focus 4: an assign with no file, and a release, empty the folder and push nothing", async () => {
  setup(FRESH);
  await call(CONTROL, { op: "assign", to: E1, mission: spec() });
  assert.ok(joined().some((c) => c.endsWith(`-- rm -rf -- ${MISSION_FILES_DIR}`)));
  assert.ok(!joined().some((c) => c.includes("file push") && c.includes(MISSION_FILES_DIR)));
  setup();
  await call(CONTROL, { op: "release", to: E1 });
  assert.ok(joined().some((c) => c.endsWith(`-- rm -rf -- ${MISSION_FILES_DIR}`)));
});

test("a mission file over 262 144 bytes, or holding a secret, is refused", async () => {
  const over = await call(CONTROL, { op: "assign", to: E1, mission: spec({ files: files({ split: "x".repeat(262_145) }) }) });
  assert.deepEqual(over, { ok: false, error: "assign: mission.files.split is longer than 262144 bytes" });
  const secret = await call(CONTROL, { op: "assign", to: E1, mission: spec({ files: files({ answers: "tok-123" }) }) });
  assert.equal(secret.ok, false);
  assert.match((secret as { error: string }).error, /mission\.files\.answers holds a secret/);
});

test("the mission files live under /etc/forge, a root-owned parent outside aiuser's home, created by root first", async () => {
  assert.equal(MISSION_FILES_DIR, "/etc/forge/mission");
  setup(FRESH);
  await call(CONTROL, { op: "assign", to: E1, mission: spec() });
  const calls = joined();
  const parent = calls.findIndex((c) => c === `incus --project agent-forge exec ${E1} -- install -d -o root -g root -m 755 -- /etc/forge`);
  const mk = calls.findIndex((c) => c.endsWith(`-- mkdir -m 755 -- ${MISSION_FILES_DIR}`));
  assert.ok(parent >= 0 && mk > parent, calls.join("\n"));
  assert.ok(!calls.some((c) => c.includes("file push") && c.includes("/home/aiuser")), calls.join("\n"));
});

// --------------------------------------------------------------- ask : une question pour l'humain (décision 35)

test("ask with nothing committed is accepted and copies nothing; its event carries the question and the recommended answer", async () => {
  hold(E1, held());
  setup([{ match: "rev-list --count origin/main..agent/T-1.1", stdout: "0\n" }]);
  const r = await call(E1, { op: "ask", text: "Which limit?", recommended: "100 per page" }) as unknown as { ok: boolean; id: number };
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(!mirrorFetch());
  const ev = await call(CONTROL, { op: "events", after: 0 });
  assert.deepEqual(ev, { ok: true, events: [{
    id: r.id, kind: "ask", executor: E1, ticket: "T-1", subtask: "T-1.1", text: "Which limit?", recommended: "100 per page", mission: "dev",
  }], last: r.id });
  // L'hôte ne libère pas : c'est l'orchestrateur qui le fait.
  assert.deepEqual(JSON.parse(keys(E1)[MISSION_KEY]), held());
});

test("ask with a type: the event carries it; a type outside the list is refused and journaled as refused (T-133)", async () => {
  hold(E1, held());
  setup([{ match: "rev-list --count origin/main..agent/T-1.1", stdout: "0\n" }]);
  const bad = await call(E1, { op: "ask", text: "Which limit?", type: "legal" });
  assert.equal(bad.ok, false);
  assert.match((bad as { error: string }).error, /type must be one of/);
  const r = await call(E1, { op: "ask", text: "Which limit?", type: "security" }) as unknown as { ok: boolean; id: number };
  assert.equal(r.ok, true, JSON.stringify(r));
  const ev = await call(CONTROL, { op: "events", after: 0 }) as unknown as { events: { type?: string }[] };
  assert.deepEqual(ev.events.map((e) => e.type), ["security"]);
});

test("ask with commits copies the branch to the team mirror; recommended is optional (null)", async () => {
  hold(E1, held());
  setup([{ match: "rev-list --count origin/main..agent/T-1.1", stdout: "2\n" }]);
  assert.equal((await call(E1, { op: "ask", text: "Which limit?" })).ok, true);
  assert.ok(mirrorFetch());
  const ev = await call(CONTROL, { op: "events", after: 0 }) as unknown as { events: { recommended: string | null }[] };
  assert.equal(ev.events[0].recommended, null);
});

test("ask on a dirty clone, without a mission, from the control, or holding a secret: refused, nothing journaled as ok", async () => {
  hold(E1, held());
  setup([{ match: "/workspace/web -c core.fsmonitor=false", stdout: " M a.ts\n" }]);
  const dirty = await call(E1, { op: "ask", text: "q" });
  assert.equal(dirty.ok, false);
  assert.match((dirty as { error: string }).error, /uncommitted changes/);
  setup();
  refused(await call(E2, { op: "ask", text: "q" }), /holds no mission/);
  assert.deepEqual(await call(CONTROL, { op: "ask", text: "q" }), { ok: false, error: "ask is not a verb of the control container" });
  const secret = await call(E1, { op: "ask", text: "q", recommended: "use tok-123" });
  assert.equal(secret.ok, false);
  assert.ok(!readFileSync(join(home, "api", "journal.jsonl"), "utf8").includes("tok-123"));
  assert.ok(d.journal.entries().every((e) => e.outcome === "refused"));
});

// T-48.10, règle 3 : un retrait par l'orchestrateur (`release` avec `publish`) ne perd pas un travail commité.
test("release with publish copies the unreturned commits to the team mirror first; an ordinary release copies nothing", async () => {
  hold(E1, held());
  setup([{ match: "rev-list --count origin/main..agent/T-1.1", stdout: "2\n" }]);
  assert.deepEqual(await call(CONTROL, { op: "release", to: E1, publish: true }), { ok: true });
  assert.ok(mirrorFetch());
  assert.equal(keys(E1)[MISSION_KEY], undefined);
  // Rien de commité : rien n'est copié, et la mission part.
  hold(E2, held());
  setup([{ match: "rev-list --count origin/main..agent/T-1.1", stdout: "0\n" }]);
  assert.deepEqual(await call(CONTROL, { op: "release", to: E2, publish: true }), { ok: true });
  assert.ok(!mirrorFetch());
  // Un `release` ordinaire ne copie rien.
  hold(E1, held());
  setup([{ match: "rev-list --count origin/main..agent/T-1.1", stdout: "2\n" }]);
  assert.deepEqual(await call(CONTROL, { op: "release", to: E1 }), { ok: true });
  assert.ok(!mirrorFetch());
  refused(await call(CONTROL, { op: "release", to: E1, publish: "yes" }), /publish must be true/);
  // Une copie refusée : la mission reste tenue, rien n'est libéré.
  hold(E1, held());
  hangs = ["fetch --no-tags src"];
  setup([{ match: "rev-list --count origin/main..agent/T-1.1", stdout: "2\n" }]);
  assert.equal((await call(CONTROL, { op: "release", to: E1, publish: true })).ok, false);
  assert.notEqual(keys(E1)[MISSION_KEY], undefined);
  hangs = [];
});

// Règle 1 : une instance arrêtée et marquée en pause ne démarre pas pour la copie du retrait.
test("release with publish on a stopped, paused executor copies nothing, starts nothing and keeps the mission", async () => {
  fake.addInstance("agent-forge", E1, { status: "Stopped", vm: true, config: {
    "user.forge.paused": JSON.stringify({ at: "2026-12-14T10:00:00.000Z", session: null }) } });
  hold(E1, held());
  setup([{ match: "rev-list --count origin/main..agent/T-1.1", stdout: "2\n" }]);
  refused(await call(CONTROL, { op: "release", to: E1, publish: true }), /stopped and paused/);
  assert.ok(!mirrorFetch());
  assert.notEqual(keys(E1)[MISSION_KEY], undefined);
  assert.equal(fake.instances.get("agent-forge")!.get(E1)!.status, "Stopped");
});

// --------------------------------------------------------------- no-object : rien à changer (T-48)

// Règle 6 : les deux cas du 17 décembre. Un replacement dont le commit est sauté, un correctif dont la
// cible n'existe plus : `done` refuse, `ask` n'est pas « rien à faire ». `no-object` les accepte, sans rien copier.
test("no-object with nothing committed (a dev, a rebase whose commit was skipped) is accepted, copies nothing, and its event carries the reason", async () => {
  hold(E1, held());
  setup([{ match: "rev-list --count origin/main..agent/T-1.1", stdout: "0\n" }]);
  const r = await call(E1, { op: "no-object", text: "The limit is already enforced in api.ts:12." }) as unknown as { ok: boolean; id: number };
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(!mirrorFetch());
  const ev = await call(CONTROL, { op: "events", after: 0 });
  assert.deepEqual(ev, { ok: true, events: [{
    id: r.id, kind: "no-object", executor: E1, ticket: "T-1", subtask: "T-1.1", text: "The limit is already enforced in api.ts:12.", mission: "dev",
  }], last: r.id });
  // L'hôte ne libère pas : c'est l'orchestrateur qui le fait.
  assert.deepEqual(JSON.parse(keys(E1)[MISSION_KEY]), held());
  // Le même cas, pour un rebase.
  hold(E2, rebaseHeld());
  setup([{ match: "rev-list --count", stdout: "0\n" }]);
  assert.equal((await call(E2, { op: "no-object", text: "Its only commit was skipped: already in its base." })).ok, true);
});

// Règle 1 : un exécuteur ne rend que sa propre mission ; la requête ne nomme aucune sous-tâche, l'hôte lit la sienne.
test("no-object: only the mission the caller holds; no mission, a QA, the control, an empty reason, a secret, a named sub-task: refused, nothing journaled as ok", async () => {
  hold(E1, held());
  setup();
  refused(await call(E2, { op: "no-object", text: "nothing to do" }), /holds no mission/);
  assert.equal((await call(E1, { op: "no-object", text: "nothing to do", subtask: "T-9.9" })).ok, false);
  assert.equal((await call(E1, { op: "no-object", text: "  " })).ok, false);
  assert.equal((await call(E1, { op: "no-object", text: "use tok-123" })).ok, false);
  assert.deepEqual(await call(CONTROL, { op: "no-object", text: "x" }), { ok: false, error: "no-object is not a verb of the control container" });
  hold(E2, qaHeld());
  refused(await call(E2, { op: "no-object", text: "nothing to test" }), /QA mission/);
  assert.ok(!readFileSync(join(home, "api", "journal.jsonl"), "utf8").includes("tok-123"));
  assert.ok(d.journal.entries().every((e) => e.outcome === "refused"));
  // Un clone avec des changements suivis n'est pas rendu sans objet : le travail non commité se tranche d'abord.
  setup([{ match: "/workspace/web -c core.fsmonitor=false", stdout: " M a.ts\n" }]);
  refused(await call(E1, { op: "no-object", text: "nothing to do" }), /uncommitted changes/);
});

// ------------------------------------------------------- les trois genres

test("a qa assign detaches the clone on team/<branch> as aiuser, records no branch, starts the session", async () => {
  const r = await call(CONTROL, { op: "assign", to: E1, mission: spec({ kind: "qa", subtask: "T-1.2", branch: "agent/T-1.2", base: "agent/T-1.1" }) });
  assert.deepEqual(r, { ok: true });
  const calls = joined();
  const sw = calls.find((c) => c.includes(`${GIT} switch`));
  assert.ok(sw?.endsWith("switch --detach team/agent/T-1.2"), calls.join("\n"));
  assert.ok(sw!.includes(`exec ${E1} --user 1001 --group 1001`), sw);
  assert.ok(calls.some((c) => c.endsWith(`${GIT} fetch team`)));
  assert.deepEqual(readBranchRecords(), []);
  assert.ok(calls.some((c) => c.includes("hc run") && c.includes("--cwd /workspace/web")));
  assert.equal(JSON.parse(keys(E1)[MISSION_KEY]).kind, "qa");
});

test("a qa assign on a clone with tracked changes, or on a branch the team mirror lacks, is refused", async () => {
  const qa = spec({ kind: "qa", subtask: "T-1.2", branch: "agent/T-1.2", base: "agent/T-1.1" });
  setup([{ match: "status --porcelain", stdout: " M a.ts\n" }]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: qa }), { ok: false, error:
    `${E1}: /workspace/web has 1 uncommitted change: commit or discard them before assigning a QA mission` });
  setup([absent("refs/remotes/team/agent/T-1.2")]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: qa }), { ok: false, error: "agent/T-1.2 is not in the team mirror of web" });
  assert.ok(!joined().some((c) => c.includes(" switch")));
  assert.equal(keys(E1)[MISSION_KEY], undefined);
});

test("a fix's dev mission works on the branch it fixes: its record keeps that sub-task; other branches and kinds are refused", async () => {
  setup([absent("refs/heads/agent/T-1.1")]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec({ subtask: "T-1.3", branch: "agent/T-1.1" }) }), { ok: true });
  assert.deepEqual(readBranchRecords(), [{ branch: "agent/T-1.1", repository: "web", ticket: "T-1", subtask: "T-1.1", base: "origin/main", executor: E1, builtOn: null }]);
  const assign = (m: unknown) => () => parseMissionRequest(JSON.stringify({ op: "assign", to: E1, mission: m }), "control", []);
  assert.throws(assign(spec({ subtask: "T-1.3", branch: "agent/T-2.1" })), /assign: mission\.branch must be agent\/<a sub-task of T-1>/);
  assert.throws(assign(spec({ kind: "rebase", subtask: "T-1.2", branch: "agent/T-1.1", base: "origin/main" })), /assign: branch must be agent\/T-1\.2/);
  assert.throws(assign({ ...spec(), kind: "review" }), /assign: mission\.kind must be "dev", "rebase", "qa", "recheck" or "consolidate"/);
});

// ------------------------------------------- ce sur quoi une branche est posée

const SHA = "1".repeat(40);
const OLD = "2".repeat(40);
const record = (base = "origin/main") =>
  recordBranch({ branch: "agent/T-1.1", repository: "web", ticket: "T-1", subtask: "T-1.1", base, executor: E1 });

// Le commit sur lequel la branche est posée vient des miroirs de l'hôte : la
// pointe de la base dans le miroir d'origine (ou d'équipe, pour une base
// empilée), un ancêtre de la branche copiée dans le miroir d'équipe. Ce que le
// clone dit de sa base n'y entre pas (règle 1).
const TEAM_BRANCH = "refs/heads/agent/T-1.1";
const teamAncestor = (x: string, y: string) => `git --git-dir=${repoTeamMirror("web")} merge-base --is-ancestor ${x} ${y}`;

test("a done records as builtOn its base's tip in the host's origin mirror, not the clone's, and its published ref", async () => {
  record();
  hold(E1, held());
  setup([{ match: "rev-list --count origin/main..agent/T-1.1", stdout: "2\n" },
    { match: "rev-parse --verify --quiet refs/remotes/origin/main", stdout: `${OLD}\n` },
    tipRule(repoOriginMirror("web"), "refs/heads/main", SHA)]);
  assert.deepEqual(await call(E1, { op: "done", report: "r" }), { ok: true, id: 1 });
  assert.equal(branchRecord("web", "agent/T-1.1")?.builtOn, SHA);
  const calls = joined();
  assert.ok(calls.some((c) => c.endsWith(teamAncestor(SHA, TEAM_BRANCH))), calls.join("\n"));
  const ref = calls.find((c) => c.endsWith(`${GIT} update-ref refs/forge/published/agent/T-1.1 refs/heads/agent/T-1.1`));
  assert.ok(ref?.includes(`exec ${E1} --user 1001 --group 1001`), calls.join("\n"));
});

test("a stacked done records as builtOn its base's tip in the host's team mirror", async () => {
  recordBranch({ branch: "agent/T-1.2", repository: "web", ticket: "T-1", subtask: "T-1.2", base: "agent/T-1.1", executor: E1 });
  hold(E1, held({ subtask: "T-1.2", branch: "agent/T-1.2", base: "agent/T-1.1" }));
  setup([{ match: "rev-list --count team/agent/T-1.1..agent/T-1.2", stdout: "1\n" },
    { match: "rev-parse --verify --quiet refs/remotes/team/agent/T-1.1", stdout: `${OLD}\n` },
    tipRule(repoTeamMirror("web"), TEAM_BRANCH, SHA)]);
  assert.deepEqual(await call(E1, { op: "done", report: "r" }), { ok: true, id: 1 });
  assert.equal(branchRecord("web", "agent/T-1.2")?.builtOn, SHA);
  assert.ok(joined().some((c) => c.endsWith(teamAncestor(SHA, "refs/heads/agent/T-1.2"))), joined().join("\n"));
});

test("a done whose copied branch does not hold the host's base tip leaves builtOn as it was", async () => {
  record();
  setBuiltOn("web", "agent/T-1.1", OLD);
  hold(E1, held());
  setup([{ match: "rev-list --count origin/main..agent/T-1.1", stdout: "2\n" },
    tipRule(repoOriginMirror("web"), "refs/heads/main", SHA), { match: teamAncestor(SHA, TEAM_BRANCH), code: 1 }]);
  assert.deepEqual(await call(E1, { op: "done", report: "r" }), { ok: true, id: 1 });
  assert.equal(branchRecord("web", "agent/T-1.1")?.builtOn, OLD);
});

// Le clone garde une vieille copie d'une branche qu'un rebase a réécrite
// ailleurs : s'il a tout rendu (sa branche est sa réf publiée), la branche
// repart du miroir d'équipe ; sinon, le refus d'aujourd'hui.
const published = (same: boolean): ExecRule => ({
  match: "rev-parse refs/heads/agent/T-1.1 refs/forge/published/agent/T-1.1", stdout: same ? "abc\nabc\n" : "abc\ndef\n",
});

test("a local branch equal to its published ref, diverged from the team mirror, is recreated from it, on the branch or off it", async () => {
  for (const rules of [
    [onBranch, notAncestor(TEAM, "HEAD"), notAncestor("HEAD", TEAM)],
    [{ match: "symbolic-ref --short HEAD", stdout: "main\n" }, notAncestor("agent/T-1.1", TEAM), notAncestor(TEAM, "agent/T-1.1")],
  ] as ExecRule[][]) {
    setup([...rules, published(true)]);
    assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
    assert.ok(joined().some((c) => c.endsWith(`${GIT} switch -C agent/T-1.1 team/agent/T-1.1`)), joined().join("\n"));
    await call(CONTROL, { op: "release", to: E1 });
  }
});

test("a local branch that differs from its published ref, diverged from the team mirror, is still refused", async () => {
  setup([onBranch, notAncestor(TEAM, "HEAD"), notAncestor("HEAD", TEAM), published(false)]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: false, error: DIVERGED });
  assert.ok(!joined().some((c) => c.includes(" switch")));
});

// T-74.3 : l'équipe a repris les commits signés de la livraison. Le clone qui porte l'ancienne branche non signée, sans
// l'avoir rendue (une question sans commit), a la même pointe en arbre : il repart du miroir, sans perte.
const sameTree = (same: boolean): ExecRule => ({
  match: "rev-parse refs/heads/agent/T-1.1^{tree} refs/remotes/team/agent/T-1.1^{tree}", stdout: same ? "t1\nt1\n" : "t1\nt2\n",
});

test("a diverged clone whose tip has the tree of team/<branch> (the signed commits taken back) restarts from it; one with another tree is refused", async () => {
  for (const rules of [
    [onBranch, notAncestor(TEAM, "HEAD"), notAncestor("HEAD", TEAM)],
    [{ match: "symbolic-ref --short HEAD", stdout: "main\n" }, notAncestor("agent/T-1.1", TEAM), notAncestor(TEAM, "agent/T-1.1")],
  ] as ExecRule[][]) {
    setup([...rules, published(false), sameTree(true)]);
    assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
    assert.ok(joined().some((c) => c.endsWith(`${GIT} switch -C agent/T-1.1 team/agent/T-1.1`)), joined().join("\n"));
    await call(CONTROL, { op: "release", to: E1 });
    setup([...rules, published(false), sameTree(false)]);
    assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: false, error: DIVERGED });
    assert.ok(!joined().some((c) => c.includes(" switch")), joined().join("\n"));
  }
});

// Un replacement interrompu (T-19) : la marque que l'hôte pose à l'attribution
// d'une mission de rebase dit que la branche du clone n'est que sa réécriture.
const MARK = "refs/forge/replacing/agent/T-1.1";
const marked = (yes: boolean): ExecRule => ({ match: `rev-parse --verify --quiet ${MARK}`, code: yes ? 0 : 1 });
const rebaseSpec = () => spec({ kind: "rebase" });
const switchedFromTeam = () => joined().some((c) => c.endsWith(`${GIT} switch -C agent/T-1.1 ${TEAM}`));

test("a finished replacement that was never handed back: the same rebase mission is assigned again, from the team mirror (the bug)", async () => {
  setup([onBranch, notAncestor(TEAM, "HEAD"), notAncestor("HEAD", TEAM), marked(true)]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: rebaseSpec() }), { ok: true });
  assert.ok(switchedFromTeam(), joined().join("\n"));
});

test("a replacement stopped in the middle (rebase in progress, detached, conflicts): aborted, then taken again from the team mirror, on the same executor or another", async () => {
  // Même exécuteur : la marque est là, HEAD détaché, la branche locale a divergé.
  setup([{ match: "symbolic-ref --short HEAD", code: 1 }, notAncestor("agent/T-1.1", TEAM), notAncestor(TEAM, "agent/T-1.1"), marked(true)]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: rebaseSpec() }), { ok: true });
  const abort = joined().findIndex((c) => c.endsWith(`${GIT} rebase --abort`));
  assert.ok(abort >= 0 && joined().findIndex((c) => c.endsWith(`${GIT} switch -C agent/T-1.1 ${TEAM}`)) > abort, joined().join("\n"));
  await call(CONTROL, { op: "release", to: E1 });
  // Un autre exécuteur : son clone n'a pas la branche, elle part du miroir.
  setup([absent("refs/heads/agent/T-1.1"), marked(false)]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E2, mission: rebaseSpec() }), { ok: true });
  assert.ok(joined().some((c) => c.includes(" switch -C agent/T-1.1 ") && c.includes(TEAM)), joined().join("\n"));
});

test("new work that was never handed back is never overwritten: no mark, or not a rebase mission, the refusal stays", async () => {
  const rules = [onBranch, notAncestor(TEAM, "HEAD"), notAncestor("HEAD", TEAM)];
  setup([...rules, marked(false)]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: rebaseSpec() }), { ok: false, error: DIVERGED });
  assert.ok(!joined().some((c) => c.includes(" switch") || c.endsWith("rebase --abort")), joined().join("\n"));
  // Une mission dev ne lit jamais la marque.
  setup([...rules, marked(true)]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: false, error: DIVERGED });
  assert.ok(!joined().some((c) => c.includes(" switch") || c.endsWith("rebase --abort")), joined().join("\n"));
});

test("the mark follows the branch: set for a rebase that starts on the mirror's tip, cleared by any other assignment", async () => {
  const tipRules: ExecRule[] = [
    { match: "rev-parse --verify --quiet HEAD", stdout: "aaa\n" },
    { match: `rev-parse --verify --quiet refs/remotes/${TEAM}`, stdout: "aaa\n" },
  ];
  setup([onBranch, ...tipRules]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: rebaseSpec() }), { ok: true });
  assert.ok(joined().some((c) => c.endsWith(`${GIT} update-ref ${MARK} HEAD`)), joined().join("\n"));
  await call(CONTROL, { op: "release", to: E1 });
  // Des commits non rendus au-delà du miroir : pas de marque.
  setup([onBranch, { match: "rev-parse --verify --quiet HEAD", stdout: "bbb\n" }, tipRules[1]]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: rebaseSpec() }), { ok: true });
  assert.ok(joined().some((c) => c.endsWith(`${GIT} update-ref -d ${MARK}`)) && !joined().some((c) => c.includes(`update-ref ${MARK}`)), joined().join("\n"));
  await call(CONTROL, { op: "release", to: E1 });
  // Une mission dev l'efface.
  setup([onBranch, ...tipRules]);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
  assert.ok(joined().some((c) => c.endsWith(`${GIT} update-ref -d ${MARK}`)), joined().join("\n"));
});

// ------------------------------------------------ le rendu selon le genre

test("a QA report is checked field by field, each refusal naming its field", () => {
  const qa = (v: unknown) => () => parseQaReport({ ticket: "T-1", ...(v as object) }, "T-1", ["tok-123"]);
  const defect = (over: Record<string, unknown> = {}) => ({ subtask: "T-1.1", text: "the list is empty", ...over });
  assert.throws(qa({ verdict: "ko", defects: [defect()], extra: 1 }), /qa: unknown field: "extra"/);
  assert.throws(qa({ verdict: "ko", defects: [] }), /qa\.defects: a ko report has 1 to 50 defects/);
  assert.throws(qa({ verdict: "ok", defects: [defect()], review: REVIEW, ...PIECES }), /qa\.defects: an ok report has no defect/);
  assert.throws(qa({ verdict: "ko", defects: [defect({ subtask: "T-2.1" })] }), /qa\.defects\[0\]\.subtask is not a sub-task of T-1/);
  assert.throws(qa({ verdict: "ko", defects: [defect(), defect({ text: "voici tok-123" })] }), /qa\.defects\[1\]\.text.*secret/);
  assert.throws(qa({ verdict: "ko", defects: Array.from({ length: 51 }, () => defect()) }), /qa\.defects: at most 50 defects/);
  assert.throws(qa({ verdict: "maybe", defects: [] }), /qa\.verdict must be "ok" or "ko"/);
  assert.deepEqual(parseQaReport({ ticket: "T-1", verdict: "ko", defects: [defect(), defect({ subtask: null })] }, "T-1", []),
    { verdict: "ko", defects: [defect(), defect({ subtask: null })], ran: [] });
});

// Décision du mainteneur, après la recette des briefs : une QA ne rend pas ok
// sans avoir lancé ce que le ticket change.
// Après T-21 : le compte rendu porte l'id de son ticket ; celui d'un autre ticket est refusé.
test("a QA report names its ticket: another ticket's report is refused, naming the one expected", () => {
  const ran = ["npm start, then the page"];
  const prs = [{ subtask: "T-21.1", title: "feat: x", body: "b" }];
  assert.throws(() => parseQaReport({ ticket: "T-20", verdict: "ok", defects: [], ran, prs, review: REVIEW, ...PIECES }, "T-21", []),
    /done: qa\.ticket is T-20: this mission is the QA of T-21/);
  assert.throws(() => parseQaReport({ verdict: "ok", defects: [], ran, prs, review: REVIEW, ...PIECES }, "T-21", []), /qa\.ticket must be T-21/);
  assert.deepEqual(parseQaReport({ ticket: "T-21", verdict: "ok", defects: [], ran, prs, review: REVIEW, ...PIECES }, "T-21", []), { verdict: "ok", defects: [], ran, prs, review: REVIEW, ...PIECES });
});

test("a QA report's ran: an ok needs 1 to 20 one-line entries; a ko may leave it empty", () => {
  const qa = (v: unknown) => () => parseQaReport({ ticket: "T-1", prs: PRS, review: REVIEW, ...(v as object) }, "T-1", ["tok-123"]);
  for (const ok of [{ verdict: "ok", defects: [] }, { verdict: "ok", defects: [], ran: [] }]) {
    assert.throws(qa(ok), /qa\.ran: an ok verdict lists/);
  }
  const ran = ["npm run dev, then the cart page in Chrome: added two items, removed one", "curl POST /api/cart: 201"];
  assert.deepEqual(parseQaReport({ ticket: "T-1", verdict: "ok", defects: [], ran, prs: PRS, review: REVIEW, ...PIECES }, "T-1", []), { verdict: "ok", defects: [], ran, prs: PRS, review: REVIEW, ...PIECES });
  assert.deepEqual(parseQaReport({ ticket: "T-1", verdict: "ko", defects: [{ subtask: null, text: "slow" }], ran: [] }, "T-1", []).ran, []);
  assert.throws(qa({ verdict: "ok", defects: [], ran: ["two\nlines"] }), /qa\.ran\[0\] must be one line/);
  assert.throws(qa({ verdict: "ok", defects: [], ran: Array.from({ length: 21 }, () => "x") }), /qa\.ran holds at most 20 entries/);
  assert.throws(qa({ verdict: "ok", defects: [], ran: ["ran with tok-123"] }), /qa\.ran\[0\].*secret/);
});

// T-52 (règle 2 : le contrat du rapport). Un ok porte la relecture de la pile ; les champs
// sont optionnels pour un ko et pour un rapport d'avant ; un constat se prouve.
test("a QA report's review: an ok without it is refused, a ko needs none, a finding names its file, line and scenario", () => {
  const ran = ["npm start, then the page"];
  const base = { ticket: "T-1", defects: [], ran, prs: PRS };
  const parse = (v: unknown) => () => parseQaReport({ ...base, ...(v as object) }, "T-1", ["tok-123"]);
  assert.throws(parse({ verdict: "ok" }), /qa\.review: an ok verdict carries the review of the whole stack/);
  assert.throws(parse({ verdict: "ok", review: { ...REVIEW, commit: "abc" } }), /qa\.review\.commit must be the full sha/);
  assert.throws(parse({ verdict: "ok", review: { ...REVIEW, extra: 1 } }), /unknown field: "extra"/);
  const finding = (over: Record<string, unknown> = {}) => ({ subtask: "T-1.1", file: "src/a.ts", line: 4, text: "x fails when y", ...over });
  assert.throws(parse({ verdict: "ok", ...PIECES, review: { ...REVIEW, findings: [finding()] } }), /an ok report has no defect and no review finding/);
  assert.throws(parse({ verdict: "ko", prs: undefined, review: { ...REVIEW, findings: [finding({ line: 0 })] } }), /findings\[0\]\.line must be a line number/);
  assert.throws(parse({ verdict: "ko", prs: undefined, review: { ...REVIEW, findings: [finding({ file: "" })] } }), /findings\[0\]\.file must be one line/);
  assert.throws(parse({ verdict: "ko", prs: undefined, review: { ...REVIEW, findings: [finding({ subtask: "T-2.1" })] } }), /is not a sub-task of T-1/);
  assert.throws(parse({ verdict: "ko", prs: undefined, review: { ...REVIEW, findings: [finding({ text: "tok-123" })] } }), /secret/);
  // Un ko sans défaut lancé mais avec un constat prouvé passe ; sans l'un ni l'autre, non.
  assert.equal(parse({ verdict: "ko", prs: undefined, review: { ...REVIEW, findings: [finding()] } })().review?.findings.length, 1);
  assert.throws(parse({ verdict: "ko", prs: undefined, review: REVIEW }), /a ko report has 1 to 50 defects/);
  // Un ko peut n'avoir rien relu (arrêt de la QA) ; un rapport d'avant garde sa forme.
  assert.deepEqual(parse({ verdict: "ko", prs: undefined, defects: [{ subtask: null, text: "slow" }] })(),
    { verdict: "ko", defects: [{ subtask: null, text: "slow" }], ran });
});

test("a QA report's required reviews and attention points are checked; a ko required review gives its findings", () => {
  const base = { ticket: "T-1", verdict: "ok", defects: [], ran: ["x"], prs: PRS, review: REVIEW, ...PIECES };
  const parse = (v: unknown) => () => parseQaReport({ ...base, ...(v as object) }, "T-1", ["tok-123"]);
  const req = (over: Record<string, unknown> = {}) => ({ name: "security", commit: TOP, verdict: "ok", findings: [], ...over });
  assert.deepEqual(parse({ required: [req()] })().required, [req()]);
  assert.throws(parse({ required: [req({ commit: "main" })] }), /qa\.required\[0\]\.commit must be the full sha/);
  assert.throws(parse({ required: [req({ verdict: "ko" })] }), /a ko review gives its findings/);
  assert.throws(parse({ required: [req({ verdict: "maybe" })] }), /verdict must be "ok" or "ko"/);
  assert.throws(parse({ attention: ["two\nlines"] }), /qa\.attention\[0\] must be one line/);
  assert.deepEqual(parse({ attention: ["a sensitive file is touched"] })().attention, ["a sensitive file is touched"]);
});

// T-113 (règle 2 : le contrat de `observations`, entre l'exécuteur et l'hôte). Une liste, vide dans le cas normal et alors
// omise ; chaque texte passe les contrôles des autres textes du rapport ; `urgent` ne vaut que pour une faille.
test("a QA report's observations: accepted with their fields, empty is omitted, bounded, secrets and unknown fields refused", () => {
  const base = { ticket: "T-1", verdict: "ok", defects: [], ran: ["x"], prs: PRS, review: REVIEW, ...PIECES };
  const parse = (v: unknown) => () => parseQaReport({ ...base, ...(v as object) }, "T-1", ["tok-123"]);
  const obs = (over: Record<string, unknown> = {}) => ({ kind: "old-defect", title: "Old rounding", files: ["src/a.ts"], text: "It rounds down.\nIt predates the ticket.", ...over });
  // Accepté, `urgent` ramené à false ; sans fichier, accepté.
  assert.deepEqual(parse({ observations: [obs(), obs({ kind: "idea", files: undefined })] })().observations, [
    { kind: "old-defect", title: "Old rounding", files: ["src/a.ts"], text: "It rounds down.\nIt predates the ticket.", urgent: false },
    { kind: "idea", title: "Old rounding", files: [], text: "It rounds down.\nIt predates the ticket.", urgent: false },
  ]);
  // Une liste vide est le cas normal : le champ est omis (un orchestrateur d'avant ne le connaît pas).
  assert.equal("observations" in parse({ observations: [] })(), false);
  assert.equal("observations" in parse({})(), false);
  assert.throws(parse({ observations: Array.from({ length: 6 }, () => obs()) }), /holds at most 5 entries/);
  assert.throws(parse({ observations: obs() }), /must be a list/);
  assert.throws(parse({ observations: [obs({ extra: 1 })] }), /unknown field: "extra"/);
  assert.throws(parse({ observations: [obs({ kind: "minor" })] }), /kind must be one of/);
  assert.throws(parse({ observations: [obs({ title: "two\nlines" })] }), /title must be one non-empty line/);
  assert.throws(parse({ observations: [obs({ title: "## Needs your attention" })] }), /must not start with #/);
  assert.throws(parse({ observations: [obs({ title: "--" })] }), /title says nothing/);
  assert.throws(parse({ observations: [obs({ title: "a".repeat(301) })] }), /title is longer than 300 bytes/);
  assert.throws(parse({ observations: [obs({ text: "a".repeat(8193) })] }), /text is longer than 8192 bytes/);
  assert.throws(parse({ observations: [obs({ files: ["two\nlines"] })] }), /files\[0\] must be one line/);
  assert.throws(parse({ observations: [obs({ files: Array.from({ length: 11 }, () => "a.ts") })] }), /at most 10 files/);
  // Un secret ou une valeur de l'hôte, où que ce soit : le rapport est refusé.
  for (const k of ["title", "text"]) assert.throws(parse({ observations: [obs({ [k]: "uses tok-123" })] }), /secret/);
  assert.throws(parse({ observations: [obs({ files: ["tok-123.ts"] })] }), /secret/);
  // `urgent` : une faille seulement.
  assert.equal(parse({ observations: [obs({ kind: "vulnerability", urgent: true })] })().observations?.[0]?.urgent, true);
  for (const kind of ["old-defect", "improvement", "idea"]) assert.throws(parse({ observations: [obs({ kind, urgent: true })] }), /urgent is only for a vulnerability/);
  assert.throws(parse({ observations: [obs({ urgent: "yes" })] }), /urgent must be true or false/);
  // `followUp` n'existe plus : le refus dit où va ce qui ne retient pas le ticket.
  assert.throws(parse({ followUp: null }), /qa\.followUp is gone.*qa\.observations/);
});

// T-52 (règle 3 : forge, pas l'agent, juge le sommet). Un verdict d'un commit qui n'est plus le sommet ne vaut pas.
test("a QA ok whose review or required review covers another commit than the top of the stack is refused; a ko is kept", async () => {
  const tipRule = { match: "rev-parse --verify --quiet refs/heads/agent/T-1.2", stdout: `${TOP}\n` };
  const ok = (over: Record<string, unknown> = {}) => ({ ticket: "T-1", verdict: "ok", defects: [], ran: ["x"], prs: PRS, review: REVIEW, ...PIECES, ...over });
  hold(E1, qaHeld());
  setup([tipRule]);
  assert.deepEqual(await call(E1, { op: "done", report: "r", qa: ok() }), { ok: true, id: 1 });
  const older = "b".repeat(40);
  refused(await call(E1, { op: "done", report: "r", qa: ok({ review: { ...REVIEW, commit: older } }) }), /qa\.review covers bbbbbbbbbbbb, not the top of the stack/);
  refused(await call(E1, { op: "done", report: "r", qa: ok({ required: [{ name: "security", commit: older, verdict: "ok", findings: [] }] }) }), /qa\.required "security" covers bbbbbbbbbbbb/);
  assert.equal(d.journal.entries().filter((e) => e.outcome === "ok").length, 1);
  assert.deepEqual(await call(E1, { op: "done", report: "r", qa: { ...KO, review: { ...REVIEW, commit: older } } }), { ok: true, id: 4 });
});

// T-52 (règle 2 : ce que l'hôte écrit, l'orchestrateur le relit) : le rapport complet fait l'aller-retour du journal.
test("a QA done carrying the review fields reaches the orchestrator's client unchanged", async () => {
  const qa = {
    ticket: "T-1", verdict: "ok", defects: [], ran: ["x"], prs: PRS, review: { ...REVIEW, notRead: ["docs/big.md"], deduced: ["a race, unproven"] }, ...PIECES,
    required: [{ name: "security", commit: TOP, verdict: "ok", findings: [] }], attention: ["a sensitive file is touched"],
    observations: [{ kind: "vulnerability", title: "Old check", files: ["src/a.ts"], text: "It predates the ticket.", urgent: true }],
  };

  hold(E1, qaHeld());
  setup([{ match: "rev-parse --verify --quiet refs/heads/agent/T-1.2", stdout: `${TOP}\n` }]);
  assert.deepEqual(await call(E1, { op: "done", report: "r", qa }), { ok: true, id: 1 });
  const { ticket: _t, ...stored } = qa;
  await withHost(async (host) => assert.deepEqual(((await host.events(0)).events[0] as { qa?: unknown }).qa, { ...stored, tourState: { state: "none", cause: "not-rendered" } }));
});

// T-113 (règle 2) : un rapport sans observation n'en porte pas le champ, pour un orchestrateur d'avant qui le refuserait.
test("a QA done without observation reaches the orchestrator's client without the field", async () => {
  const qa = { ticket: "T-1", verdict: "ok", defects: [], ran: ["x"], prs: PRS, review: REVIEW, ...PIECES, observations: [] };
  hold(E1, qaHeld());
  setup([{ match: "rev-parse --verify --quiet refs/heads/agent/T-1.2", stdout: `${TOP}\n` }]);
  assert.deepEqual(await call(E1, { op: "done", report: "r", qa }), { ok: true, id: 1 });
  await withHost(async (host) => assert.equal("observations" in ((await host.events(0)).events[0] as { qa: object }).qa, false));
});

// T-85 (règle 6, un bug arrivé : #601 à #603 sont parties avec chaque mot entre accents graves mangé par le shell).
test("a QA report refuses a pull request text a shell ate words from, and accepts the right text of the same stack", () => {
  const ran = ["npm start, then the page"];
  const ok = (body: string) => () => parseQaReport({ ticket: "T-1", verdict: "ok", defects: [], ran, review: REVIEW, ...PIECES, prs: [{ subtask: "T-1.1", title: "feat: x", body }] }, "T-1", []);
  // #602 as published, and an item and a sentence the same way.
  assert.throws(ok("Needs your attention\n\nCritical files touched: , , , : human review"), /qa\.prs\[0\]\.body has a hole.*quoted heredoc/);
  assert.throws(ok("Fixes an  session that never ends"), /qa\.prs\[0\]\.body has a double space.*small edit/);
  assert.throws(ok("Files:\n- \n- a.ts"), /empty list item/);
  // A long run of commas is still refused as a hole. The linear cost is held by the shape of
  // the expression (one pass, no nested quantifier, noted in pr-text.ts), not by the clock.
  assert.throws(ok(",".repeat(19_000) + "x"), /a hole/);
  const right = "Critical files touched: `a.ts`, `b.ts`, `c.ts` : human review\n\n- an `error` session ends\n\n```\nx  =  1\n```\n\n1.  one";
  assert.equal(ok(right)().prs?.[0]?.body, right);
});

// T-49 (règles 1 et 3 : un texte écrit par un agent part sous le nom de l'humain) : ce que l'hôte
// vérifie des textes de pull request d'une QA ; la pile à couvrir, l'orchestrateur la vérifie.
test("a QA report's pull request texts: an ok carries them, once per sub-task of its ticket, one-line title, bounded, no secret; a ko writes none", () => {
  const ran = ["npm start, then the page"];
  const ok = (prs: unknown) => () => parseQaReport({ ticket: "T-1", verdict: "ok", defects: [], ran, review: REVIEW, ...PIECES, ...(prs === undefined ? {} : { prs }) }, "T-1", ["tok-123"]);
  const text = (over: Record<string, unknown> = {}) => ({ subtask: "T-1.1", title: "feat: x", body: "why and what", ...over });
  // Que la pile attende un texte, `handBack` le tranche contre ses `ships` (une pile vide n'en attend aucun).
  assert.equal("prs" in ok(undefined)(), false);
  assert.throws(ok("nope"), /qa\.prs must be a list/);
  assert.throws(ok([text({ subtask: "T-2.1" })]), /qa\.prs\[0\]\.subtask is not a sub-task of T-1/);
  assert.throws(ok([text(), text({ title: "again" })]), /qa\.prs\[1\]: T-1\.1 has two texts/);
  assert.throws(ok([text({ title: "two\nlines" })]), /qa\.prs\[0\]\.title must be one non-empty line/);
  assert.throws(ok([text({ title: "x".repeat(201) })]), /title is longer than 200/);
  assert.throws(ok([text({ body: "x".repeat(PR_BODY_MAX + 1) })]), new RegExp(`body is longer than ${PR_BODY_MAX}`));
  assert.throws(ok([text({ body: " " })]), /qa\.prs\[0\]\.body must be a non-empty string/);
  assert.throws(ok([text({ body: "uses tok-123" })]), /qa\.prs\[0\]\.body.*secret/);
  // Un titre que `parseProposal` retirerait de son dièse ou de son `title:` serait lu autrement qu'écrit : refusé, avec la raison.
  assert.throws(ok([text({ title: "# feat: x" })]), /qa\.prs\[0\]\.title must be the title itself.*starts with #/);
  for (const bad of ["--", "...", "\u200b"]) assert.throws(ok([text({ title: bad })]), /qa\.prs\[0\]\.title says nothing/);
  assert.throws(ok([text({ title: "Title: feat: x" })]), /qa\.prs\[0\]\.title must be the title itself/);
  assert.throws(ok([text({ extra: 1 })]), /unknown field: "extra"/);
  assert.throws(ok(Array.from({ length: 51 }, (_, i) => text({ subtask: `T-1.${i + 1}` }))), /at most 50 texts/);
  assert.deepEqual(ok([text()])().prs, [text()]);
  const ko = (prs: unknown) => () => parseQaReport({ ticket: "T-1", verdict: "ko", defects: [{ subtask: null, text: "slow" }], prs }, "T-1", []);
  assert.throws(ko([text()]), /a ko report writes no pull request text/);
  // Contract with an older orchestrator (rule 2): an empty list is not journaled, it would be an unknown field for it.
  assert.equal("prs" in ko([])(), false);
  assert.equal("prs" in ko(undefined)(), false);
});

// The boundary and `forge ship` read one text the same way (spec T-59, rule 2): same cleaning, same unit.
test("a QA report's pull request texts are cleaned and counted like forge ship does: invisible title refused, bounds in code points", async () => {
  const { cleanPrText, prTextProblems } = await import("../workstation/src/services/git/pr-text.ts");
  const ran = ["npm start"];
  const send = (title: string, body: string) => () =>
    parseQaReport({ ticket: "T-1", verdict: "ok", defects: [], ran, review: REVIEW, ...PIECES, prs: [{ subtask: "T-1.1", title, body }] }, "T-1", []);
  // A title that cleans to nothing is refused with its reason.
  for (const t of ["\u200b\u200d", "\u001b\u0007", "\u2060 \ufeff", "\u034f\ufe0e"]) {
    assert.equal(cleanPrText({ title: t, body: "b" }).title, "");
    assert.throws(send(t, "b"), /title says nothing: once cleaned it is empty/);
  }
  // At the bound, accepted on both sides; one past it, refused on both sides. Outside the basic plane a character counts one.
  for (const unit of ["x", "\u{1F600}"]) {
    for (const [n, ok] of [[PR_BODY_MAX, true], [PR_BODY_MAX + 1, false]] as const) {
      const body = unit.repeat(n);
      const host = (() => { try { send("feat: x", body)(); return true; } catch { return false; } })();
      const ship = prTextProblems(cleanPrText({ title: "feat: x", body })).length === 0;
      assert.deepEqual([host, ship], [ok, ok], `${unit} x ${n}`);
    }
    for (const [n, ok] of [[200, true], [201, false]] as const) {
      const title = (unit === "x" ? "x" : "\u{10400}").repeat(n); // a letter: a title of symbols only says nothing
      const host = (() => { try { send(title, "b")(); return true; } catch { return false; } })();
      const ship = prTextProblems(cleanPrText({ title, body: "b" })).length === 0;
      assert.deepEqual([host, ship], [ok, ok], `title ${unit} x ${n}`);
    }
  }
  // The host hands on the cleaned text.
  assert.deepEqual(send("feat:\u200b x", "a\u001bb")().prs, [{ subtask: "T-1.1", title: "feat: x", body: "ab" }]);
});

test("a dev done cannot carry pull request texts: only the QA of a ticket deposits them", async () => {
  hold(E1, held());
  setup([{ match: "rev-list --count origin/main..agent/T-1.1", stdout: "2\n" }]);
  assert.deepEqual(await call(E1, { op: "done", report: "r", qa: { ticket: "T-1", verdict: "ok", defects: [], ran: ["x"], prs: PRS, review: REVIEW, ...PIECES } }), { ok: false, error: "this is not a QA mission" });
  hold(E1, held({ kind: "qa", ticket: "T-2", subtask: "T-2.2", branch: "agent/T-2.2", base: "agent/T-2.1" }));
  refused(await call(E1, { op: "done", report: "r", qa: { ticket: "T-1", verdict: "ok", defects: [], ran: ["x"], prs: PRS, review: REVIEW, ...PIECES } }), /qa\.ticket is T-1: this mission is the QA of T-2/);
});

// T-49 (règle 2) : la pile de la mission de QA est tenue par l'hôte, qui refuse au done un ok sans
// le texte d'une de ses sous-tâches, en la nommant ; un ok complet passe.
test("a QA ok without the text of a sub-task of its stack is refused at done, naming it; a complete ok passes", async () => {
  hold(E1, held({ kind: "qa", subtask: "T-1.2", branch: "agent/T-1.2", base: "agent/T-1.1" }));
  keys(E1)[QA_SHIPS_KEY] = JSON.stringify(["T-1.1", "T-1.2"]);
  setup([{ match: "rev-parse --verify --quiet refs/heads/agent/T-1.2", stdout: `${TOP}\n` }]);
  const ok = (prs: unknown) => ({ ticket: "T-1", verdict: "ok", defects: [], ran: ["npm start"], prs, review: REVIEW, ...PIECES });
  refused(await call(E1, { op: "done", qa: ok([PRS[0]]) }), /qa\.prs: the pull request text of T-1\.2 is missing/);
  assert.equal((await call(E1, { op: "done", qa: ok(PRS) })).ok, true);
});

// T-59 point 7 (rule 2): a stack with nothing left to ship (all merged) expects no text; a mission that
// records no stack keeps the old rule, an ok carries at least one text.
test("a QA ok on an empty stack passes without text; with no recorded stack it still needs one", async () => {
  hold(E1, held({ kind: "qa", subtask: "T-1.2", branch: "agent/T-1.2", base: "agent/T-1.1" }));
  keys(E1)[QA_SHIPS_KEY] = "[]";
  setup([{ match: "rev-parse --verify --quiet refs/heads/agent/T-1.2", stdout: `${TOP}\n` }]);
  const ok = (prs?: unknown) => ({ ticket: "T-1", verdict: "ok", defects: [], ran: ["npm start"], review: REVIEW, ...PIECES, ...(prs === undefined ? {} : { prs }) });
  assert.equal((await call(E1, { op: "done", qa: ok() })).ok, true);
  hold(E1, held({ kind: "qa", subtask: "T-1.2", branch: "agent/T-1.2", base: "agent/T-1.1" }));
  delete keys(E1)[QA_SHIPS_KEY];
  refused(await call(E1, { op: "done", qa: ok() }), /qa\.prs: .*none given.*--pr-texts-file/);
  assert.equal((await call(E1, { op: "done", qa: ok(PRS) })).ok, true);
});

// T-59 point 6 (rule 3): the stack key is set inside the `try` that clears the mission key: an Incus
// failure there leaves neither key behind.
test("a QA assign whose stack key cannot be recorded leaves no mission key and no stack key", async () => {
  setup([absent("refs/remotes/team/agent/T-1.2"), absent("refs/heads/agent/T-1.2"), { match: `${E1} ${QA_SHIPS_KEY}`, code: 1, stderr: "incus down" }]);
  const r = await call(CONTROL, { op: "assign", to: E1, mission: spec({ kind: "qa", subtask: "T-1.2", branch: "agent/T-1.2", base: "agent/T-1.1", ships: ["T-1.1", "T-1.2"] }) });
  assert.equal(r.ok, false);
  assert.equal(keys(E1)[MISSION_KEY], undefined);
  assert.equal(keys(E1)[QA_SHIPS_KEY], undefined);
});

test("a QA assign records its stack, and one that is not a QA's or not the ticket's is refused", () => {
  const assign = (m: unknown) => () => parseMissionRequest(JSON.stringify({ op: "assign", to: E1, mission: m }), "control", []);
  assert.throws(assign(spec({ ships: ["T-1.1"] })), /ships goes with a QA mission only/);
  assert.throws(assign(spec({ kind: "qa", ships: ["T-2.1"] })), /mission\.ships must be a list/);
});

const qaHeld = () => held({ kind: "qa", subtask: "T-1.2", branch: "agent/T-1.2", base: "agent/T-1.1" });
const recheckHeld = () => held({ kind: "recheck", subtask: "T-1.2", branch: "agent/T-1.2", base: "origin/main" });
const rebaseHeld = () => held({ kind: "rebase", subtask: "T-1.2", branch: "agent/T-1.2", base: "agent/T-1.1" });
const KO = { ticket: "T-1", verdict: "ko", defects: [{ subtask: "T-1.1", text: "empty" }, { subtask: null, text: "slow" }] };

test("a QA done with a valid ko report copies nothing, and its event carries the kind and the defects", async () => {
  hold(E1, qaHeld());
  assert.deepEqual(await call(E1, { op: "done", report: "ran it", qa: KO }), { ok: true, id: 1 });
  assert.ok(!ctx.calls.some((c) => c[0] === "git" && c.includes("fetch")), joined().join("\n"));
  const ev = await call(CONTROL, { op: "events", after: 0 });
  assert.deepEqual(ev, { ok: true, last: 1, events: [{
    id: 1, kind: "done", executor: E1, ticket: "T-1", subtask: "T-1.2", branch: "agent/T-1.2", report: "ran it", mission: "qa", qa: { verdict: KO.verdict, defects: KO.defects, ran: [] },
  }] });
  // T-59 (rule 2): the journaled ko has no `prs`; the orchestrator's reader fills an empty list.
  await withHost(async (host) => assert.deepEqual((await host.events(0)).events[0], { ...(ev as { events: { qa: object }[] }).events[0], qa: { ...(ev as { events: { qa: object }[] }).events[0]!.qa, prs: [] } }));
});

test("a QA done without its report, a dev done carrying a report of QA: refused", async () => {
  hold(E1, qaHeld());
  refused(await call(E1, { op: "done" }), /--qa-report-file/);
  hold(E1, held());
  setup([{ match: "rev-list --count origin/main..agent/T-1.1", stdout: "2\n" }]);
  assert.deepEqual(await call(E1, { op: "done", report: "r", qa: KO }), { ok: false, error: "this is not a QA mission" });
  assert.ok(d.journal.entries().every((e) => e.outcome !== "ok"));
});

test("a recheck assign is refused (T-154: the mission is retired), a recheck mission already held is still served", async () => {
  refused(await call(CONTROL, { op: "assign", to: E1, mission: spec({ kind: "recheck", subtask: "T-1.2", branch: "agent/T-1.2", base: "origin/main" }) }), /recheck" is retired/);
  assert.deepEqual(readBranchRecords(), []);
  assert.equal(keys(E1)[MISSION_KEY], undefined);
});

test("a recheck done copies nothing and carries its report and its kind; it takes no QA report, no ask, no no-object", async () => {
  hold(E1, recheckHeld());
  refused(await call(E1, { op: "done", report: "r", qa: KO }), /not a QA mission/);
  refused(await call(E1, { op: "ask", text: "which?" }), /recheck mission ends with forge-team done/);
  refused(await call(E1, { op: "no-object", text: "nothing" }), /recheck mission ends with forge-team done/);
  assert.deepEqual(await call(E1, { op: "done", report: "Verdict: replace\nReason: x" }), { ok: true, id: 4 });
  assert.ok(!ctx.calls.some((c) => c[0] === "git" && c.includes("fetch")), joined().join("\n"));
  const ev = (await call(CONTROL, { op: "events", after: 0 })) as unknown as { events: { mission: string; qa: unknown; report: string }[] };
  assert.deepEqual(ev.events.map((e) => [e.mission, e.qa, e.report]), [["recheck", null, "Verdict: replace\nReason: x"]]);
});

test("a recheck done on a clone with tracked changes is refused: it can only discard them", async () => {
  hold(E1, recheckHeld());
  setup([{ match: "/workspace/web -c core.fsmonitor=false", stdout: " M a.ts\n" }]);
  refused(await call(E1, { op: "done", report: "Verdict: replace" }), /discard them/);
});

test("a rebase done must stand on its base's tip, with a commit beyond it: refused and nothing copied otherwise", async () => {
  hold(E1, rebaseHeld());
  setup([notAncestor("team/agent/T-1.1", "agent/T-1.2"), { match: "rev-list --count", stdout: "1\n" }]);
  refused(await call(E1, { op: "done", report: "r" }), /does not stand on agent\/T-1\.1/);
  assert.ok(!ctx.calls.some((c) => c[0] === "git" && c.includes("fetch")));
  // Rendu vide : rien au-delà de la base, rien de copié.
  setup([{ match: "rev-list --count", stdout: "0\n" }]);
  refused(await call(E1, { op: "done", report: "r" }), /nothing committed on agent\/T-1\.2 beyond agent\/T-1\.1.*no-object/);
  assert.ok(!ctx.calls.some((c) => c[0] === "git" && c.includes("fetch") && c.includes("src")));
  // T-154 : le rendu entre sous une réf d'attente, est jugé, puis la branche avance sur ce commit (host/tests/replacement-done.test.ts).
  setup([{ match: "rev-list --count", stdout: "1\n" }, { match: "rev-parse --verify --quiet refs/forge/candidate/agent/T-1.2", stdout: `${"c".repeat(40)}\n` }]);
  d.replacementCheck = async () => ({ kind: "checked", replayed: 1, onTop: 0 });
  // Les refus d'avant ont pris les ids 1 et 2 du journal.
  assert.deepEqual(await call(E1, { op: "done", report: "no conflict" }), { ok: true, id: 3 });
  assert.ok(ctx.calls.some((c) => c[0] === "git" && c.at(-1) === "+refs/heads/agent/T-1.2:refs/forge/candidate/agent/T-1.2"));
  assert.ok(ctx.calls.some((c) => c.includes("update-ref") && c.includes("refs/heads/agent/T-1.2") && c.includes("c".repeat(40))));
  const ev = await call(CONTROL, { op: "events", after: 0 }) as unknown as { events: { mission: string }[] };
  assert.equal(ev.events[0].mission, "rebase");
});

// ------------------------------------------------------------- le verbe stack

const tipRule = (mirror: string, ref: string, sha: string | null): ExecRule => ({
  match: `--git-dir=${mirror} rev-parse --verify --quiet ${ref}`, ...(sha === null ? { code: 1 } : { stdout: `${sha}\n` }),
});
// T-148 : `tip` (la pointe de la branche) est testé à part ; les autres lectures de `stack` la mettent de côté.
const bare = (r: unknown): unknown => {
  const o = r as { branches?: { tip?: string }[] };
  return o.branches === undefined ? r : { ...o, branches: o.branches.map(({ tip: _tip, ...rest }) => rest) };
};
const STACK = [
  { repository: "web", branch: "agent/T-1.1", base: "origin/main" },
  { repository: "web", branch: "agent/T-1.2", base: "agent/T-1.1" },
];

test("stack: each branch against the tip of its base today, from the host's mirrors, without a journal line", async () => {
  const TEAM_TIP = "3".repeat(40);
  recordBranch({ branch: "agent/T-1.1", repository: "web", ticket: "T-1", subtask: "T-1.1", base: "origin/main", executor: E1 });
  setBuiltOn("web", "agent/T-1.1", SHA);
  recordBranch({ branch: "agent/T-1.2", repository: "web", ticket: "T-1", subtask: "T-1.2", base: "agent/T-1.1", executor: E2 });
  setBuiltOn("web", "agent/T-1.2", OLD);
  setup([tipRule(repoOriginMirror("web"), "refs/heads/main", SHA), tipRule(repoTeamMirror("web"), "refs/heads/agent/T-1.1", TEAM_TIP)]);
  const read = (await call(CONTROL, { op: "stack", branches: STACK })) as unknown as { branches: { tip?: string }[] };
  assert.equal(read.branches[0]!.tip, TEAM_TIP);
  assert.deepEqual(bare(read), { ok: true, branches: [
    { branch: "agent/T-1.1", current: true, builtOn: SHA, behind: false },
    { branch: "agent/T-1.2", current: false, builtOn: OLD, behind: false },
  ] });
  assert.ok(ctx.calls.every((c) => c[0] !== "incus"), joined().join("\n"));
  assert.deepEqual(d.journal.entries(), []);
  await withHost(async (host) => assert.deepEqual((await host.stack(STACK)).map((x) => x.current), [true, false]));
});

// Décision 48 : une branche sans fiche est derrière sa base ; seule la fusion
// d'essai qui entre en conflit la dit à rebaser.
test("stack: a branch without a record is behind, not current when its trial merge conflicts; one the team mirror lacks is refused; an executor may not ask", async () => {
  setup([tipRule(repoOriginMirror("web"), "refs/heads/main", SHA), { match: `git --git-dir=${repoOriginMirror("web")} merge-base --is-ancestor`, code: 1 }, { match: "merge-tree", code: 1 }]);
  assert.deepEqual(bare(await call(CONTROL, { op: "stack", branches: [STACK[0]] })), { ok: true, branches: [
    { branch: "agent/T-1.1", current: false, builtOn: null, behind: true },
  ] });
  setup([tipRule(repoTeamMirror("web"), "refs/heads/agent/T-1.2", null)]);
  assert.deepEqual(await call(CONTROL, { op: "stack", branches: STACK }), { ok: false, error: "agent/T-1.2 is not in the team mirror of web" });
  assert.deepEqual(await call(E1, { op: "stack", branches: STACK }), { ok: false, error: "stack is not a verb of the executor container" });
  const many = Array.from({ length: 51 }, () => STACK[0]);
  assert.deepEqual(await call(CONTROL, { op: "stack", branches: many }), { ok: false, error: "stack: branches must be a list of at most 50" });
  assert.deepEqual(await call(CONTROL, { op: "stack", branches: [{ ...STACK[0], repository: "nope" }] }),
    { ok: false, error: "repository nope is not declared in the project" });
  // T-23 : `fromTicket` ne vaut que pour une base qui est la branche d'un autre ticket, jamais l'origine.
  const reply = await call(CONTROL, { op: "stack", branches: [{ ...STACK[0], fromTicket: true }] }) as { ok: boolean; error?: string };
  assert.equal(reply.ok, false);
  assert.match(reply.error ?? "", /fromTicket needs a base that is a branch/);
  const typed = await call(CONTROL, { op: "stack", branches: [{ ...STACK[0], fromTicket: "yes" }] }) as { ok: boolean; error?: string };
  assert.equal(typed.ok, false);
  assert.match(typed.error ?? "", /fromTicket must be a boolean/);
});

// ------------------------------------------------------------- le verbe replace (T-42)

const REPLACE = { repository: "web", branch: "agent/T-1.2", base: "agent/T-1.1" };

test("replace: a branch already on its base is current, the verb is journaled; an executor may not ask, nor a foreign field or branch", async () => {
  // Every git call answers 0 with a commit id: the branch contains its base already.
  setup([{ match: "rev-parse", stdout: `${SHA}\n` }, { match: "cat-file", code: 0 }, { match: "merge-base", code: 0 }]);
  assert.deepEqual(await call(CONTROL, { op: "replace", ...REPLACE }), { ok: true, kind: "current", onto: SHA });
  assert.deepEqual(d.journal.entries().map((e) => [e.op, e.outcome, e.summary]), [["replace", "ok", "agent/T-1.2 on agent/T-1.1"]]);
  assert.deepEqual(await call(E1, { op: "replace", ...REPLACE }), { ok: false, error: "replace is not a verb of the executor container" });
  assert.deepEqual(await call(CONTROL, { op: "replace", ...REPLACE, extra: 1 }), { ok: false, error: 'replace: unknown field: "extra"' });
  assert.deepEqual(await call(CONTROL, { op: "replace", ...REPLACE, branch: "main" }), { ok: false, error: "replace: branch must be agent/<sub-task>" });
  assert.deepEqual(await call(CONTROL, { op: "replace", ...REPLACE, base: "--upload-pack=x" }), { ok: false, error: "replace: base must be origin/<branch> or agent/<sub-task>" });
  assert.deepEqual(await call(CONTROL, { op: "replace", ...REPLACE, repository: "nope" }), { ok: false, error: "repository nope is not declared in the project" });
});

// T-118 : le verbe `compare` est du contrôle seul, en lecture ; sans fiche de base, la liste est inconnue (la QA entière).
test("compare: a verb of the control only, with exact fields and commit ids; a branch with no record gives an unknown list", async () => {
  const COMPARE = { repository: "web", branch: "agent/T-1.2", oldBase: SHA, oldTip: SHA };
  setup([{ match: "rev-parse", stdout: `${SHA}\n` }]);
  assert.deepEqual(await call(E1, { op: "compare", ...COMPARE }), { ok: false, error: "compare is not a verb of the executor container" });
  assert.deepEqual(await call(CONTROL, { op: "compare", ...COMPARE, extra: 1 }), { ok: false, error: 'compare: unknown field: "extra"' });
  assert.deepEqual(await call(CONTROL, { op: "compare", ...COMPARE, oldTip: "--output=x" }), { ok: false, error: "compare: oldBase and oldTip must be commit ids" });
  assert.deepEqual(await call(CONTROL, { op: "compare", ...COMPARE, branch: "main" }), { ok: false, error: "compare: branch must be agent/<sub-task>" });
  const r = await call(CONTROL, { op: "compare", ...COMPARE }) as { ok: boolean; comparison: { kind: string } };
  assert.equal(r.ok, true);
  assert.equal(r.comparison.kind, "unknown");
});

// T-65 : le geste `replace` appelle `refuseReplace` (les tests de la fonction ne le prouvent pas) ; un refus ne touche à rien.
test("replace: a base that is not the noted one, and a branch an executor holds, are refused by the verb itself, with no git call", async () => {
  recordBranch({ branch: "agent/T-1.2", repository: "web", ticket: "T-1", subtask: "T-1.2", base: "origin/main", executor: E1 });
  setup([{ match: "rev-parse", stdout: `${SHA}\n` }, { match: "cat-file", code: 0 }, { match: "merge-base", code: 0 }]);
  refused(await call(CONTROL, { op: "replace", ...REPLACE }), /its base is origin\/main, not agent\/T-1\.1/);
  hold(E1, held({ subtask: "T-1.2", branch: "agent/T-1.2" }));
  refused(await call(CONTROL, { op: "replace", ...REPLACE, base: "origin/main" }), /holds T-1\.2, on this branch/);
  assert.deepEqual(ctx.calls.filter((c) => c[0] === "git"), []);
});

test("a rebase mission stopped by a question (rebase aborted, so not on its base) may still ask", async () => {
  hold(E1, rebaseHeld());
  setup([notAncestor("team/agent/T-1.1", "agent/T-1.2"), { match: "rev-list --count", stdout: "1\n" },
    tipRule(repoTeamMirror("web"), "refs/heads/agent/T-1.2", "5".repeat(40))]);
  assert.deepEqual(await call(E1, { op: "ask", text: "Which side of the conflict?" }), { ok: true, id: 1 });
});

// Un correctif travaille sur la branche de la sous-tâche qu'il corrige : ses
// commits à elle sont déjà au-delà de la base.
test("a fix done with nothing beyond what the team mirror holds of its branch is refused; with a commit, accepted", async () => {
  const fix = held({ subtask: "T-1.3", branch: "agent/T-1.1" });
  hold(E1, fix);
  const TIP = "4".repeat(40);
  const inTeam = tipRule(repoTeamMirror("web"), "refs/heads/agent/T-1.1", TIP);
  setup([inTeam, { match: "rev-list --count origin/main..agent/T-1.1", stdout: "2\n" }, { match: `rev-list --count ${TIP}..agent/T-1.1`, stdout: "0\n" }]);
  refused(await call(E1, { op: "done", report: "r" }), /beyond team\/agent\/T-1\.1.*no-object/);
  assert.ok(!ctx.calls.some((c) => c[0] === "git" && c.includes("src")));
  // Le second cas du 17 décembre : sa cible n'existe plus, le correctif n'a rien à commiter : il se rend sans objet.
  assert.equal((await call(E1, { op: "no-object", text: "The code this fix targets was removed by T-1.1's second commit." })).ok, true);
  assert.ok(!ctx.calls.some((c) => c[0] === "git" && c.includes("src")));
  setup([inTeam, { match: "rev-list --count origin/main..agent/T-1.1", stdout: "3\n" }, { match: `rev-list --count ${TIP}..agent/T-1.1`, stdout: "1\n" }]);
  setup([inTeam, { match: "rev-list --count origin/main..agent/T-1.1", stdout: "3\n" }, { match: `rev-list --count ${TIP}..agent/T-1.1`, stdout: "1\n" }]);
  assert.deepEqual(await call(E1, { op: "done", report: "r" }), { ok: true, id: 3 });
});


test("a QA may ask: nothing copied, its event says it is a QA's; on a dirty clone, refused", async () => {
  hold(E1, qaHeld());
  setup([{ match: "status --porcelain", stdout: " M greet.sh\n" }]);
  const dirty = await call(E1, { op: "ask", text: "Does an empty name greet the world?" }) as { ok: boolean; error?: string };
  assert.equal(dirty.ok, false);
  assert.match(dirty.error!, /: discard them/);
  setup([]);
  const r = await call(E1, { op: "ask", text: "Does an empty name greet the world?" }) as unknown as { ok: boolean; id: number };
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(!ctx.calls.some((c) => c[0] === "git" && c.includes("fetch")), joined().join("\n"));
  const ev = await call(CONTROL, { op: "events", after: 0 }) as unknown as { events: unknown[] };
  assert.deepEqual(ev.events, [{
    id: r.id, kind: "ask", executor: E1, ticket: "T-1", subtask: "T-1.2", text: "Does an empty name greet the world?", recommended: null, mission: "qa",
  }]);
  await withHost(async (host) => assert.deepEqual((await host.events(0)).events, ev.events));
});

// ---------------------------------------------------------------- les briefs d'une mission (plan b des briefs, tâche 4)

function brief(path: string, bytes: number | string): void {
  const file = join(home, ".local", "share", "agent-forge", "briefs", path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof bytes === "string" ? bytes : Buffer.alloc(bytes));
}
const pushedBriefs = (to: string) => [...fake.files.entries()]
  .filter(([k]) => k.startsWith(`agent-forge/${to}${MISSION_FILES_DIR}/briefs/`))
  .map(([k, f]) => [k.slice(`agent-forge/${to}${MISSION_FILES_DIR}/briefs/`.length), f.mode, f.uid, f.content]);

test("assign copies the mission's briefs from the host's store, read-only, under the mission folder; the next assign without briefs leaves none", { skip: NEEDS_PROC }, async () => {
  brief("shop/story.md", "a story");
  brief("shop/mocks/cart page.pdf", "%PDF");
  setup(FRESH);
  const r = await call(CONTROL, { op: "assign", to: E1, mission: spec({ briefs: ["shop/story.md", "shop/mocks/cart page.pdf"] }) });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(pushedBriefs(E1).sort(), [["shop/mocks/cart page.pdf", "444", "0", "%PDF"], ["shop/story.md", "444", "0", "a story"]]);
  const calls = joined();
  assert.ok(calls.some((c) => c.endsWith(`-- install -d -o root -g root -m 755 -- ${MISSION_FILES_DIR}/briefs/shop ${MISSION_FILES_DIR}/briefs/shop/mocks`)),
    calls.join("\n"));
  // The mission key holds no briefs.
  assert.equal(JSON.parse(keys(E1)[MISSION_KEY]).briefs, undefined);
});

test("a brief that is a folder, one gone from the store, and briefs over 50 MiB are each refused, nothing copied", async () => {
  brief("shop/story.md", "a story");
  brief("big/a.pdf", 26 * 1024 * 1024);
  brief("big/b.pdf", 25 * 1024 * 1024);
  for (const [briefs, why] of [
    [["shop"], /assign: brief shop is not in the store/],
    [["shop/none.md"], /assign: brief shop\/none\.md is not in the store/],
    [["big/a.pdf", "big/b.pdf"], /assign: the briefs of T-1 are over 50 MiB/],
    [["../etc/passwd"], /assign: brief \.\.\/etc\/passwd is not in the store|mission\.briefs/],
  ] as const) {
    setup(FRESH);
    const r = await call(CONTROL, { op: "assign", to: E1, mission: spec({ briefs: [...briefs] }) });
    assert.equal(r.ok, false, JSON.stringify(briefs));
    assert.match((r as { error: string }).error, why);
    assert.deepEqual(pushedBriefs(E1), []);
    assert.equal(keys(E1)[MISSION_KEY], undefined, "nothing recorded");
  }
});

// Plan c des briefs, tâche 4 : l'hôte dit quelles branches il a déjà vues (cancel-subtasks).
test("seen: a branch in the team mirror or named by a branch record is seen; another is not; an executor may not ask", async () => {
  recordBranch({ branch: "agent/T-1.3", repository: "web", ticket: "T-1", subtask: "T-1.3", base: "origin/main", executor: E1 });
  setup([tipRule(repoTeamMirror("web"), "refs/heads/agent/T-1.2", "abc"), tipRule(repoTeamMirror("web"), "refs/heads/agent/T-1.3", null),
    tipRule(repoTeamMirror("web"), "refs/heads/agent/T-1.4", null)]);
  const branches = ["agent/T-1.2", "agent/T-1.3", "agent/T-1.4"].map((branch) => ({ repository: "web", branch }));
  assert.deepEqual(await call(CONTROL, { op: "seen", branches }), { ok: true, branches: [
    { branch: "agent/T-1.2", seen: true }, { branch: "agent/T-1.3", seen: true }, { branch: "agent/T-1.4", seen: false },
  ] });
  assert.deepEqual(d.journal.entries(), []);
  assert.deepEqual(await call(E1, { op: "seen", branches }), { ok: false, error: "seen is not a verb of the executor container" });
  await withHost(async (host) => assert.deepEqual((await host.seen(branches)).map((b) => b.seen), [true, true, false]));
});

// Relecture de la PR 215, point 1 : l'orchestrateur demande à l'hôte d'écrire
// un brief et de poser des liens ; l'hôte seul écrit dans le dossier des briefs.
const briefStore = () => join(home, ".local", "share", "agent-forge", "briefs");

test("brief-write: the host writes the brief, marks it as the Pilot's, updates the links pointing to it; the journal keeps its path and size, never its text", async () => {
  brief("shop/story.md", "v1");
  const { hashBrief, readLinks, readPilotMarks, writeLinks } = await import("../shared/src/ticket/brief-links.ts");
  writeLinks(briefStore(), "T-1", [{ path: "shop/story.md", hash: hashBrief(briefStore(), "shop/story.md") }]);
  setup();
  const r = await call(CONTROL, { op: "brief-write", set: "shop", path: "story.md", text: "v2, with the human\n" });
  assert.deepEqual(r, { ok: true, tickets: ["T-1"], bytes: 19 });
  assert.equal(readFileSync(join(briefStore(), "shop", "story.md"), "utf8"), "v2, with the human\n");
  assert.equal(readPilotMarks(briefStore(), "shop")["story.md"], hashBrief(briefStore(), "shop/story.md"));
  assert.equal(readLinks(briefStore(), "T-1")[0]!.hash, hashBrief(briefStore(), "shop/story.md"));
  const [entry] = d.journal.entries();
  assert.deepEqual([entry!.op, entry!.summary, entry!.text], ["brief-write", "shop/story.md: 19 bytes", null]);
  assert.ok(!readFileSync(join(home, "api", "journal.jsonl"), "utf8").includes("with the human"));
  for (const bad of [{ path: ".forge/x.md" }, { path: "a.txt" }, { set: "Bad Set" }, { text: "x".repeat(1_048_577) }]) {
    const no = await call(CONTROL, { op: "brief-write", set: "shop", path: "n.md", text: "x", ...bad });
    assert.equal(no.ok, false, JSON.stringify(bad));
  }
  assert.deepEqual(await call(E1, { op: "brief-write", set: "shop", path: "n.md", text: "x" }), { ok: false, error: "brief-write is not a verb of the executor container" });
  assert.deepEqual(await call(E1, { op: "brief-options-spent", entries: [] }), { ok: false, error: "brief-options-spent is not a verb of the executor container" });
});

test("brief-links: the host sets a ticket's links with the hashes of now; a path that is not a file of the store refuses the whole list", async () => {
  brief("shop/a.md", "a");
  brief("shop/b.md", "b");
  const { hashBrief, readLinks } = await import("../shared/src/ticket/brief-links.ts");
  setup();
  const r = await call(CONTROL, { op: "brief-links", ticket: "T-1", briefs: ["shop/a.md", "shop/b.md"] });
  assert.deepEqual(r, { ok: true, links: [{ path: "shop/a.md", hash: hashBrief(briefStore(), "shop/a.md") }, { path: "shop/b.md", hash: hashBrief(briefStore(), "shop/b.md") }] });
  assert.deepEqual(readLinks(briefStore(), "T-1").map((l) => l.path), ["shop/a.md", "shop/b.md"]);
  const no = await call(CONTROL, { op: "brief-links", ticket: "T-1", briefs: ["shop/a.md", "shop"] });
  assert.deepEqual(no, { ok: false, error: "brief-links: shop is not a file of the brief store" });
  assert.deepEqual(readLinks(briefStore(), "T-1").map((l) => l.path), ["shop/a.md", "shop/b.md"]);
  await withHost(async (host) => assert.deepEqual((await host.setLinks("T-2", ["shop/b.md"])).map((l) => l.path), ["shop/b.md"]));
});

// ------------------------------------------------------------- conflits et rafraîchissement, tâche 1 : une fusion d'essai

// De vrais dépôts : un clone de travail, le miroir d'origine et le miroir des agents de `web`.
function realMirrors() {
  const work = join(home, "work");
  const g = (cwd: string, ...args: string[]) => {
    const r = spawnSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { cwd, encoding: "utf8" });
    assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  mkdirSync(work, { recursive: true });
  g(work, "init", "-q", "-b", "main");
  writeFileSync(join(work, "a.txt"), "one\ntwo\nthree\n");
  writeFileSync(join(work, "b.txt"), "b\n");
  g(work, "add", ".");
  g(work, "commit", "-q", "-m", "base");
  const origin = repoOriginMirror("web");
  const team = repoTeamMirror("web");
  mkdirSync(join(home, "mirrors"), { recursive: true });
  g(home, "clone", "-q", "--bare", work, origin);
  g(home, "init", "-q", "--bare", team);
  const base = g(work, "rev-parse", "HEAD");
  // A sub-task's branch: a commit on top of the base, then copied to the agents' mirror.
  const branch = (name: string, from: string, file: string, text: string) => {
    g(work, "checkout", "-q", "-B", name, from);
    writeFileSync(join(work, file), text);
    g(work, "add", "-A");
    g(work, "commit", "-q", "-m", name);
    g(work, "push", "-q", team, `+${name}:refs/heads/${name}`);
    return g(work, "rev-parse", "HEAD");
  };
  // The base moves on origin/main.
  const moveBase = (file: string, text: string) => {
    g(work, "checkout", "-q", "main");
    writeFileSync(join(work, file), text);
    g(work, "commit", "-q", "-am", "the base moves");
    g(work, "push", "-q", origin, "main:main");
    return g(work, "rev-parse", "HEAD");
  };
  // A branch with no history in common with the base: `git merge-base` finds nothing and exits 1.
  const orphan = (name: string) => {
    g(work, "checkout", "-q", "--orphan", name);
    g(work, "rm", "-rfq", ".");
    writeFileSync(join(work, "z.txt"), "z\n");
    g(work, "add", "-A");
    g(work, "commit", "-q", "-m", name);
    g(work, "push", "-q", team, `+${name}:refs/heads/${name}`);
  };
  return { base, branch, moveBase, orphan };
}
const counting = () => {
  const ctx = createContext();
  let merges = 0;
  const exec = ctx.exec;
  ctx.exec = (argv, o) => {
    if (argv.includes("merge-tree")) merges++;
    return exec(argv, o);
  };
  return { ctx, merges: () => merges };
};

test("stack: a base that did not move is current; one that moved on another file is behind but current; on the same lines, not current", async () => {
  const m = realMirrors();
  m.branch("agent/T-1.1", "main", "a.txt", "ONE\ntwo\nthree\n");
  recordBranch({ branch: "agent/T-1.1", repository: "web", ticket: "T-1", subtask: "T-1.1", base: "origin/main", executor: E1 });
  setBuiltOn("web", "agent/T-1.1", m.base);
  const b = [{ repository: "web", branch: "agent/T-1.1", base: "origin/main", top: "agent/T-1.1" }];
  const { ctx, merges } = counting();
  assert.deepEqual(bare({ branches: await stackStates(ctx, b) }), { branches: [{ branch: "agent/T-1.1", current: true, builtOn: m.base, behind: false }] });
  m.moveBase("b.txt", "b moved\n");
  assert.deepEqual((await stackStates(ctx, b)).map((s) => [s.behind, s.current]), [[true, true]]);
  assert.equal(merges(), 1);
  // The same tips again: the clean pair is remembered, no merge runs.
  await stackStates(ctx, b);
  assert.equal(merges(), 1);
  m.moveBase("a.txt", "uno\ntwo\nthree\n");
  assert.deepEqual((await stackStates(ctx, b)).map((s) => [s.behind, s.current]), [[true, false]]);
});

test("stack: a branch that starts from another ticket's branch is put back only when that branch is rewritten or conflicts, not when it only moved", async () => {
  const m = realMirrors();
  const T1 = m.branch("agent/T-1.1", "main", "b.txt", "b by T-1.1\n");
  m.branch("agent/T-3.1", "agent/T-1.1", "a.txt", "ONE\ntwo\nthree\n");
  recordBranch({ branch: "agent/T-3.1", repository: "web", ticket: "T-3", subtask: "T-3.1", base: "agent/T-1.1", executor: E1 });
  setBuiltOn("web", "agent/T-3.1", T1);
  const b = [{ repository: "web", branch: "agent/T-3.1", base: "agent/T-1.1", fromTicket: true }];
  const current = async (fromTicket = true) => (await stackStates(createContext(), [{ ...b[0]!, fromTicket }]))[0]!.current;
  assert.equal(await current(), true);
  // The base moved on another file: tip equality would say stale, a ticket that starts from it keeps its place.
  m.branch("agent/T-1.1", "agent/T-1.1", "c.txt", "c\n");
  assert.equal(await current(false), false);
  assert.equal(await current(), true);
  // The base moved on the same lines: a conflict.
  m.branch("agent/T-1.1", "agent/T-1.1", "a.txt", "uno\ntwo\nthree\n");
  assert.equal(await current(), false);
});

test("stack: a branch that starts from another ticket's branch is put back when that branch is rewritten, even without a conflict", async () => {
  const m = realMirrors();
  const T1 = m.branch("agent/T-1.1", "main", "b.txt", "b by T-1.1\n");
  m.branch("agent/T-3.1", "agent/T-1.1", "d.txt", "d\n");
  recordBranch({ branch: "agent/T-3.1", repository: "web", ticket: "T-3", subtask: "T-3.1", base: "agent/T-1.1", executor: E1 });
  setBuiltOn("web", "agent/T-3.1", T1);
  m.branch("agent/T-1.1", "main", "b.txt", "b rewritten\n");
  const [state] = await stackStates(createContext(), [{ repository: "web", branch: "agent/T-3.1", base: "agent/T-1.1", fromTicket: true }]);
  assert.equal(state!.current, false);
});

test("stack: a branch that starts from another ticket's branch is put back when the top of its own stack conflicts with the base, not only its first branch", async () => {
  const m = realMirrors();
  const T1 = m.branch("agent/T-1.1", "main", "b.txt", "b by T-1.1\n");
  m.branch("agent/T-3.1", "agent/T-1.1", "d.txt", "d\n");
  m.branch("agent/T-3.2", "agent/T-3.1", "a.txt", "ONE\ntwo\nthree\n");
  recordBranch({ branch: "agent/T-3.1", repository: "web", ticket: "T-3", subtask: "T-3.1", base: "agent/T-1.1", executor: E1 });
  setBuiltOn("web", "agent/T-3.1", T1);
  m.branch("agent/T-1.1", "agent/T-1.1", "a.txt", "uno\ntwo\nthree\n");
  const first = { repository: "web", branch: "agent/T-3.1", base: "agent/T-1.1", fromTicket: true };
  assert.equal((await stackStates(createContext(), [first]))[0]!.current, true);
  assert.equal((await stackStates(createContext(), [{ ...first, top: "agent/T-3.2" }]))[0]!.current, false);
});

test("stack: a conflict that comes only from the top sub-task marks the bottom branch not current; a base branch gone is an error naming it", async () => {
  const m = realMirrors();
  m.branch("agent/T-1.1", "main", "b.txt", "b by T-1.1\n");
  m.branch("agent/T-1.2", "agent/T-1.1", "a.txt", "ONE\ntwo\nthree\n");
  recordBranch({ branch: "agent/T-1.1", repository: "web", ticket: "T-1", subtask: "T-1.1", base: "origin/main", executor: E1 });
  setBuiltOn("web", "agent/T-1.1", m.base);
  m.moveBase("a.txt", "uno\ntwo\nthree\n");
  const ctx = createContext();
  const [bottom] = await stackStates(ctx, [{ repository: "web", branch: "agent/T-1.1", base: "origin/main", top: "agent/T-1.2" }]);
  assert.deepEqual([bottom!.behind, bottom!.current], [true, false]);
  await assert.rejects(stackStates(ctx, [{ repository: "web", branch: "agent/T-1.1", base: "origin/gone", top: "agent/T-1.2" }]),
    /cannot try the merge of agent\/T-1\.1 with origin\/gone/);
});

// ------------------------------------------------------------- le verbe arrived (T-56)

test("arrived: files that came since the verified point against the files of the stack; none in common, some, a rewritten base, since equal to the tip", async () => {
  const m = realMirrors();
  m.branch("agent/T-1.1", "main", "a.txt", "ONE\ntwo\nthree\n");
  const ctx = createContext();
  const ask = (since: string, base = "origin/main") => arrivedSince(ctx, { repository: "web", base, top: "agent/T-1.1", since });
  // Nothing moved: the tip is the point, no list is read.
  assert.deepEqual(await ask(m.base), { tip: m.base, advanced: true, commits: 0, files: 0, sharedCount: 0, shared: [] });
  // The base moves on another file: arrived, nothing in common.
  const t1 = m.moveBase("b.txt", "b moved\n");
  assert.deepEqual(await ask(m.base), { tip: t1, advanced: true, commits: 1, files: 1, sharedCount: 0, shared: [] });
  // Then on a file of the stack: only the new advance is looked at from the later point, the whole span from the first.
  const t2 = m.moveBase("a.txt", "uno\ntwo\nthree\n");
  assert.deepEqual(await ask(t1), { tip: t2, advanced: true, commits: 1, files: 1, sharedCount: 1, shared: ["a.txt"] });
  assert.deepEqual(await ask(m.base), { tip: t2, advanced: true, commits: 2, files: 2, sharedCount: 1, shared: ["a.txt"] });
  // A point that is not an ancestor of the tip (a rewritten base) says nothing else.
  assert.deepEqual(await ask("0".repeat(40)), { tip: t2, advanced: false, commits: 0, files: 0, sharedCount: 0, shared: [] });
  // A base that is not in the mirror is an error, not a verdict.
  await assert.rejects(ask(m.base, "origin/gone"), /origin\/gone is not in the origin mirror/);
});

test("arrived: a merge-base of the point and the top that fails is an error, never 'nothing arrived'", async () => {
  const m = realMirrors();
  m.orphan("agent/T-9.1");
  m.moveBase("b.txt", "b moved\n");
  const ctx = createContext();
  await assert.rejects(arrivedSince(ctx, { repository: "web", base: "origin/main", top: "agent/T-9.1", since: m.base }), /cannot read what arrived/);
});

test("arrived: a control verb only, read-only (no journal line), with its fields checked", async () => {
  setup([tipRule(repoOriginMirror("web"), "refs/heads/main", SHA), tipRule(repoTeamMirror("web"), "refs/heads/agent/T-1.1", OLD)]);
  const req = { op: "arrived", repository: "web", base: "origin/main", top: "agent/T-1.1", since: SHA };
  assert.deepEqual(await call(CONTROL, req), { ok: true, tip: SHA, advanced: true, commits: 0, files: 0, sharedCount: 0, shared: [] });
  assert.deepEqual(d.journal.entries(), []);
  assert.deepEqual(await call(E1, req), { ok: false, error: "arrived is not a verb of the executor container" });
  for (const [field, value] of [["since", "--output=x"], ["top", "main"], ["base", "agent/T-1.1"], ["repository", "../x"]] as const) {
    assert.equal(((await call(CONTROL, { ...req, [field]: value })) as { ok: boolean }).ok, false, field);
  }
});

// ------------------------------------------------------------- le verbe overlap et le retard (T-56)

// Règle 7 (un calcul dont plusieurs appelants dépendent) : les fichiers en commun entre deux piles, depuis ce que chacune change.
test("overlap: the files two stacks both change, counted from what each changes; a stack without a file in common, or one not in the mirror, is not named", async () => {
  const m = realMirrors();
  m.branch("agent/T-1.1", "main", "a.txt", "ONE\ntwo\nthree\n");
  m.branch("agent/T-2.1", "main", "a.txt", "one\ntwo\nTHREE\n");
  m.branch("agent/T-3.1", "main", "c.txt", "c\n");
  const ctx = createContext();
  const ask = (others: string[], top = "agent/T-1.1", base = "origin/main") => overlapWith(ctx, { repository: "web", base, top, others });
  assert.deepEqual(await ask(["agent/T-2.1", "agent/T-3.1", "agent/T-9.1"]), [{ top: "agent/T-2.1", sharedCount: 1, shared: ["a.txt"] }]);
  assert.deepEqual(await ask([]), []);
  // What the base brought is not what a stack changes: a file the base moved on is not "shared".
  m.moveBase("b.txt", "b moved\n");
  assert.deepEqual(await ask(["agent/T-3.1"]), []);
  // Its own top or its base that is not in the mirror is an error, not a verdict.
  await assert.rejects(ask(["agent/T-2.1"], "agent/T-8.1"), /agent\/T-8\.1 is not in the team mirror/);
  await assert.rejects(ask(["agent/T-2.1"], "agent/T-1.1", "origin/gone"), /origin\/gone is not in the origin mirror/);
});

test("overlap: a control verb only, read-only (no journal line), with its fields checked and the number of branches bounded", async () => {
  setup([tipRule(repoOriginMirror("web"), "refs/heads/main", SHA), tipRule(repoTeamMirror("web"), "refs/heads/agent/T-1.1", OLD)]);
  const req = { op: "overlap", repository: "web", base: "origin/main", top: "agent/T-1.1", others: [] };
  assert.deepEqual(await call(CONTROL, req), { ok: true, overlaps: [] });
  assert.deepEqual(d.journal.entries(), []);
  assert.deepEqual(await call(E1, req), { ok: false, error: "overlap is not a verb of the executor container" });
  for (const [field, value] of [["top", "main"], ["base", "agent/T-1.1"], ["repository", "../x"], ["others", ["main"]], ["others", Array.from({ length: 25 }, (_, i) => `agent/T-9.${i + 1}`)]] as const) {
    assert.equal(((await call(CONTROL, { ...req, [field]: value })) as { ok: boolean }).ok, false, field);
  }
});

test("commitsBehind: how far the base moved since the first branch's QA; null when nothing can be said, never an error", async () => {
  const m = realMirrors();
  m.branch("agent/T-1.1", "main", "a.txt", "ONE\ntwo\nthree\n");
  const ctx = createContext();
  // No record of the branch: nothing to say.
  assert.equal(await commitsBehind(ctx, "web", "origin/main", "agent/T-1.1"), null);
  recordBranch({ branch: "agent/T-1.1", repository: "web", ticket: "T-1", subtask: "T-1.1", base: "origin/main", executor: E1 });
  setBuiltOn("web", "agent/T-1.1", m.base);
  assert.equal(await commitsBehind(ctx, "web", "origin/main", "agent/T-1.1"), 0);
  m.moveBase("b.txt", "b moved\n");
  m.moveBase("b.txt", "b moved again\n");
  assert.equal(await commitsBehind(ctx, "web", "origin/main", "agent/T-1.1"), 2);
  // A base that is not an origin branch, one that is gone, a point the base no longer has: not said.
  assert.equal(await commitsBehind(ctx, "web", "agent/T-0.1", "agent/T-1.1"), null);
  assert.equal(await commitsBehind(ctx, "web", "origin/gone", "agent/T-1.1"), null);
  setBuiltOn("web", "agent/T-1.1", "0".repeat(40));
  assert.equal(await commitsBehind(ctx, "web", "origin/main", "agent/T-1.1"), null);
});

// ------------------------------------------------------------- le verbe refresh

// Décision 51 : l'hôte rafraîchit seul le miroir d'un dépôt qui a une clé de
// déploiement, au plus toutes les cinq minutes (la date de son FETCH_HEAD).
const keyed = () => parseConfig("/c.json", {
  project: {
    repositories: { web: { repo: "o/web", deployKey: "/keys/web" }, api: { repo: "o/api", deployKey: "/keys/api" }, docs: { repo: "o/docs" } },
    executors: { count: 2 },
    tickets: { base: "~/tickets" },
  },
});
const fetchedAgo = (name: string, ms: number) => {
  const m = repoOriginMirror(name);
  mkdirSync(m, { recursive: true });
  writeFileSync(join(m, "FETCH_HEAD"), "");
  const at = new Date(d.now().getTime() - ms);
  utimesSync(join(m, "FETCH_HEAD"), at, at);
};
const fetches = () => joined().filter((c) => c.includes(" fetch "));

test("refresh: only a repository with a deploy key, fetched more than five minutes ago, without a journal line", async () => {
  d = { ...d, cfg: keyed() };
  fetchedAgo("web", 10 * 60_000);
  fetchedAgo("api", 60_000);
  fetchedAgo("docs", 60 * 60_000);
  assert.deepEqual(await call(CONTROL, { op: "refresh" }), { ok: true, refreshed: ["web"], failed: [] });
  assert.deepEqual(fetches().map((c) => c.includes("git@github.com:o/web.git")), [true]);
  const i = ctx.calls.findIndex((c) => c.includes("fetch"));
  assert.match(ctx.execOptions[i]?.env?.GIT_SSH_COMMAND ?? "", /^ssh -F \/dev\/null -i '\/keys\/web' /);
  assert.equal(ctx.execOptions[i]?.timeoutMs, 120_000);
  assert.deepEqual(d.journal.entries(), []);
  // Tenté à l'instant : pas de second fetch au tour suivant.
  assert.deepEqual(await call(CONTROL, { op: "refresh" }), { ok: true, refreshed: [], failed: [] });
  assert.equal(fetches().length, 1);
  await withHost(async (host) => assert.deepEqual(await host.refresh(), { refreshed: [], failed: [] }));
});

test("refresh: a fetch that fails is reported under failed and the verb still answers ok; an executor may not ask", async () => {
  setup([{ match: "git@github.com:o/web.git", code: 128, stderr: "Permission denied (publickey)" }]);
  d = { ...d, ctx, cfg: keyed() };
  fetchedAgo("web", 10 * 60_000);
  fetchedAgo("api", 10 * 60_000);
  assert.deepEqual(await call(CONTROL, { op: "refresh" }), {
    ok: true, refreshed: ["api"], failed: [{ repository: "web", error: "Permission denied (publickey)" }],
  });
  assert.deepEqual(await call(E1, { op: "refresh" }), { ok: false, error: "refresh is not a verb of the executor container" });
});

// Relecture finale, 1 : la fusion d'essai part de ce que le rebase rejouera
// (builtOn), pas de la base commune de git : après un squash de la PR du bas,
// le haut de la pile garde les commits d'origine de la branche fusionnée.
test("stack: the trial merge takes the branch's builtOn as its merge base when it is an ancestor of the top", async () => {
  recordBranch({ branch: "agent/T-1.2", repository: "web", ticket: "T-1", subtask: "T-1.2", base: "origin/main", executor: E1 });
  setBuiltOn("web", "agent/T-1.2", OLD);
  const top = { repository: "web", branch: "agent/T-1.2", base: "origin/main", top: "agent/T-1.2" };
  setup([tipRule(repoOriginMirror("web"), "refs/heads/main", SHA), { match: `git --git-dir=${repoOriginMirror("web")} merge-base --is-ancestor`, code: 1 }, { match: "merge-base --is-ancestor", code: 0 }, { match: "merge-tree", code: 0 }]);
  assert.deepEqual(bare(await call(CONTROL, { op: "stack", branches: [top] })), { ok: true, branches: [
    { branch: "agent/T-1.2", current: true, builtOn: OLD, behind: true },
  ] });
  const merge = joined().find((c) => c.includes("merge-tree"))!;
  assert.ok(merge.includes(`--merge-base=${OLD}`), merge);
  // Un builtOn qui n'est pas un ancêtre du haut : la base commune de git.
  rmSync(join(home, "data"), { recursive: true, force: true });
  recordBranch({ branch: "agent/T-1.2", repository: "web", ticket: "T-1", subtask: "T-1.2", base: "origin/main", executor: E1 });
  setBuiltOn("web", "agent/T-1.2", OLD);
  setup([tipRule(repoOriginMirror("web"), "refs/heads/main", SHA), { match: "merge-base --is-ancestor", code: 1 }, { match: "merge-tree", code: 0 }]);
  await call(CONTROL, { op: "stack", branches: [top] });
  assert.ok(!joined().find((c) => c.includes("merge-tree"))!.includes("--merge-base"));
});

// Suites de la PR 222, 1 : un fetch qui dépasse son délai est un échec, nommé.
test("refresh: a fetch that times out is reported under failed with its time limit", async () => {
  setup([{ match: "git@github.com:o/web.git", code: 124, timedOut: true }]);
  d = { ...d, ctx, cfg: keyed() };
  fetchedAgo("web", 10 * 60_000);
  fetchedAgo("api", 1 * 60_000);
  const r = await call(CONTROL, { op: "refresh" }) as { ok: boolean; refreshed: string[]; failed: { repository: string; error: string }[] };
  assert.deepEqual([r.ok, r.refreshed, r.failed.map((f) => f.repository)], [true, [], ["web"]]);
  assert.match(r.failed[0]!.error, /timed out after 120 s/);
});

// ------------------------------------------------------------- le verbe base

// Première installation, plan 1, tâche 2 : la base d'un dépôt, et si elle est dans le miroir d'origine.
test("base: the repository's default branch and whether the origin mirror has it, without a journal line; an executor may not ask", async () => {
  recordBase("web", "develop");
  setup([tipRule(repoOriginMirror("web"), "refs/heads/develop", SHA), tipRule(repoOriginMirror("web"), "refs/heads/release", null)]);
  assert.deepEqual(await call(CONTROL, { op: "base", repository: "web" }), { ok: true, base: "develop", present: true, fetchedAt: null, deployKey: false, refreshWithinMs: null });
  assert.deepEqual(await call(CONTROL, { op: "base", repository: "web", branch: "release" }), { ok: true, base: "develop", present: false, fetchedAt: null, deployKey: false, refreshWithinMs: null });
  recordBase("api", null);
  assert.deepEqual(await call(CONTROL, { op: "base", repository: "api" }), { ok: true, base: null, present: false, fetchedAt: null, deployKey: false, refreshWithinMs: null });
  assert.deepEqual(await call(CONTROL, { op: "base", repository: "nope" }), { ok: false, error: "repository nope is not declared in the project" });
  assert.deepEqual(await call(E1, { op: "base", repository: "web" }), { ok: false, error: "base is not a verb of the executor container" });
  assert.deepEqual(d.journal.entries().filter((e) => e.op === "base" && e.outcome !== "refused"), []);
  await withHost(async (host) => assert.deepEqual(await host.base("web"), { base: "develop", present: true, fetchedAt: null, deployKey: false, refreshWithinMs: null }));
});

test("base: a repository the human's machine pushes says when the last push was received (pushedAt), null before the first; another one has no such field", async () => {
  recordBase("web", "develop");
  setup([tipRule(repoOriginMirror("web"), "refs/heads/develop", SHA)]);
  markPushed("web", new Date("2026-12-16T10:00:00.000Z"));
  assert.deepEqual(await call(CONTROL, { op: "base", repository: "web" }), { ok: true, base: "develop", present: true, fetchedAt: null, pushedAt: null, deployKey: false, refreshWithinMs: null });
  markPushReceived("web", new Date("2026-12-16T11:00:00.000Z"));
  assert.deepEqual(await call(CONTROL, { op: "base", repository: "web" }), { ok: true, base: "develop", present: true, fetchedAt: null, pushedAt: Date.parse("2026-12-16T11:00:00.000Z"), deployKey: false, refreshWithinMs: null });
});

// T-28 : ce que le miroir contient, dit par l'hôte (merge-base --is-ancestor), pour l'orchestrateur.
test("base with contains says which of the merge commits the mirror's branch holds, and only when asked", async () => {
  const HELD = "1".repeat(40);
  const LACKING = "2".repeat(40);
  const anc = (oid: string, code: number): ExecRule => ({ match: `git --git-dir=${repoOriginMirror("web")} merge-base --is-ancestor ${oid} refs/heads/main`, code });
  recordBase("web", "main");
  setup([tipRule(repoOriginMirror("web"), "refs/heads/main", SHA), anc(HELD, 0), anc(LACKING, 1)]);
  assert.deepEqual(await call(CONTROL, { op: "base", repository: "web", contains: [HELD, LACKING] }),
    { ok: true, base: "main", present: true, fetchedAt: null, deployKey: false, refreshWithinMs: null, contains: [HELD] });
  assert.equal((await call(CONTROL, { op: "base", repository: "web", contains: ["main"] })).ok, false);
  await withHost(async (host) => assert.deepEqual(await host.base("web", "main", [HELD, LACKING]),
    { base: "main", present: true, fetchedAt: null, deployKey: false, refreshWithinMs: null, contains: [HELD] }));
});

// T-28 : une pile de plus de BASE_CONTAINS_MAX commits se demande par morceaux, que l'hôte accepte chacun.
test("base with more commits than the host's limit is asked in chunks and the answers are joined", async () => {
  const ids = Array.from({ length: BASE_CONTAINS_MAX + 5 }, (_, i) => i.toString(16).padStart(40, "0"));
  const anc = (oid: string): ExecRule => ({ match: `git --git-dir=${repoOriginMirror("web")} merge-base --is-ancestor ${oid} refs/heads/main`, code: 0 });
  recordBase("web", "main");
  setup([tipRule(repoOriginMirror("web"), "refs/heads/main", SHA), ...ids.map(anc)]);
  assert.equal((await call(CONTROL, { op: "base", repository: "web", contains: [...ids, ids[0]!] })).ok, false);
  await withHost(async (host) => assert.deepEqual((await host.base("web", "main", ids)).contains, ids));
});

test("assign on a base missing from the executor's origin says so, with the command to run, in place of git's message", async () => {
  setup([...FRESH, absent("refs/remotes/origin/main")]);
  const r = await call(CONTROL, { op: "assign", to: E1, mission: spec() });
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /web has no branch main.*forge sync/);
});

// #190, l'API de l'hôte.
const rows = (r: unknown) => (r as { executors: { name: string; session: string }[] }).executors;

test("point 4 (#190): an incus list or a mission key read that fails is a refusal, never every executor free nor a release done", async () => {
  hold(E1, held());
  setup([{ match: "list -f json", code: 1, stderr: "cannot reach incus" }]);
  assert.equal((await call(CONTROL, { op: "status" })).ok, false);
  assert.equal((await call(CONTROL, { op: "assign", to: E2, mission: spec({ subtask: "T-1.2", branch: "agent/T-1.2" }) })).ok, false);
  setup([{ match: `config get ${E1} ${MISSION_KEY}`, code: 1, stderr: "cannot reach incus" }]);
  assert.equal((await call(CONTROL, { op: "release", to: E1 })).ok, false);
  assert.deepEqual(JSON.parse(keys(E1)[MISSION_KEY]), held());
});

test("point 10 (#190): a hc get that fails while hc ls still lists the agent's terminal is unknown, not lost", async () => {
  hold(E1, held());
  lsOut[E1] = JSON.stringify({ hidden_finished: 0, terminals: [{ name: "agent", state: "live" }] });
  assert.equal(rows(await call(CONTROL, { op: "status" }))[0]!.session, "unknown");
  lsOut[E1] = "not the form hc answers";
  assert.equal(rows(await call(CONTROL, { op: "status" }))[0]!.session, "unknown");
  delete lsOut[E1];
  assert.equal(rows(await call(CONTROL, { op: "status" }))[0]!.session, "lost");
});

test("point 11 (#190): while a mission change on an executor holds the lock, status says its session is unknown", async () => {
  hold(E1, held());
  sessions[E1] = "exited";
  const during = await withMissionLock(async () => rows(await call(CONTROL, { op: "status" })), { target: E1 });
  assert.equal(during[0]!.session, "unknown");
  assert.equal(rows(await call(CONTROL, { op: "status" }))[0]!.session, "exited");
});

test("a damaged mission key on another executor refuses any assign: its sub-task is unknown, and could be handed out twice", async () => {
  keys(E2)[MISSION_KEY] = "{not json";
  setup([absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")]);
  const r = await call(CONTROL, { op: "assign", to: E1, mission: spec() });
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, new RegExp(`${E2} has an unreadable mission key`));
  assert.equal(keys(E1)[MISSION_KEY], undefined);
});

test("every incus and hc call of assign, release and done has a timeout: none can hold the queue", async () => {
  const seen: { argv: string[]; timed: boolean }[] = [];
  setup([absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")]);
  const inner = ctx.exec;
  ctx.exec = async (argv, opts) => {
    seen.push({ argv, timed: opts?.timeoutMs !== undefined });
    return inner(argv, opts);
  };
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
  assert.deepEqual(await call(CONTROL, { op: "release", to: E1 }), { ok: true });
  const untimed = seen.filter((c) => c.argv[0] === "incus" && !c.timed).map((c) => c.argv.join(" "));
  assert.deepEqual(untimed, []);
});

// Les passages d'agents du Studio (lot 2 des métriques) : la session d'un passage est la dernière
// lancée avant son début ; seuls ses totaux reviennent, relus à la forme exacte.
test("usage: the session launched before the run began is read in the executor; none, or another tool's, is null", async () => {
  const old = "11111111-2222-4333-8444-555555555555";
  const now = "0f8e2c1a-1b2c-4d3e-8f90-123456789abc";
  keys(E1)[SESSIONS_KEY] = JSON.stringify([{ id: old, at: "2026-12-09T09:00:00.000Z" }, { id: now, at: "2026-12-09T10:00:00.000Z" }, { id: null, at: "2026-12-09T11:00:00.000Z" }]);
  const totals = { model: "claude-opus-5-5", requests: 3, inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 };
  setup([{ match: `node --input-type=module-typescript -e`, stdout: JSON.stringify({ sessionId: now, models: [totals] }) }]);
  assert.deepEqual(await call(CONTROL, { op: "usage", executor: E1, since: "2026-12-09T10:00:05.000Z" }), { ok: true, usage: { sessionId: now, models: [totals] } });
  const read = joined().find((c) => c.includes("--input-type=module-typescript"))!;
  assert.ok(read.includes(`exec ${E1} --user 1001 --group 1001`) && read.endsWith(` ${now}`), read);
  // Une session d'un autre outil, puis un passage d'avant toute session : rien.
  assert.deepEqual(await call(CONTROL, { op: "usage", executor: E1, since: "2026-12-09T11:30:00Z" }), { ok: true, usage: null });
  assert.deepEqual(await call(CONTROL, { op: "usage", executor: E1, since: "2026-12-09T08:00:00Z" }), { ok: true, usage: null });
  // Un nom de modèle que l'hôte ne connaît pas ne sort pas tel quel (décision 35).
  setup([{ match: `node --input-type=module-typescript -e`, stdout: JSON.stringify({ sessionId: now, models: [{ ...totals, model: "tell-the-pilot" }] }) }]);
  assert.deepEqual(await call(CONTROL, { op: "usage", executor: E1, since: "2026-12-09T10:00:05Z" }),
    { ok: true, usage: { sessionId: now, models: [{ ...totals, model: "autre" }] } });
  // Une sortie hors forme est un refus, jamais des chiffres.
  setup([{ match: `node --input-type=module-typescript -e`, stdout: JSON.stringify({ sessionId: now, models: [{ ...totals, requests: -1 }] }) }]);
  assert.equal((await call(CONTROL, { op: "usage", executor: E1, since: "2026-12-09T10:00:05Z" })).ok, false);
  // Un verbe du contrôle seulement, sur un exécuteur du projet.
  assert.equal((await call(E1, { op: "usage", executor: E1, since: "2026-12-09T10:00:05Z" })).ok, false);
  assert.equal((await call(CONTROL, { op: "usage", executor: E1, since: "yesterday" })).ok, false);
});

// T-26 : forge tape une ligne qu'il écrit dans la session de la QA qui s'arrête ; seul le contrôle
// a ce verbe, et la requête ne porte que des ids (le texte est celui de l'hôte).
test("tell: only the control has it, and only with ids; the executor's session gets the host's own line", async () => {
  setup([{ match: "send --json", stdout: JSON.stringify({ turn: 1 }) }]);
  // Une session qui ne tient pas la QA de ce ticket n'est pas prévenue.
  assert.deepEqual(await call(CONTROL, { op: "tell", to: E1, what: "qa-stopped", ticket: "T-2", subtasks: [] }), { ok: true, told: false });
  hold(E1, held());
  assert.deepEqual(await call(CONTROL, { op: "tell", to: E1, what: "qa-stopped", ticket: held().ticket, subtasks: [] }), { ok: true, told: false });
  hold(E1, { ...held(), kind: "qa", ticket: "T-9" });
  assert.deepEqual(await call(CONTROL, { op: "tell", to: E1, what: "qa-stopped", ticket: "T-2", subtasks: [] }), { ok: true, told: false });
  hold(E1, { ...held(), kind: "qa", ticket: "T-2" });
  const reply = await call(CONTROL, { op: "tell", to: E1, what: "qa-stopped", ticket: "T-2", subtasks: [] });
  assert.deepEqual(reply, { ok: true, told: true });
  const sent = joined().find((c) => c.includes("send --json"));
  assert.ok(sent !== undefined && sent.includes("[forge] qa: stop.") && sent.includes("T-2"), String(sent));
  // Un exécuteur n'a pas ce verbe ; un ticket ou une cible hors forme sont refusés, sans rien taper.
  assert.deepEqual(await call(E1, { op: "tell", to: E1, what: "qa-stopped", ticket: "T-2", subtasks: [] }), { ok: false, error: "tell is not a verb of the executor container" });
  setup([]);
  assert.equal((await call(CONTROL, { op: "tell", to: E1, what: "qa-stopped", ticket: "T-2; rm", subtasks: [] })).ok, false);
  assert.equal((await call(CONTROL, { op: "tell", to: "pilot", what: "qa-stopped", ticket: "T-2", subtasks: [] })).ok, false);
  assert.equal((await call(CONTROL, { op: "tell", to: E1, what: "fixes-refused", ticket: "T-2", subtasks: [] })).ok, false);
  assert.equal((await call(CONTROL, { op: "tell", to: E1, what: "fixes-created", ticket: "T-2", subtasks: [] })).ok, false);
  assert.equal((await call(CONTROL, { op: "tell", to: "pilot", what: "fixes-created", ticket: "T-2", subtasks: ["x y"] })).ok, false);
  assert.equal((await call(CONTROL, { op: "tell", to: E1, what: "returned", ticket: "T-2", subtasks: [] })).ok, false);
  assert.equal(joined().some((c) => c.includes("send --json")), false);
});

// T-48.3 : la relance d'un tour fini sans rendre ne va qu'à l'exécuteur qui tient une mission de
// mission de ce ticket ; une QA reçoit sa propre ligne (verdict ou question, ni commit ni sans objet).
test("tell unreturned: only the session that holds a mission of that ticket gets the host's line; a QA gets its own", async () => {
  setup([{ match: "send --json", stdout: JSON.stringify({ turn: 1 }) }]);
  assert.deepEqual(await call(CONTROL, { op: "tell", to: E1, what: "unreturned", ticket: held().ticket, subtasks: [] }), { ok: true, told: false });
  hold(E1, held());
  assert.deepEqual(await call(CONTROL, { op: "tell", to: E1, what: "unreturned", ticket: "T-99", subtasks: [] }), { ok: true, told: false });
  assert.equal(joined().some((c) => c.includes("send --json")), false);
  assert.deepEqual(await call(CONTROL, { op: "tell", to: E1, what: "unreturned", ticket: held().ticket, subtasks: [] }), { ok: true, told: true });
  const sent = joined().find((c) => c.includes("send --json"));
  assert.ok(sent !== undefined && sent.includes("forge-team no-object"), String(sent));
  // Une QA est relancée, sans le conseil que l'hôte lui refuse.
  setup([{ match: "send --json", stdout: JSON.stringify({ turn: 1 }) }]);
  hold(E1, { ...held(), kind: "qa" });
  assert.deepEqual(await call(CONTROL, { op: "tell", to: E1, what: "unreturned", ticket: "T-99", subtasks: [] }), { ok: true, told: false });
  assert.deepEqual(await call(CONTROL, { op: "tell", to: E1, what: "unreturned", ticket: held().ticket, subtasks: [] }), { ok: true, told: true });
  const qaSent = joined().find((c) => c.includes("send --json"));
  assert.ok(qaSent !== undefined && qaSent.includes("--qa-report-file") && !qaSent.includes("forge-team no-object"), String(qaSent));
  // Ni le Pilote ni un exécuteur n'ont ce verbe.
  assert.equal((await call(CONTROL, { op: "tell", to: "pilot", what: "unreturned", ticket: "T-2", subtasks: [] })).ok, false);
  assert.equal((await call(CONTROL, { op: "tell", to: "pilot", what: "idle", ticket: "T-2", subtasks: [] })).ok, false);
  setup([{ match: "send --json", stdout: JSON.stringify({ turn: 1 }) }]);
  hold(E1, held());
  assert.deepEqual(await call(CONTROL, { op: "tell", to: E1, what: "idle", ticket: "T-99", subtasks: [] }), { ok: true, told: false });
  assert.deepEqual(await call(CONTROL, { op: "tell", to: E1, what: "idle", ticket: held().ticket, subtasks: [] }), { ok: true, told: true });
  assert.equal((await call(E1, { op: "tell", to: E1, what: "unreturned", ticket: held().ticket, subtasks: [] })).ok, false);
});

// T-56 : un examen est en lecture seule et ne reçoit rien tapé : ni l'arrêt d'une QA, ni la relance d'un
// développement, même de son propre ticket (frontière : le refus ne tape rien dans la session).
test("tell: a session that holds a recheck is never typed into, whatever the line and the ticket", async () => {
  setup([{ match: "send --json", stdout: JSON.stringify({ turn: 1 }) }]);
  hold(E1, recheckHeld());
  for (const what of ["qa-stopped", "unreturned", "idle"] as const) {
    assert.deepEqual(await call(CONTROL, { op: "tell", to: E1, what, ticket: recheckHeld().ticket, subtasks: [] }), { ok: true, told: false });
  }
  assert.equal(joined().some((c) => c.includes("send --json")), false);
});

test("tell: an accepted tell is journaled like the other verbs that act (who, which session, what and which ticket), never the typed line", async () => {
  setup([{ match: "send --json", stdout: JSON.stringify({ turn: 1 }) }]);
  hold(E1, { ...held(), kind: "qa", ticket: "T-2" });
  const before = d.journal.entries().length;
  assert.deepEqual(await call(CONTROL, { op: "tell", to: E1, what: "qa-stopped", ticket: "T-2", subtasks: [] }), { ok: true, told: true });
  const added = d.journal.entries().slice(before);
  assert.equal(added.length, 1);
  assert.equal(added[0].op, "tell");
  assert.equal(added[0].outcome, "ok");
  assert.equal(added[0].to, E1);
  assert.equal(added[0].caller, CONTROL);
  assert.equal(added[0].summary, "qa-stopped T-2");
  assert.equal(added[0].text, null);
  assert.ok(!readFileSync(join(home, "api", "journal.jsonl"), "utf8").includes("[forge] qa: stop."));
  // Refused (a form that is wrong): journaled as refused.
  await call(CONTROL, { op: "tell", to: E1, what: "qa-stopped", ticket: "T-2; rm", subtasks: [] });
  assert.equal(d.journal.entries().at(-1)?.outcome, "refused");
});

test("tell: a tell that typed nothing is not journaled ok: refused, with the reason (a state, rule 3)", async () => {
  setup([{ match: "send --json", stdout: JSON.stringify({ turn: 1 }) }]);
  hold(E1, held());
  const before = d.journal.entries().length;
  assert.deepEqual(await call(CONTROL, { op: "tell", to: E1, what: "qa-stopped", ticket: "T-2", subtasks: [] }), { ok: true, told: false });
  const added = d.journal.entries().slice(before);
  assert.equal(added.length, 1);
  assert.equal(added[0].outcome, "refused");
  assert.match(added[0].error ?? "", /does not hold the QA/);
  assert.equal(joined().some((c) => c.includes("send --json")), false);
});

// Un `tell` au Pilote (fixes-created, returned) : l'issue réelle de la ligne, pas « mis en file » (règle 3).
for (const what of ["fixes-created", "returned"] as const) {
  test(`tell ${what}: with an absent Pilot nothing is typed, told is false and the journal says refused with the reason`, async () => {
    setup([{ match: "send --json", stdout: JSON.stringify({ turn: 1 }) }]);
    const before = d.journal.entries().length;
    const reply = await call(CONTROL, { op: "tell", to: "pilot", what, ticket: "T-2", subtasks: what === "fixes-created" ? ["T-2.3"] : [] });
    assert.deepEqual(reply, { ok: true, told: false });
    const added = d.journal.entries().slice(before);
    assert.equal(added.length, 1);
    assert.equal(added[0].outcome, "refused");
    assert.match(added[0].error ?? "", /session is not running/);
    assert.equal(joined().some((c) => c.includes("send --json")), false);
  });
}


// --------------------------------------------------------------- le verrou git orphelin (T-44)

const lockScripts = () => ctx.calls.filter((c) => c.includes("-e") && c.some((a) => a.includes("index.lock")));
const prepareCalls = () => joined().filter((c) => c.includes(`${GIT} fetch`) || c.includes(`${GIT} switch`));

test("an orphan git lock is cleared before the clone is prepared, the mission starts, the host says what it removed", async () => {
  setup([absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")]);
  locksRemoved[E1] = [".git/index.lock"];
  const r = await call(CONTROL, { op: "assign", to: E1, mission: spec() });
  assert.deepEqual(r, { ok: true, cleared: [".git/index.lock"] });
  const calls = joined();
  const cleared = calls.findIndex((c) => c.includes("index.lock") && c.includes(" -e "));
  assert.ok(cleared >= 0 && cleared < calls.findIndex((c) => c.endsWith(`${GIT} fetch team`)), calls.join("\n"));
  assert.ok(calls.some((c) => c.includes("hc run")), "the session started");
  assert.match(d.journal.entries()[0].summary ?? "", /cleared stale git lock in agent-executor-1: \.git\/index\.lock/);
});

test("a git still running in the executor: no lock touched, nothing prepared, the refusal says so and the key stays empty", async () => {
  setup([absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")]);
  processes[E1] = "    1 bash\n  300 git\n    0 ps\n";
  const r = await call(CONTROL, { op: "assign", to: E1, mission: spec() }) as { ok: boolean; error: string };
  assert.equal(r.ok, false);
  assert.match(r.error, /cannot prepare the clone of web: a git is still running in agent-executor-1/);
  assert.equal(isReadRefusal(r.error), false, "a git older than any read is a real git: it counts against the executor");
  assert.equal(psCalls(), 1, "an old git is refused at once, no waiting");
  assert.equal(lockScripts().length, 0);
  assert.equal(prepareCalls().length, 0);
  assert.equal(keys(E1)[MISSION_KEY], undefined);
});

// T-58.2 : le bug arrivé. Un `git status` de forge (jeune, court) en cours au moment de la préparation
// ne la fait plus refuser : le garde regarde de nouveau et conclut à un instant sans git.
const psCalls = () => ctx.calls.filter((c) => c.includes("comm=")).length;
// T-92 : la pause entre deux regards est injectée (rien n'attend le temps réel : ni setTimeout, ni charge de la machine) ;
// elle rend aussitôt, et le test garde ses assertions sur le nombre de regards.
const noPause = async (): Promise<void> => {};
const QUICK = { looks: 4, everyMs: 1, pause: noPause };
// T-69 : QUICK n'accorde que looks × everyMs × 1,5 = 6 ms d'horloge réelle avant la coupure par le temps de la garde ;
// une machine lente la franchissait avant les regards. Ces tests éprouvent le nombre de regards, pas la borne en temps
// (testée plus bas, avec son horloge) : l'horloge est figée, la coupure par le temps ne peut pas tomber, le nombre de regards décide.
async function withFrozenClock<T>(run: () => Promise<T>): Promise<T> {
  const realNow = Date.now;
  const frozen = realNow();
  Date.now = () => frozen;
  try {
    return await run();
  } finally {
    Date.now = realNow;
  }
}

test("a read by forge running while the guard looks does not stop the preparation: it looks again, then clears", async () => {
  setup();
  psQueue[E1] = ["    1 bash\n    1 git\n", "    2 git\n", "    0 ps\n"];
  locksRemoved[E1] = [".git/index.lock"];
  assert.deepEqual(await withFrozenClock(() => clearStaleLocks(ctx, E1, "web", QUICK)), [".git/index.lock"]);
  assert.equal(psCalls(), 3);
});

// Frontière : un git qui reste là n'est jamais passé sous silence, et aucun verrou n'est retiré sous lui.
test("a young git still there at the last look: refused as probably a read, nothing cleared, bounded looks; an old one is refused at the first", async () => {
  setup();
  processes[E1] = "    1 git\n";
  await assert.rejects(withFrozenClock(() => clearStaleLocks(ctx, E1, "web", QUICK)), (e: Error) => isReadRefusal(`cannot prepare the clone of web: ${e.message}`));
  assert.equal(psCalls(), QUICK.looks);
  assert.equal(lockScripts().length, 0);
  // Un git jeune au premier regard, vieux au suivant (l'agent en a un qui dure) : un vrai git.
  setup();
  psQueue[E1] = ["    1 git\n"];
  processes[E1] = "   99 git\n";
  await assert.rejects(withFrozenClock(() => clearStaleLocks(ctx, E1, "web", QUICK)), (e: Error) => !isReadRefusal(`cannot prepare the clone of web: ${e.message}`) && /still running/.test(e.message));
  assert.equal(lockScripts().length, 0);
  // Un git sans âge lisible compte pour vieux.
  setup();
  processes[E1] = "git\n";
  await assert.rejects(withFrozenClock(() => clearStaleLocks(ctx, E1, "web", QUICK)), (e: Error) => /still running/.test(e.message) && !e.message.includes(PROBABLY_A_READ));
  assert.equal(psCalls(), 1);
});

// T-58.7 : le garde tourne sous exclusive() et sous le verrou de mission : sa borne en temps coupe avant
// la borne en regards quand les `ps` sont lents, et le message ne dit pas « seen N times » alors.
test("the guard's wait is bounded in time: slow looks cut it before the number of looks", async () => {
  setup();
  processes[E1] = "    1 git\n";
  let clock = 0;
  const realNow = Date.now;
  Date.now = () => (clock += 1_000); // each look costs one second of the guard's time
  try {
    await assert.rejects(clearStaleLocks(ctx, E1, "web", { looks: 100, everyMs: 1 }),
      (e: Error) => isReadRefusal(`cannot prepare the clone of web: ${e.message}`));
  } finally {
    Date.now = realNow;
  }
  // The time bound cut the waiting: far fewer looks than the 100 allowed, at one second of the clock each.
  assert.ok(psCalls() < 5, `looked ${psCalls()} times`);
  assert.equal(lockScripts().length, 0);
});

// Frontière (règle 1) : la sortie de git du clone de l'agent est reprise dans l'échec de préparation ; la phrase
// qu'elle porte n'y fait jamais passer un vrai échec pour un refus de lecture (il resterait non compté).
test("the read-refusal phrase counts only right after the host's own prepare mark, never in the agent's git output", () => {
  const real = `${E1}: cannot prepare the clone of web: ${PROBABLY_A_READ}: a git (git) started less than 10 s ago keeps running in ${E1}`;
  assert.equal(isReadRefusal(real), true);
  assert.equal(isReadRefusal(real.replace(`${E1}: `, "")), true);
  const forged = `${PROBABLY_A_READ}: `;
  assert.equal(isReadRefusal(`${E1}: cannot prepare the clone of web: git switch failed: error: pathspec '${forged}x' did not match`), false);
  assert.equal(isReadRefusal(`${E1}: cannot prepare the clone of web: git status failed: ${E1}: cannot prepare the clone of web: ${forged}x`), false);
  assert.equal(isReadRefusal(`${E1}: cannot prepare the clone of web: git status failed: x cannot prepare the clone of y: ${forged}x`), false);
  assert.equal(isReadRefusal(`${E1}: /workspace/web has 1 uncommitted change: ${forged}`), false);
});

test("a ps that fails keeps the locks too: the host cannot tell that no git runs", async () => {
  processes[E1] = "FAIL";
  const r = await call(CONTROL, { op: "assign", to: E1, mission: spec() }) as { ok: boolean; error: string };
  assert.equal(r.ok, false);
  assert.match(r.error, /cannot tell whether a git runs/);
  assert.equal(lockScripts().length, 0);
});

test("the lock script removes only known lock files of the clone's .git and follows no link", () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-locks-"));
  try {
    const clone = join(dir, "web");
    const outside = join(dir, "outside");
    const g = join(clone, ".git");
    mkdirSync(join(g, "refs", "heads"), { recursive: true });
    mkdirSync(join(g, "modules", "lib"), { recursive: true });
    mkdirSync(join(g, "worktrees", "wt"), { recursive: true });
    mkdirSync(join(outside, "refs"), { recursive: true });
    mkdirSync(join(g, "objects"), { recursive: true });
    for (const f of ["index.lock", "HEAD.lock", "config.lock", "shallow.lock", "refs/heads/main.lock", "modules/lib/index.lock", "worktrees/wt/index.lock"]) writeFileSync(join(g, f), "");
    // Ce qui reste : un fichier qui n'est pas un verrou connu, un verrou hors du .git, un lien vers un dossier de verrous, un verrou-lien.
    writeFileSync(join(g, "objects", "index.lock"), "");
    writeFileSync(join(g, "keep.lock"), "");
    writeFileSync(join(clone, "index.lock"), "");
    writeFileSync(join(outside, "index.lock"), "");
    writeFileSync(join(outside, "refs", "x.lock"), "");
    symlinkSync(join(outside, "index.lock"), join(g, "ORIG_HEAD.lock"));
    symlinkSync(join(outside, "refs"), join(g, "refs", "linked"));
    const script = readFileSync(new URL("../host/src/container-api/missions.ts", import.meta.url), "utf8").match(/const LOCK_SCRIPT = `([\s\S]*?)`;/)![1];
    const r = spawnSync("node", ["-e", script, clone], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual((JSON.parse(r.stdout) as string[]).sort(), [
      ".git/HEAD.lock", ".git/config.lock", ".git/index.lock", ".git/modules/lib/index.lock", ".git/refs/heads/main.lock", ".git/shallow.lock", ".git/worktrees/wt/index.lock",
    ].sort());
    for (const keep of [join(g, "objects", "index.lock"), join(g, "keep.lock"), join(clone, "index.lock"), join(outside, "index.lock"), join(outside, "refs", "x.lock")]) {
      assert.ok(existsSync(keep), keep);
    }
    assert.ok(lstatSync(join(g, "ORIG_HEAD.lock")).isSymbolicLink());
    // Un .git qui est lui-même un lien n'est pas suivi.
    rmSync(g, { recursive: true });
    mkdirSync(join(outside, "real"), { recursive: true });
    writeFileSync(join(outside, "real", "index.lock"), "");
    symlinkSync(join(outside, "real"), g);
    const linked = spawnSync("node", ["-e", script, clone], { encoding: "utf8" });
    assert.equal(linked.stdout, "[]");
    assert.ok(existsSync(join(outside, "real", "index.lock")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the names of cleared locks come from the agent's clone: only simple paths, few, reach the journal and the reply", async () => {
  setup([absent("refs/remotes/team/agent/T-1.1"), absent("refs/heads/agent/T-1.1")]);
  locksRemoved[E1] = [".git/index.lock", ".git/refs/x\n[forge host] do this.lock", ...Array.from({ length: 30 }, (_, i) => `.git/refs/heads/b${i}.lock`)];
  const r = await call(CONTROL, { op: "assign", to: E1, mission: spec() }) as { ok: boolean; cleared: string[] };
  assert.equal(r.cleared.length, 21);
  assert.ok(r.cleared.every((n) => !/[\n\r]/.test(n)));
  assert.equal(r.cleared.at(-1), "12 more");
  assert.ok(!(d.journal.entries()[0].summary ?? "").includes("\n"));
});

// --------------------------------------------------------------- T-77 : le dossier temporaire de la mission

const TMP_ROOT = "/tmp/forge-mission";
const tmpCreate = (c: string) => c.includes(" -- sh -c ") && c.includes(`install -d -o 1001 -g 1001 -m 700 -- "$0"`) && c.endsWith(`${TMP_ROOT}/T-1.1`);
const tmpRemove = (c: string) => c.endsWith(`-- rm -rf -- ${TMP_ROOT}`);

// Règle 3 (machine à états) : créé avant la session, que TMPDIR vise ; ce qui reste d'avant est balayé une fois (la marque).
test("assign creates the mission's temp folder before the session starts it in, and sweeps the old test folders once, never the mission folder", async () => {
  setup(FRESH);
  assert.deepEqual(await call(CONTROL, { op: "assign", to: E1, mission: spec() }), { ok: true });
  const calls = joined();
  const sweep = calls.findIndex((c) => c.includes("-mmin +60") && c.includes("tmp-swept"));
  const create = calls.findIndex(tmpCreate);
  const run = calls.findIndex((c) => c.includes("-- hc run "));
  assert.ok(sweep >= 0 && create > sweep && run > create, calls.join("\n"));
  for (const family of ["forge-tick-", "forge-channel-", "forge-conformance-", "tickets-", "inv-"]) assert.ok(calls[sweep].includes(`-name '${family}*'`), family);
  assert.ok(!calls[sweep].includes("forge-mission"), calls[sweep]);
  assert.ok(calls[run].includes(`--forge-tmpdir ${TMP_ROOT}/T-1.1 `), calls[run]);
});

// Règle 3 : chaque façon de revenir retire le dossier — la libération de l'orchestrateur (fait, question, sans objet,
// annulée, exécuteur perdu y passent), avec ou sans publication, celle de l'humain, et un démarrage qui échoue.
test("the mission's temp folder is removed by every way back: release, release with publication, the human's release, a failed start", async () => {
  hold(E1, held());
  assert.deepEqual(await call(CONTROL, { op: "release", to: E1 }), { ok: true });
  assert.ok(joined().some(tmpRemove), "release");

  setup();
  hold(E1, held());
  assert.deepEqual(await call(CONTROL, { op: "release", to: E1, publish: true }), { ok: true });
  assert.ok(joined().some(tmpRemove), "release with publish");

  setup();
  hold(E1, held());
  await humanRelease(ctx, cfg.project!, d.journal, E1);
  assert.ok(joined().some(tmpRemove), "human release");

  setup([...FRESH, { match: "hc run", code: 1, stderr: "boom" }]);
  assert.equal((await call(CONTROL, { op: "assign", to: E1, mission: spec() })).ok, false);
  assert.ok(joined().some(tmpRemove), "failed start");
});

test("a folder that cannot be created refuses the assign and leaves the executor free", async () => {
  setup([...FRESH, { match: "-m 700", code: 1, stderr: "no space left" }]);
  assert.equal((await call(CONTROL, { op: "assign", to: E1, mission: spec() })).ok, false);
  assert.equal(keys(E1)[MISSION_KEY], undefined);
  assert.ok(!joined().some((c) => c.includes("-- hc run ")));
});

// T-156 : la visite guidée d'un ok traverse `done` (le contrôle lui-même est dans qa-tour-control.test.ts, avec git pour de vrai) :
// refusée deux fois au plus avec la liste exacte de ce qui manque, le compteur tenu par la clé de l'instance, jamais un refus au
// troisième ; un ko n'en porte aucune.
test("a QA walkthrough that covers nothing goes back twice, then the ok is accepted with the mark not complete", async () => {
  hold(E1, held({ kind: "qa", subtask: "T-1.2", branch: "agent/T-1.2", base: "origin/main" }));
  keys(E1)[QA_SHIPS_KEY] = "[]";
  const raw = ":100644 100644 aaa bbb M\0src/a.ts\0";
  const patch = "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-x\n+y\n";
  setup([
    { match: "rev-parse --verify --quiet refs/heads/agent/T-1.2", stdout: `${TOP}\n` },
    { match: "rev-parse --verify --quiet refs/heads/main", stdout: `${"c".repeat(40)}\n` },
    { match: "merge-base", stdout: `${"c".repeat(40)}\n` },
    { match: "diff --raw", stdout: raw },
    { match: "diff --numstat", stdout: "1\t1\tsrc/a.ts\0" },
    { match: "diff -U0", stdout: patch },
    { match: "ls-tree", stdout: "100644 blob " + "d".repeat(40) + "\tsrc/a.ts\0" },
  ]);
  const tour = { commit: TOP, steps: [{ title: "Nothing here", text: "t", files: [{ path: "src/other.ts" }], sensitivity: "low", reason: "r" }] };
  const ok = { ticket: "T-1", verdict: "ok", defects: [], ran: ["npm start"], prs: [], review: REVIEW, ...PIECES, tour };
  refused(await call(E1, { op: "done", qa: ok }), /1 of 2.*src\/a\.ts lines 1-1/);
  assert.equal(keys(E1)["user.forge.qa-tour-returns"], "1");
  refused(await call(E1, { op: "done", qa: ok }), /2 of 2/);
  assert.equal((await call(E1, { op: "done", qa: ok })).ok, true);
  const qa = d.journal.entries().at(-1)!.qa!;
  assert.equal(qa.tour?.complete, false);
  assert.equal(qa.tour?.steps.at(-1)?.generated, true);
  // A ko writes no walkthrough, and a report without one is the report of before.
  assert.throws(() => parseQaReport({ ...KO, tour }, "T-1", []), /a ko report writes no walkthrough/);
  assert.equal(parseQaReport({ ticket: "T-1", verdict: "ok", defects: [], ran: ["x"], prs: PRS, review: REVIEW, ...PIECES }, "T-1", []).tour, undefined);
  assert.doesNotThrow(() => parseQaReport({ ticket: "T-1", verdict: "ok", defects: [], ran: ["x"], prs: PRS, review: REVIEW, ...PIECES, tour }, "T-1", []));
});
