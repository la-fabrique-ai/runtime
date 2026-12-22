// T-132.1 : arrêter une mission (host/src/container-api/stop.ts) : la marque, l'interruption, la ligne fixe,
// l'échéance de l'hôte, la reprise, un seul arrêt par exécuteur, un orchestrateur plus ancien (`release`).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule, type FakeContext } from "./lib/fake-context.ts";
import { FakeIncus } from "./lib/fake-incus.ts";
import { parseConfig } from "../host/src/services/config/config.ts";
import { Journal } from "../host/src/container-api/journal.ts";
import { handleMission, MISSION_KEY, type ApiDeps } from "../host/src/container-api/missions.ts";
import { settleStops, STOP_KEY, STOP_WAIT_MS, stopLine, STOP_REASONS } from "../host/src/container-api/stop.ts";
import { AGENT_PROFILE_KEY } from "../host/src/services/sessions/hc-session.ts";
import { CONTROL, executorName, projectMembers } from "../host/src/services/project/project.ts";
import type { HeldMission } from "../shared/src/container-api/missions.ts";

const cfg = parseConfig("/c.json", {
  limits: { memory: "64MiB" },
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 2 }, tickets: { base: "~/tickets" } },
});
const E1 = executorName(1);
const E2 = executorName(2);
const member = (name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;
const MISSION: HeldMission = { kind: "qa", ticket: "T-1", subtask: "T-1.1", repository: "web", branch: "agent/T-1.1", base: "origin/main" };
const START = Date.parse("2026-11-25T10:00:00Z");

let home: string;
let fake: FakeIncus;
let ctx: FakeContext;
let d: ApiDeps;
let clock: number;
// L'état que `hc get agent` rend, par container ; `hc kill` le met à exited.
let sessions: Record<string, string>;

function setup(rules: ExecRule[] = []): void {
  const own = fakeContext({ incus: fake, rules });
  ctx = own;
  const inner = own.exec;
  own.exec = async (argv, opts) => {
    const hc = argv.indexOf("hc");
    if (hc > 0 && argv[0] === "incus") {
      const container = argv[argv.indexOf("exec") + 1];
      const verb = argv[hc + 1];
      if (verb === "get") {
        own.calls.push(argv);
        const state = sessions[container] ?? "none";
        if (state === "none") return { code: 3, stdout: "", stderr: '{"error":{"kind":"not_found"}}' };
        return { code: 0, stdout: JSON.stringify(state === "exited" ? { state: "finished", exit_code: 0, status: null }
          : { argv: ["/usr/local/bin/forge-agent"], state: "live", status: { state } }), stderr: "" };
      }
      if (verb === "interrupt") {
        own.calls.push(argv);
        return { code: 0, stdout: JSON.stringify({ outcome: "stopped", key: "esc" }), stderr: "" };
      }
      if (verb === "send") {
        own.calls.push(argv);
        return { code: 0, stdout: JSON.stringify({ turn: 1 }), stderr: "" };
      }
      if (verb === "kill") sessions[container] = "exited";
    }
    return inner(argv, opts);
  };
  // Le temps ne passe que par `sleep` : l'attente de 60 s est virtuelle.
  own.sleep = async (ms) => { clock += ms; };
  d = { ctx, cfg, journal: Journal.open(join(home, "api", "journal.jsonl")), secrets: [], now: () => new Date(clock), hostMemory: 2 ** 40 };
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-api-stop-"));
  process.env.FORGE_HOME = home;
  process.env.XDG_DATA_HOME = join(home, "data");
  mkdirSync(join(home, "data"), { recursive: true });
  writeFileSync(join(home, "unused"), "");
  fake = FakeIncus.withRuntime();
  for (const name of [CONTROL, E1, E2]) fake.addInstance("agent-forge", name, { status: "Running" });
  sessions = {};
  clock = START;
  setup();
});
afterEach(async () => {
  await settleStops();
  rmSync(home, { recursive: true, force: true });
  for (const k of ["FORGE_HOME", "XDG_DATA_HOME"]) delete process.env[k];
});

