// T-132.2 : ce que l'arrêt d'une mission garde (host/src/container-api/stop-commit.ts, `keepStoppedWork`) : le commit
// « travail en cours » dans l'instance, sa copie dans le miroir d'équipe, la libération, et les trois genres de mission.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type FakeContext } from "./lib/fake-context.ts";
import { FakeIncus } from "./lib/fake-incus.ts";
import { parseConfig } from "../host/src/services/config/config.ts";
import { Journal } from "../host/src/container-api/journal.ts";
import { handleMission, MISSION_KEY, type ApiDeps } from "../host/src/container-api/missions.ts";
import { settleStops, STOP_KEY } from "../host/src/container-api/stop.ts";
import { WIP_FILE_MAX, WIP_MESSAGE } from "../host/src/container-api/stop-commit.ts";
import { AGENT_PROFILE_KEY } from "../host/src/services/sessions/hc-session.ts";
import { CONTROL, executorName, projectMembers } from "../host/src/services/project/project.ts";
import type { HeldMission } from "../shared/src/container-api/missions.ts";

const cfg = parseConfig("/c.json", {
  limits: { memory: "64MiB" },
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/tickets" } },
});
const E1 = executorName(1);
const member = (name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;
const DEV: HeldMission = { kind: "dev", ticket: "T-1", subtask: "T-1.1", repository: "web", branch: "agent/T-1.1", base: "origin/main" };
const START = Date.parse("2026-11-25T10:00:00Z");

let home: string;
let fake: FakeIncus;
let ctx: FakeContext;
let d: ApiDeps;
let clock: number;
let session: string;
// Le clone de l'exécuteur, simulé : ses changements, ce qui est indexé, les commits ajoutés, la copie.
let clone: { changes: { xy: string; path: string; size: number; tracked: boolean }[]; staged: boolean; commits: string[][]; ahead: number; head: string; aborted: number; resets: number; copies: number; copyFails: boolean; gitFails: boolean; silent: boolean; slow: boolean };

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-api-stopwork-"));
  process.env.FORGE_HOME = home;
  process.env.XDG_DATA_HOME = join(home, "data");
  process.env.FORGE_MIRRORS = join(home, "mirrors");
  mkdirSync(join(home, "data"), { recursive: true });
  fake = FakeIncus.withRuntime();
  for (const name of [CONTROL, E1]) fake.addInstance("agent-forge", name, { status: "Running" });
  session = "working";
  clock = START;
  clone = { changes: [], staged: false, commits: [], ahead: 0, head: "refs/heads/agent/T-1.1", aborted: 0, resets: 0, copies: 0, copyFails: false, gitFails: false, silent: false, slow: false };
  const own = fakeContext({ incus: fake, rules: [] });
  ctx = own;
  const inner = own.exec;
  const ok = (stdout = "", code = 0) => ({ code, stdout, stderr: code === 0 ? "" : "boom" });
  own.exec = async (argv, opts) => {
    const line = argv.join(" ");
    if (argv[0] === "git" && line.includes("fetch --no-tags src")) {
      own.calls.push(argv);
      clone.copies += 1;
      return clone.copyFails ? ok("", 1) : ok();
    }
    if (argv[0] === "incus" && argv.includes("exec")) {
      const dash = argv.indexOf("--");
      const cmd = dash >= 0 ? argv.slice(dash + 1) : [];
      const hc = argv.indexOf("hc");
      if (hc > 0) {
        own.calls.push(argv);
        const verb = argv[hc + 1];
        if (verb === "get") return session === "none" ? { code: 3, stdout: "", stderr: '{"error":{"kind":"not_found"}}' } : ok(JSON.stringify(session === "exited" ? { state: "finished", exit_code: 0, status: null } : { argv: ["x"], state: "live", status: { state: session } }));
        if (verb === "interrupt") return ok(JSON.stringify({ outcome: "stopped", key: "esc" }));
        if (verb === "send") return ok(JSON.stringify({ turn: 1 }));
        if (verb === "kill") { session = "exited"; return ok(); }
        return ok();
      }
      const gi = cmd.indexOf("git");
      if (cmd[0] === "stat" || gi >= 0) {
        own.calls.push(argv);
        if (cmd[0] === "stat") {
          const paths = cmd.slice(cmd.indexOf("--") + 1);
          return ok(paths.map((p) => String(clone.changes.find((c) => `/workspace/web/${c.path}` === p)?.size ?? 0)).join("\n") + "\n");
        }
        const args = cmd.slice(gi + 1).filter((a) => a !== "--no-optional-locks");
        const sub = args.slice(args.findIndex((a, i) => i > 1 && !a.startsWith("-") && args[i - 1] !== "-c" && args[i - 1] !== "-C") );
        const name = sub[0] === "--literal-pathspecs" ? "add" : sub[0];
        if (name === "status" && clone.silent) return { code: 1, stdout: "", stderr: "", timedOut: true };
        if (name === "status" && clone.gitFails) return ok("", 128);
        if (name === "status" && sub.includes("-z")) return ok(clone.changes.map((c) => `${c.xy} ${c.path}`).join("\0") + (clone.changes.length ? "\0" : ""));
        if (name === "status") return ok(clone.changes.filter((c) => c.tracked).map((c) => `${c.xy} ${c.path}\n`).join(""));
        if (name === "symbolic-ref") return ok(clone.head + "\n");
        if (name === "add") { clone.staged = true; return ok(); }
        if (name === "diff") return ok("", clone.staged ? 1 : 0);
        if (name === "commit") {
          if (clone.slow) clock += 10 * 60_000;
          clone.commits.push(cmd);
          const left = clone.changes.filter((c) => c.size > WIP_FILE_MAX);
          clone.changes = left; clone.staged = false; clone.ahead += 1;
          return ok();
        }
        if (name === "rev-list") return ok(`${clone.ahead}\n`);
        if (name === "reset") { clone.resets += 1; clone.changes = clone.changes.filter((c) => !c.tracked); return ok(); }
        if (name === "rebase") { clone.aborted += 1; clone.changes = []; return ok(); }
        return ok();
      }
    }
    return inner(argv, opts);
  };
  own.sleep = async (ms) => { clock += ms; };
  d = { ctx, cfg, journal: Journal.open(join(home, "api", "journal.jsonl")), secrets: [], now: () => new Date(clock), hostMemory: 2 ** 40 };
});
afterEach(async () => {
  await settleStops();
  rmSync(home, { recursive: true, force: true });
  for (const k of ["FORGE_HOME", "XDG_DATA_HOME", "FORGE_MIRRORS"]) delete process.env[k];
});

