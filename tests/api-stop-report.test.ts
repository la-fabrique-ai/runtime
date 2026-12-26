// T-132.3 : le compte rendu d'étape d'une mission arrêtée : le verbe `interim` de l'exécuteur (refusé après l'échéance), le
// compte rendu minimal et fixe de l'hôte, l'évènement `stopped` que l'orchestrateur lit.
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
import { settleStops, STOP_KEY, stopValue } from "../host/src/container-api/stop.ts";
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
let clone: { changes: { xy: string; path: string; size: number; tracked: boolean }[]; staged: boolean; commits: string[][]; ahead: number; head: string; aborted: number; copies: number; copyFails: boolean };

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-api-stopreport-"));
  process.env.FORGE_HOME = home;
  process.env.XDG_DATA_HOME = join(home, "data");
  process.env.FORGE_MIRRORS = join(home, "mirrors");
  mkdirSync(join(home, "data"), { recursive: true });
  fake = FakeIncus.withRuntime();
  for (const name of [CONTROL, E1]) fake.addInstance("agent-forge", name, { status: "Running" });
  session = "working";
  clock = START;
  clone = { changes: [], staged: false, commits: [], ahead: 0, head: "refs/heads/agent/T-1.1", aborted: 0, copies: 0, copyFails: false };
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
        if (name === "status" && sub.includes("-z")) return ok(clone.changes.map((c) => `${c.xy} ${c.path}`).join("\0") + (clone.changes.length ? "\0" : ""));
        if (name === "status") return ok(clone.changes.filter((c) => c.tracked).map((c) => `${c.xy} ${c.path}\n`).join(""));
        if (name === "symbolic-ref") return ok(clone.head + "\n");
        if (name === "add") { clone.staged = true; return ok(); }
        if (name === "diff") return ok("", clone.staged ? 1 : 0);
        if (name === "commit") {
          clone.commits.push(cmd);
          const left = clone.changes.filter((c) => c.size > WIP_FILE_MAX);
          clone.changes = left; clone.staged = false; clone.ahead += 1;
          return ok();
        }
        if (name === "rev-list") return ok(`${clone.ahead}\n`);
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


const events = async () => ((await call(CONTROL, { op: "events", after: 0 })) as unknown as { events: Record<string, unknown>[] }).events;
const mark = (reason?: "cancelled") => { keys()[STOP_KEY] = stopValue(new Date(START), reason); };

// Règle 1 : l'agent ne rend son compte rendu d'étape que pendant l'arrêt de sa mission, et seulement dans le délai de l'hôte.
test("an interim report is accepted within the host's deadline, once, and refused after it or without a stop", async () => {
  holding(DEV);
  const say = (report: string) => call(E1, { op: "interim", report });
  assert.equal(((await say("early")) as { ok: boolean }).ok, false, "no stop under way: refused");
  mark();
  clock = START + 59_000;
  assert.equal(((await say("Where I am: the parser is done.")) as { ok: boolean }).ok, true);
  assert.equal(((await say("again")) as { ok: boolean }).ok, false, "one report per stop");
  keys()[STOP_KEY] = stopValue(new Date(START));
  clock = START + 61_000;
  const late = (await call(E1, { op: "interim", report: "too late" })) as { ok: boolean; error?: string };
  assert.equal(late.ok, false);
  assert.match(late.error ?? "", /has passed/);
});

// Règle 1 : un rendu à temps met fin à l'attente ; l'évènement porte le texte de l'agent, rien de plus.
test("a report given in time ends the wait; the stopped event carries it and the host's flags", async () => {
  holding(DEV);
  mark("cancelled");
  clock = START + 5_000;
  await call(E1, { op: "interim", report: "Parser committed; cache not started." });
  // Un arrêt marqué que ce processus ne suit pas reprend au tour de l'orchestrateur.
  await call(CONTROL, { op: "status" });
  await settleStops();
  assert.equal(keys()[MISSION_KEY], undefined);
  const stopped = (await events()).filter((e) => e.kind === "stopped");
  assert.equal(stopped.length, 1);
  assert.deepEqual({ ...stopped[0], id: 0 }, {
    id: 0, kind: "stopped", executor: E1, ticket: "T-1", subtask: "T-1.1", report: "Parser committed; cache not started.",
    agentReported: true, reason: "cancelled", mission: "dev",
  });
});

// Règle 1 : sans rien rendu, l'hôte écrit le compte rendu minimal et fixe, sans aucun texte d'agent ni de requête.
test("when the agent gives nothing, the host writes the fixed minimal report", async () => {
  holding(DEV);
  clone.changes = [{ xy: " M", path: "a.ts", size: 10, tracked: true }];
  await call(CONTROL, { op: "stop", to: E1, reason: "cancelled" });
  await settleStops();
  const [ev] = (await events()).filter((e) => e.kind === "stopped");
  assert.equal(ev!.agentReported, false);
  const text = ev!.report as string;
  assert.match(text, /interrupted by forge/);
  assert.ok(text.includes(WIP_MESSAGE), "the work-in-progress commit is named");
  assert.match(text, /no interim report/);
  // Aucun mot de la mission ni de la requête n'y entre.
  assert.ok(!text.includes("T-1") && !text.includes("agent/T-1.1") && !text.includes("cancelled"));
});

// T-135, règle 2 : la forme de l'évènement de fin quand le travail non commité est perdu : la cause, un code fermé ; rien d'autre.
test("a failed copy still ends the stop: the stopped event carries the closed cause", async () => {
  holding(DEV);
  clone.changes = [{ xy: " M", path: "a.ts", size: 10, tracked: true }];
  clone.copyFails = true;
  await call(CONTROL, { op: "stop", to: E1, reason: "cancelled" });
  await settleStops();
  const [ev] = (await events()).filter((e) => e.kind === "stopped");
  assert.deepEqual({ ...ev, id: 0, report: "" }, {
    id: 0, kind: "stopped", executor: E1, ticket: "T-1", subtask: "T-1.1", report: "",
    agentReported: false, reason: "cancelled", mission: "dev", lost: "copy-failed",
  });
  assert.equal(keys()[MISSION_KEY], undefined);
});

// Règle 2 : un orchestrateur plus ancien ne voit que `release` : sans arrêt, aucun évènement neuf ne lui arrive.
test("without any stop, the events are the old kinds only; a release writes no stopped event", async () => {
  holding(DEV);
  await call(CONTROL, { op: "release", to: E1 });
  assert.deepEqual((await events()).filter((e) => e.kind === "stopped"), []);
});