const call = (caller: string, req: Record<string, unknown>) => handleMission(d, member(caller), JSON.stringify(req));
const keys = (name: string) => fake.instances.get("agent-forge")!.get(name)!.config;
const joined = () => ctx.calls.map((c) => c.join(" "));
const index = (re: RegExp) => joined().findIndex((c) => re.test(c));
const holding = (name: string, tool = "claude", mission: HeldMission = MISSION) => {
  keys(name)[MISSION_KEY] = JSON.stringify(mission);
  keys(name)[AGENT_PROFILE_KEY] = JSON.stringify({ agent: tool, model: null, effort: null });
  sessions[name] = "working";
};

// Règle 1 : un exécuteur n'arrête aucune mission, la sienne comprise ; le contrôle seul a le verbe.
test("an executor cannot stop a mission: stop is not a verb of its socket", async () => {
  holding(E2);
  const r = await call(E1, { op: "stop", to: E2 });
  assert.deepEqual(r, { ok: false, error: "stop is not a verb of the executor container" });
  assert.equal(keys(E2)[STOP_KEY], undefined);
  assert.equal(ctx.calls.length, 0);
});

// Règle 1 : la requête ne porte pas de texte : une raison hors de la liste fermée est refusée, un champ de plus aussi.
test("stop takes a reason from a closed list and nothing else", async () => {
  holding(E1);
  for (const extra of [{ reason: "because I say so" }, { text: "hello" }]) {
    const r = await call(CONTROL, { op: "stop", to: E1, ...extra });
    assert.equal(r.ok, false);
  }
  assert.equal(keys(E1)[STOP_KEY], undefined);
  assert.ok(!joined().some((c) => /hc.* (send|interrupt)/.test(c)));
});

// Règle 1 : la ligne tapée est celle de l'hôte : une constante et la phrase fixe d'un code.
test("the typed line holds only fixed text, one argv element, for each reason", async () => {
  for (const reason of STOP_REASONS) {
    ctx.calls.length = 0;
    holding(E1);
    delete keys(E1)[STOP_KEY];
    clock = START;
    assert.deepEqual(await call(CONTROL, { op: "stop", to: E1, reason }), { ok: true, stopping: true });
    await settleStops();
    const send = ctx.calls.find((c) => c.includes("send"))!;
    assert.equal(send.at(-1), stopLine(reason));
    assert.equal(send.at(-2), "agent");
  }
});

// Règle 3 : marqué, interrompu, ligne tapée, session tuée à l'échéance, libéré.
test("stop: marks the executor, interrupts, types the line, kills at the deadline, releases", async () => {
  holding(E1);
  const reply = await call(CONTROL, { op: "stop", to: E1 });
  assert.deepEqual(reply, { ok: true, stopping: true });
  // La main est rendue tout de suite : la marque est posée, la mission encore tenue.
  assert.equal(JSON.parse(keys(E1)[STOP_KEY]).at, new Date(START).toISOString());
  assert.ok(keys(E1)[MISSION_KEY]);
  // Une mission en arrêt ne se confie ni ne se reprend : l'orchestrateur la lit « paused ».
  const rows = await call(CONTROL, { op: "status" });
  assert.deepEqual((rows as unknown as { executors: { name: string; session: string }[] }).executors.find((e) => e.name === E1)?.session, "paused");
  const assign = await call(CONTROL, { op: "assign", to: E1, mission: { ...MISSION, instruction: "x", files: { spec: null, answers: null, split: null }, briefs: [] } });
  assert.equal(assign.ok, false);
  await settleStops();
  const [interrupt, send, kill] = [index(/hc interrupt/), index(/hc send/), index(/hc kill/)];
  assert.ok(interrupt >= 0 && send > interrupt && kill > send, joined().join("\n"));
  assert.ok(clock - START >= STOP_WAIT_MS, "the host waited the whole delay");
  assert.equal(keys(E1)[MISSION_KEY], undefined);
  assert.equal(keys(E1)[STOP_KEY], undefined);
});