const call = (caller: string, req: Record<string, unknown>) => handleMission(d, member(caller), JSON.stringify(req));
const keys = () => fake.instances.get("agent-forge")!.get(E1)!.config;
const holding = (mission: HeldMission) => {
  keys()[MISSION_KEY] = JSON.stringify(mission);
  keys()[AGENT_PROFILE_KEY] = JSON.stringify({ agent: "claude", model: null, effort: null });
};
const stop = async () => { await call(CONTROL, { op: "stop", to: E1 }); await settleStops(); };
const rows = async () => ((await call(CONTROL, { op: "status" })) as unknown as { executors: { name: string; session: string; mission: unknown }[] }).executors.find((e) => e.name === E1)!;

// Règle 4 : le travail non commité est retrouvé dans le miroir d'équipe, par un commit fixe fait dans l'instance.
test("a dev mission stopped with uncommitted work: committed in the instance, copied, released clean", async () => {
  holding(DEV);
  clone.changes = [{ xy: " M", path: "a.ts", size: 10, tracked: true }, { xy: "??", path: "new file.ts", size: 5, tracked: false }];
  await stop();
  assert.equal(clone.commits.length, 1);
  const argv = clone.commits[0];
  assert.ok(argv.includes("commit") && argv.includes(WIP_MESSAGE), "the fixed message");
  // Un argv dans l'instance, jamais un shell, jamais un git de l'hôte sur le clone.
  assert.ok(!argv.some((a) => /^(sh|bash)$/.test(a)));
  assert.equal(clone.copies, 1, "copied to the team mirror after the commit");
  assert.equal(keys()[MISSION_KEY], undefined);
  assert.equal(keys()[STOP_KEY], undefined);
  assert.notEqual((await rows()).session, "unknown");
});

// T-135, règle 3 : un arrêt dont l'enregistrement échoue finit quand même par une libération, avec la cause dite par un code fermé.
// Ce qui est commité reste, le clone est remis en état, l'exécuteur n'est pas `unknown`, aucun problème n'est levé.
const stoppedEvents = async () => (await events()).filter((e) => e.kind === "stopped");
const freed = async (lost: string) => {
  // Les pannes simulées sont levées : l'état du clone se relit ensuite comme à un tour normal.
  clone.silent = false; clone.gitFails = false; clone.copyFails = false;
  assert.equal(keys()[MISSION_KEY], undefined, "the executor is released");
  assert.equal(keys()[STOP_KEY], undefined);
  assert.equal(clone.changes.filter((c) => c.tracked).length, 0, "no tracked change is left to make the clone unknown");
  assert.notEqual((await rows()).session, "unknown");
  const ev = await stoppedEvents();
  assert.equal(ev.length, 1);
  assert.equal(ev[0]!.lost, lost);
  assert.equal(ev[0]!.kind, "stopped");
  assert.ok(!ctx.calls.some((c) => /\bclean\b/.test(c.join(" "))), "never a clean");
};
const events = async () => ((await call(CONTROL, { op: "events", after: 0 })) as unknown as { events: Record<string, unknown>[] }).events;
const work = () => { clone.changes = [{ xy: " M", path: "a.ts", size: 10, tracked: true }]; };

test("a failed copy releases the executor and says copy-failed; the commit stays", async () => {
  holding(DEV);
  work();
  clone.copyFails = true;
  await stop();
  assert.equal(clone.commits.length, 1, "the commit stays in the clone");
  await freed("copy-failed");
});

test("a file over the bound is left out: the executor is released, too-large", async () => {
  holding(DEV);
  clone.changes = [{ xy: " M", path: "ok.ts", size: 10, tracked: true }, { xy: " M", path: "huge.bin", size: WIP_FILE_MAX + 1, tracked: true }];
  await stop();
  assert.equal(clone.commits.length, 1);
  await freed("too-large");
});

test("HEAD off the mission branch (a rebase under way): no commit, released, not-on-branch; the rebase is abandoned", async () => {
  holding(DEV);
  clone.head = "refs/heads/other";
  clone.ahead = 2;
  work();
  await stop();
  assert.equal(clone.commits.length, 0);
  assert.ok(clone.aborted >= 1, "the rebase is abandoned");
  assert.equal(clone.copies, 1, "what was committed is still copied");
  await freed("not-on-branch");
});

test("an instance that does not answer: released, silent", async () => {
  holding(DEV);
  work();
  clone.silent = true;
  await stop();
  await freed("silent");
});

test("a git that fails: released, git-failed", async () => {
  holding(DEV);
  work();
  clone.gitFails = true;
  await stop();
  await freed("git-failed");
});

// Règle 1 : la fin de l'arrêt a une échéance d'ensemble ; passée, on libère, et la file et le verrou sont rendus.
test("a finish that outlasts its deadline releases the executor and gives back the queue and the lock", async () => {
  holding(DEV);
  work();
  clone.slow = true;
  d.stopFinishMs = 120_000;
  await stop();
  await freed("deadline");
  // La file et le verrou sont rendus : une autre décision sous `exclusive()` passe tout de suite.
  assert.equal(((await call(CONTROL, { op: "status" })) as { ok: boolean }).ok, true);
});

// Règle 4 : rien à commiter, pas de commit vide ; le clone est copié et libéré.
test("a clean clone gets no commit", async () => {
  holding(DEV);
  clone.ahead = 2;
  await stop();
  assert.equal(clone.commits.length, 0);
  assert.equal(clone.copies, 1);
  assert.equal(keys()[MISSION_KEY], undefined);
});

// Règle 6 : la mission retirée en plein travail ne laisse plus l'exécuteur `unknown` (avant : changements suivis, clone sale).
test("a mission removed in the middle of work leaves the executor free, not unknown", async () => {
  holding(DEV);
  clone.changes = [{ xy: " M", path: "a.ts", size: 10, tracked: true }];
  await stop();
  const row = await rows();
  assert.equal(row.mission, null);
  assert.notEqual(row.session, "unknown");
});

// Les trois genres : replacement (ni commit ni copie, rebase abandonné), QA (rien commité ni copié).
test("a rebase is not committed or copied: its rebase is abandoned and it is released", async () => {
  holding({ ...DEV, kind: "rebase" });
  clone.changes = [{ xy: "UU", path: "a.ts", size: 10, tracked: true }];
  await stop();
  assert.equal(clone.commits.length, 0);
  assert.equal(clone.copies, 0);
  assert.equal(clone.aborted, 1);
  assert.equal(keys()[MISSION_KEY], undefined);
});

test("a QA is not committed or copied and is released", async () => {
  holding({ ...DEV, kind: "qa" });
  clone.changes = [{ xy: "??", path: "scratch.txt", size: 1, tracked: false }];
  await stop();
  assert.equal(clone.commits.length, 0);
  assert.equal(clone.copies, 0);
  assert.equal(keys()[MISSION_KEY], undefined);
});