// Règle 3 : l'agent qui est sorti avant l'échéance n'est pas attendu.
test("a session that is gone ends the wait before the deadline", async () => {
  holding(E1);
  await call(CONTROL, { op: "stop", to: E1 });
  sessions[E1] = "exited";
  await settleStops();
  assert.ok(clock - START < STOP_WAIT_MS);
  assert.equal(keys(E1)[MISSION_KEY], undefined);
});

// Règle 3 : un arrêt demandé deux fois n'en fait qu'un.
test("a stop asked twice is one stop", async () => {
  holding(E1);
  await call(CONTROL, { op: "stop", to: E1 });
  clock += 5000;
  const again = await call(CONTROL, { op: "stop", to: E1, reason: "cancelled" });
  assert.deepEqual(again, { ok: true, stopping: true });
  await settleStops();
  assert.equal(joined().filter((c) => /hc interrupt/.test(c)).length, 1);
  assert.equal(joined().filter((c) => /hc send/.test(c)).length, 1);
  assert.equal(keys(E1)[MISSION_KEY], undefined);
});

// Règle 3 : un exécuteur libre n'a rien à arrêter ; aucune marque n'est posée.
test("stopping a free executor marks nothing", async () => {
  assert.deepEqual(await call(CONTROL, { op: "stop", to: E1 }), { ok: true, stopping: false });
  assert.equal(keys(E1)[STOP_KEY], undefined);
});

// Règle 3 : un outil qu'on ne sait pas interrompre passe de la marque à la mort de la session.
test("OpenCode is not interrupted and gets no line: the mark goes straight to the kill", async () => {
  holding(E1, "opencode");
  await call(CONTROL, { op: "stop", to: E1 });
  await settleStops();
  assert.ok(!joined().some((c) => /hc (interrupt|send)/.test(c)));
  assert.ok(index(/hc kill/) >= 0);
  assert.equal(keys(E1)[MISSION_KEY], undefined);
});

// Règle 3 : la reprise après un redémarrage. Une marque plus vieille que le délai reprend à la mort de la session,
// sans interrompre ni taper ; une plus jeune n'attend que ce qui reste.
test("after a restart, the next status finishes an old mark at once and waits out a young one", async () => {
  holding(E1);
  keys(E1)[STOP_KEY] = JSON.stringify({ at: new Date(START - STOP_WAIT_MS - 1).toISOString() });
  await call(CONTROL, { op: "status" });
  await settleStops();
  assert.ok(!joined().some((c) => /hc (interrupt|send)/.test(c)));
  assert.ok(index(/hc kill/) >= 0);
  assert.equal(clock, START);
  assert.equal(keys(E1)[MISSION_KEY], undefined);

  holding(E2);
  keys(E2)[STOP_KEY] = JSON.stringify({ at: new Date(START - 45_000).toISOString() });
  await call(CONTROL, { op: "status" });
  await settleStops();
  assert.ok(clock - START >= 15_000 && clock - START < STOP_WAIT_MS);
  assert.equal(keys(E2)[MISSION_KEY], undefined);
});

// Règle 2 : un orchestrateur plus ancien ne connaît que `release` : il marche, et lève la marque.
test("release still works, and a release during a stop ends it", async () => {
  holding(E1);
  await call(CONTROL, { op: "stop", to: E1 });
  assert.deepEqual(await call(CONTROL, { op: "release", to: E1 }), { ok: true });
  await settleStops();
  assert.equal(keys(E1)[MISSION_KEY], undefined);
  assert.equal(keys(E1)[STOP_KEY], undefined);
  // Libérée par `release` : l'arrêt ne tue pas la session une fois de plus.
  assert.equal(joined().filter((c) => /hc kill/.test(c)).length, 1);
});
