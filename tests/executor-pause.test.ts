// forge team pause | resume (host/src/container-api/pause.ts) : la machine à
// états de la pause d'un exécuteur, avec le faux incus et un faux hc.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { missionLockPath, withMissionLock } from "../host/src/container-api/mission-lock.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type FakeContext } from "./lib/fake-context.ts";
import { FakeIncus } from "./lib/fake-incus.ts";
import { parseConfig } from "../host/src/services/config/config.ts";
import type { ApiDeps } from "../host/src/container-api/missions.ts";
import { retryWaitingExecutors } from "../host/src/container-api/restarts.ts";
import { memberStatuses, pauseLines, pauseOf, pauseProblems } from "../host/src/workstation-api/reads.ts";
import { Journal } from "../host/src/container-api/journal.ts";
import { handleMission, inspectBranch, MISSION_KEY, SESSIONS_KEY } from "../host/src/container-api/missions.ts";
import { humanPause, humanResume, lookAndPause, resumeOrphanedPauses } from "../host/src/container-api/pause.ts";
import { convergeStance, DRAIN_KEY, PAUSED_KEY, readDrain, readPaused } from "../host/src/container-api/pause-marks.ts";
import type { HeldMission } from "../shared/src/container-api/missions.ts";
import { convergeExecutor } from "../host/src/services/project/provision.ts";
import { CONTROL, executorName, projectMembers } from "../host/src/services/project/project.ts";

const cfg = parseConfig("/c.json", {
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 2 }, tickets: { base: "~/tickets" } },
});
const p = cfg.project!;
const E1 = executorName(1);
const E2 = executorName(2);
const CONVERSATION = "3f2b6c1e-8a4d-4e5f-9b7a-1c2d3e4f5a6b";
const HELD: HeldMission = { kind: "dev", ticket: "T-1", subtask: "T-1.1", repository: "web", branch: "agent/T-1.1", base: "origin/main" };
const member = (name: string) => projectMembers(p).find((m) => m.name === name)!;

let home: string;
let fake: FakeIncus;
let ctx: FakeContext;
let d: ApiDeps;
let journal: Journal;
// L'état que `hc get agent` rend, par container.
let sessions: Record<string, string>;

function setup(): void {
  ctx = fakeContext({ incus: fake, rules: [] });
  const inner = ctx.exec;
  ctx.exec = async (argv, opts) => {
    const hc = argv.indexOf("hc");
    if (hc > 0 && argv[0] === "incus") {
      const container = argv[argv.indexOf("exec") + 1];
      const verb = argv[hc + 1];
      if (verb === "get") {
        ctx.calls.push(argv);
        const state = sessions[container] ?? "none";
        if (state === "none") return { code: 3, stdout: "", stderr: '{"error":{"kind":"not_found"}}' };
        if (state === "exited") return { code: 0, stdout: JSON.stringify({ state: "finished", exit_code: 0 }), stderr: "" };
        if (state === "lost") return { code: 0, stdout: JSON.stringify({ argv: ["/bin/bash"], state: "live" }), stderr: "" };
        return { code: 0, stdout: JSON.stringify({ argv: ["/usr/local/bin/forge-agent"], state: "live", status: { state } }), stderr: "" };
      }
      if (verb === "ls") {
        ctx.calls.push(argv);
        return { code: 0, stdout: JSON.stringify({ hidden_finished: 0, terminals: [] }), stderr: "" };
      }
      if (verb === "kill") sessions[container] = "exited";
      if (verb === "run") sessions[container] = "working";
    }
    return inner(argv, opts);
  };
  journal = Journal.open(join(home, "api", "journal.jsonl"));
  d = { ctx, cfg, journal, secrets: ["tok-123"], now: () => new Date("2026-12-14T10:00:00Z") };
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-pause-"));
  process.env.FORGE_HOME = home;
  process.env.XDG_DATA_HOME = join(home, "data");
  process.env.FORGE_WORKSPACES = join(home, "workspaces");
  process.env.FORGE_MIRRORS = join(home, "mirrors");
  mkdirSync(join(home, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(home, ".config", "agent-forge", "claude-token"), "tok-123\n");
  fake = FakeIncus.withRuntime();
  for (const name of [CONTROL, E1, E2]) fake.addInstance("agent-forge", name, { status: "Running" });
  sessions = {};
  setup();
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const k of ["FORGE_HOME", "XDG_DATA_HOME", "FORGE_WORKSPACES", "FORGE_MIRRORS"]) delete process.env[k];
});

const instance = (name: string) => fake.instances.get("agent-forge")!.get(name)!;
const keys = (name: string) => instance(name).config;
const call = (caller: string, req: Record<string, unknown>) => handleMission(d, member(caller), JSON.stringify(req));
const stops = (name: string) => ctx.calls.filter((c) => c[0] === "incus" && c.includes("stop") && c.includes(name)).length;
// E1 tient une mission, lancée par l'hôte avec l'id de sa conversation (null : un outil sans reprise).
const busy = (conversation: string | null = CONVERSATION) => {
  keys(E1)[MISSION_KEY] = JSON.stringify(HELD);
  keys(E1)[SESSIONS_KEY] = JSON.stringify([{ id: conversation, at: "2026-12-14T09:00:00.000Z" }]);
};
const sessionOf = async (name: string) =>
  ((await call(CONTROL, { op: "status" })) as unknown as { executors: { name: string; session: string }[] }).executors.find((e) => e.name === name)!.session;

test("pause never stops a working agent: it waits, then stops it at its idle session, mission and conversation kept", async () => {
  busy();
  sessions[E1] = "working";
  let looks = 0;
  await humanPause(ctx, p, journal, E1, {
    sleep: async () => {
      looks += 1;
      // Pendant l'attente : toujours debout, et son vrai état pour l'orchestrateur.
      assert.equal(stops(E1), 0);
      assert.equal(instance(E1).status, "Running");
      assert.equal(await sessionOf(E1), "working");
      if (looks === 2) sessions[E1] = "idle";
    },
  });
  assert.equal(looks, 2);
  assert.equal(instance(E1).status, "Stopped");
  assert.deepEqual(JSON.parse(keys(E1)[MISSION_KEY]), HELD);
  assert.equal(readPaused(keys(E1)[PAUSED_KEY])?.session, CONVERSATION);
  assert.equal(await sessionOf(E1), "paused");
});

test("a free executor pauses at once; paused, it is never free: status says paused, and an assign is refused", async () => {
  await humanPause(ctx, p, journal, E2, { sleep: async () => assert.fail("a free executor has nothing to wait for") });
  assert.equal(instance(E2).status, "Stopped");
  assert.equal(readPaused(keys(E2)[PAUSED_KEY])?.session, null);
  assert.equal(await sessionOf(E2), "paused");
  const r = await call(CONTROL, { op: "assign", to: E2, mission: {
    ...HELD, instruction: "Fais la sous-tâche", files: { spec: null, answers: null, split: null }, briefs: [] } });
  assert.equal((r as { ok: boolean }).ok, false);
  assert.match((r as { error: string }).error, /is paused/);
  assert.equal(instance(E2).status, "Stopped");
});

test("an executor waiting for its rest is not free either: its mission ends, it gets no other, and it is stopped", async () => {
  busy();
  sessions[E1] = "working";
  await humanPause(ctx, p, journal, E1, {
    sleep: async () => {
      // Le `done` de l'agent : la mission part ; l'orchestrateur ne doit pas lui en donner une autre.
      delete keys(E1)[MISSION_KEY];
      assert.equal(await sessionOf(E1), "paused");
    },
  });
  assert.equal(instance(E1).status, "Stopped");
  assert.equal(readPaused(keys(E1)[PAUSED_KEY])?.session, null);
});

test("a tool whose conversation forge cannot resume is paused only when its mission ends, never at an idle session", async () => {
  busy(null);
  sessions[E1] = "idle";
  let looks = 0;
  await humanPause(ctx, p, journal, E1, {
    sleep: async () => {
      looks += 1;
      assert.equal(stops(E1), 0);
      if (looks === 2) delete keys(E1)[MISSION_KEY];
    },
  });
  assert.equal(looks, 2);
  assert.equal(instance(E1).status, "Stopped");
});

test("a tool without a resumable conversation is at rest once its session is gone: it pauses at once", async () => {
  for (const state of ["exited", "lost", "none"]) {
    busy(null);
    sessions[E1] = state;
    await humanPause(ctx, p, journal, E1, { sleep: async () => assert.fail(`a ${state} session has nothing to wait for`) });
    assert.equal(instance(E1).status, "Stopped");
    assert.equal(readPaused(keys(E1)[PAUSED_KEY])?.session, null);
    await humanResume(ctx, cfg, p, journal, E1);
    assert.equal(instance(E1).status, "Running");
  }
});

test("resume starts the executor and its agent goes on in its own conversation; the marks go", async () => {
  busy();
  instance(E1).status = "Stopped";
  keys(E1)[DRAIN_KEY] = "2026-12-14T10:00:00.000Z";
  keys(E1)[PAUSED_KEY] = JSON.stringify({ at: "2026-12-14T10:01:00.000Z", session: CONVERSATION });
  await humanResume(ctx, cfg, p, journal, E1);
  assert.equal(instance(E1).status, "Running");
  const run = ctx.calls.find((c) => c.includes("hc") && c[c.indexOf("hc") + 1] === "run")!;
  assert.deepEqual(run.slice(run.indexOf("--resume"), run.indexOf("--resume") + 2), ["--resume", CONVERSATION]);
  assert.equal(run.includes("--session-id"), false);
  assert.equal(keys(E1)[PAUSED_KEY], undefined);
  assert.equal(keys(E1)[DRAIN_KEY], undefined);
  assert.deepEqual(JSON.parse(keys(E1)[MISSION_KEY]), HELD);
});

test("resume of a pause still waiting cancels it: nothing was stopped, and the wait ends", async () => {
  busy();
  sessions[E1] = "working";
  await assert.rejects(humanPause(ctx, p, journal, E1, { sleep: () => humanResume(ctx, cfg, p, journal, E1).then(() => {}) }), /was cancelled/);
  assert.equal(stops(E1), 0);
  assert.equal(keys(E1)[DRAIN_KEY], undefined);
  assert.equal(await sessionOf(E1), "working");
});

test("a release of a paused executor clears its mission and the conversation to resume, without touching the stopped container", async () => {
  busy();
  instance(E1).status = "Stopped";
  keys(E1)[PAUSED_KEY] = JSON.stringify({ at: "2026-12-14T10:01:00.000Z", session: CONVERSATION });
  ctx.calls.length = 0;
  assert.deepEqual(await call(CONTROL, { op: "release", to: E1 }), { ok: true });
  assert.equal(keys(E1)[MISSION_KEY], undefined);
  assert.equal(readPaused(keys(E1)[PAUSED_KEY])?.session, null);
  assert.equal(ctx.calls.some((c) => c.includes("exec") && c.includes(E1)), false);
  assert.equal(instance(E1).status, "Stopped");
});

test("a paused conversation id that is not a UUID never becomes an argument of claude", () => {
  assert.equal(readPaused(JSON.stringify({ at: "2026-12-14T10:01:00.000Z", session: "--dangerously-skip-permissions" }))?.session, null);
  assert.equal(readPaused("not json")?.session, null);
});

// T-37, point 1 (règle 3 et 4, le geste qui démarre) : la reprise d'une VM passe par la règle de la mémoire.
// Un VM d'exécuteur de 8 GiB, le contrôle de 2, l'autre exécuteur qui tourne : 18 GiB en place.
const vmCfg = parseConfig("/c.json", {
  limits: { memory: "2GiB" },
  project: { repositories: { web: { repo: "o/web" } }, executors: { kind: "vm", count: 2, memory: "8GiB" }, control: { memory: "2GiB" }, tickets: { base: "~/tickets" } },
});
const GIB = 2 ** 30;
function pausedVm(): void {
  for (const name of [E1, E2]) instance(name).vm = true;
  keys(CONTROL)["limits.memory"] = "2GiB";
  for (const name of [E1, E2]) keys(name)["limits.memory"] = "8GiB";
  busy();
  instance(E1).status = "Stopped";
  keys(E1)[DRAIN_KEY] = "2026-12-14T10:00:00.000Z";
  keys(E1)[PAUSED_KEY] = JSON.stringify({ at: "2026-12-14T10:01:00.000Z", session: CONVERSATION });
}

test("resume of a paused VM does not start it when its place was taken: it stays paused, with the figures", async () => {
  pausedVm();
  await assert.rejects(humanResume(ctx, vmCfg, vmCfg.project!, journal, E1, { hostMemory: 17 * GIB }), /stays paused.*missing/);
  assert.equal(instance(E1).status, "Stopped");
  assert.equal(ctx.calls.some((c) => c[0] === "incus" && c.includes("start")), false);
  assert.notEqual(keys(E1)[PAUSED_KEY], undefined);
  assert.notEqual(keys(E1)[DRAIN_KEY], undefined);
  // La place revenue, la même reprise passe.
  await humanResume(ctx, vmCfg, vmCfg.project!, journal, E1, { hostMemory: 64 * GIB, vmStartMs: 1 });
  assert.equal(instance(E1).status, "Running");
  assert.equal(keys(E1)[PAUSED_KEY], undefined);
});

// T-30.1 : le propriétaire de la pause, la relance d'un preview mort, la session morte, ce qui se voit (règle 3).
const PREVIEW = { by: "preview", pid: 4242 } as const;
const GONE = () => false;
const ALIVE = (o: { pid: number }) => o.pid === PREVIEW.pid;

test("a pause carries its owner and its date: the human by default, a preview by its pid", async () => {
  await humanPause(ctx, p, journal, E2, { sleep: async () => assert.fail("free") });
  assert.equal(readPaused(keys(E2)[PAUSED_KEY])?.by, "human");
  await humanResume(ctx, cfg, p, journal, E2);
  await humanPause(ctx, p, journal, E2, { by: PREVIEW, sleep: async () => assert.fail("free") });
  assert.deepEqual(readPaused(keys(E2)[PAUSED_KEY]) && { by: readPaused(keys(E2)[PAUSED_KEY])!.by, pid: (readPaused(keys(E2)[PAUSED_KEY]) as { pid?: number }).pid }, { by: "preview", pid: 4242 });
  assert.notEqual(Date.parse(readPaused(keys(E2)[PAUSED_KEY])!.at), 0);
  // Une marque sans propriétaire lisible est celle de l'humain, jamais relancée seule.
  assert.equal(readPaused(JSON.stringify({ at: "2026-12-14T10:01:00.000Z", session: null, by: "preview:abc" }))?.by, "human");
  assert.equal(readDrain("2026-12-14T10:00:00.000Z")?.by, "human");
});

test("the host resumes the executor a dead preview left paused, mission and conversation kept", async () => {
  busy();
  sessions[E1] = "working";
  await humanPause(ctx, p, journal, E1, { by: PREVIEW, sleep: async () => { sessions[E1] = "idle"; } });
  assert.equal(instance(E1).status, "Stopped");
  // Le preview est encore là : rien ne bouge.
  assert.deepEqual(await resumeOrphanedPauses(ctx, cfg, journal, { previewAlive: ALIVE }), []);
  assert.equal(instance(E1).status, "Stopped");
  // Le preview est mort (tué, hôte redémarré) : l'hôte relance, sur sa conversation.
  assert.deepEqual(await resumeOrphanedPauses(ctx, cfg, journal, { previewAlive: GONE }), [E1]);
  assert.equal(instance(E1).status, "Running");
  assert.equal(keys(E1)[PAUSED_KEY], undefined);
  assert.equal(keys(E1)[DRAIN_KEY], undefined);
  assert.deepEqual(JSON.parse(keys(E1)[MISSION_KEY]), HELD);
  const run = ctx.calls.find((c) => c.includes("hc") && c[c.indexOf("hc") + 1] === "run")!;
  assert.equal(run[run.indexOf("--resume") + 1], CONVERSATION);
  assert.ok(journal.entries().some((e) => e.op === "resume" && e.to === E1 && e.caller === "host"));
});

// Raison 3 : après un redémarrage de l'hôte, le pid du preview peut être pris par un autre processus ; son identité de
// démarrage diffère, le preview est mort, et la pause se lève au tour suivant.
test("a pid reused after a host reboot is not the preview: the pause is lifted at the next turn", async () => {
  busy();
  sessions[E1] = "idle";
  const owner = { ...PREVIEW, identity: "11111111-1111-1111-1111-111111111111 500" };
  await humanPause(ctx, p, journal, E1, { by: owner, sleep: async () => assert.fail("idle") });
  assert.match(keys(E1)[PAUSED_KEY]!, /preview:\d+@11111111-1111-1111-1111-111111111111\/500/);
  // Le même preview, la même identité : rien ne bouge.
  assert.deepEqual(await resumeOrphanedPauses(ctx, cfg, journal, { lockHolder: () => ({ pid: owner.pid, identity: owner.identity }) }), []);
  assert.equal(instance(E1).status, "Stopped");
  // Le pid vit, mais c'est un autre démarrage de l'hôte : relancé.
  const reused = { pid: owner.pid, identity: "22222222-2222-2222-2222-222222222222 90" };
  assert.deepEqual(await resumeOrphanedPauses(ctx, cfg, journal, { lockHolder: () => reused }), [E1]);
  assert.equal(instance(E1).status, "Running");
});

test("a dead preview that only asked for the pause is cancelled: the executor was never stopped", async () => {
  busy();
  instance(E1).status = "Running";
  keys(E1)[DRAIN_KEY] = JSON.stringify({ at: "2026-12-14T10:00:00.000Z", by: "preview:4242" });
  assert.deepEqual(await resumeOrphanedPauses(ctx, cfg, journal, { previewAlive: GONE }), [E1]);
  assert.equal(keys(E1)[DRAIN_KEY], undefined);
  assert.equal(stops(E1), 0);
});

test("a pause of the human stays, whatever the previews: nothing resumes it alone", async () => {
  busy();
  sessions[E1] = "idle";
  await humanPause(ctx, p, journal, E1, { sleep: async () => assert.fail("idle") });
  assert.deepEqual(await resumeOrphanedPauses(ctx, cfg, journal, { previewAlive: GONE }), []);
  assert.equal(instance(E1).status, "Stopped");
  assert.notEqual(keys(E1)[PAUSED_KEY], undefined);
});

test("an executor whose session is gone is at rest: it pauses at once, and resumes as a lost session", async () => {
  for (const state of ["exited", "lost", "none"]) {
    busy();
    sessions[E1] = state;
    await humanPause(ctx, p, journal, E1, { sleep: async () => assert.fail(`a ${state} session has nothing to wait for`) });
    assert.equal(instance(E1).status, "Stopped");
    // Rien à reprendre dans la conversation : l'orchestrateur relancera la mission.
    assert.equal(readPaused(keys(E1)[PAUSED_KEY])?.session, null);
    ctx.calls.length = 0;
    await humanResume(ctx, cfg, p, journal, E1);
    assert.equal(ctx.calls.some((c) => c.includes("hc") && c[c.indexOf("hc") + 1] === "run"), false);
    assert.equal(instance(E1).status, "Running");
    assert.deepEqual(JSON.parse(keys(E1)[MISSION_KEY]), HELD);
  }
});

test("a release keeps the owner of the pause", async () => {
  busy();
  instance(E1).status = "Stopped";
  keys(E1)[PAUSED_KEY] = JSON.stringify({ at: "2026-12-14T10:01:00.000Z", session: CONVERSATION, by: "preview:4242" });
  await call(CONTROL, { op: "release", to: E1 });
  const after = readPaused(keys(E1)[PAUSED_KEY])!;
  assert.equal(after.by, "preview");
  assert.equal(after.session, null);
});

test("a pause is seen: who, since when, and the ticket whose mission waits behind it", async () => {
  busy();
  instance(E1).status = "Stopped";
  keys(E1)[PAUSED_KEY] = JSON.stringify({ at: "2026-12-14T10:01:00.000Z", session: CONVERSATION, by: "human" });
  keys(E2)[DRAIN_KEY] = JSON.stringify({ at: "2026-12-14T10:02:00.000Z", by: "preview:4242" });
  assert.deepEqual(pauseOf(keys(E1)), { state: "paused", by: "human", since: "2026-12-14T10:01:00.000Z" });
  assert.deepEqual(pauseOf(keys(E2)), { state: "pausing", by: "preview", since: "2026-12-14T10:02:00.000Z" });
  assert.equal(pauseOf({}), null);
  const members = [
    { name: E1, kind: "executor", present: true, mission: HELD, session: "paused", pause: pauseOf(keys(E1))! },
    { name: E2, kind: "executor", present: true, mission: null, session: "paused", pause: pauseOf(keys(E2))! },
  ] as Parameters<typeof pauseLines>[0];
  // Seule une mission tenue attend derrière la pause : l'exécuteur libre n'arrête aucun ticket.
  assert.deepEqual([...pauseLines(members)], [["T-1", [{ executor: E1, subtask: "T-1.1", by: "human", since: "2026-12-14T10:01:00.000Z" }]]]);
});

test("the regular tick of the service resumes what a dead preview left paused, and leaves the human's", async () => {
  busy();
  instance(E1).status = "Stopped";
  keys(E1)[PAUSED_KEY] = JSON.stringify({ at: "2026-12-14T10:01:00.000Z", session: CONVERSATION, by: "preview:4242" });
  instance(E2).status = "Stopped";
  keys(E2)[PAUSED_KEY] = JSON.stringify({ at: "2026-12-14T10:01:00.000Z", session: null, by: "human" });
  await retryWaitingExecutors({ ctx, cfg, journal, previewAlive: GONE });
  assert.equal(instance(E1).status, "Running");
  assert.equal(keys(E1)[PAUSED_KEY], undefined);
  assert.equal(instance(E2).status, "Stopped");
});

test("a pause the human asked for keeps its owner when a preview looks at the executor", async () => {
  busy();
  sessions[E1] = "idle";
  keys(E1)[DRAIN_KEY] = "2026-12-14T10:00:00.000Z";
  await humanPause(ctx, p, journal, E1, { by: PREVIEW, sleep: async () => assert.fail("idle") });
  assert.equal(readPaused(keys(E1)[PAUSED_KEY])?.by, "human");
});

test("a second pause looking at an executor already paused rewrites nothing: the mark and its date stay", async () => {
  busy();
  sessions[E1] = "exited";
  instance(E1).status = "Stopped";
  keys(E1)[DRAIN_KEY] = "2026-12-14T09:59:00.000Z";
  const first = JSON.stringify({ at: "2026-12-14T09:00:00.000Z", session: null, by: "human" });
  keys(E1)[PAUSED_KEY] = first;
  const again = await lookAndPause(ctx, E1, { by: "preview", pid: 4242 }, {});
  assert.equal(again.paused, true);
  assert.equal(keys(E1)[PAUSED_KEY], first);
});

test("the ticket list reads pauses from the host marks: an executor whose session never answers delays nothing", async () => {
  busy();
  instance(E1).status = "Stopped";
  keys(E1)[PAUSED_KEY] = JSON.stringify({ at: "2026-12-14T10:01:00.000Z", session: CONVERSATION, by: "human" });
  const inner = ctx.exec;
  // Toute entrée dans une instance se bloque : la lecture des marques ne doit en faire aucune.
  ctx.exec = (argv, opts) => argv[0] === "incus" && argv.includes("exec") ? new Promise(() => {}) : inner(argv, opts);
  const r = await Promise.race([
    memberStatuses(ctx, p, null, undefined, { marks: true }),
    new Promise<"late">((ok) => setTimeout(() => ok("late"), 2000)),
  ]);
  assert.notEqual(r, "late");
  const { members } = r as Awaited<ReturnType<typeof memberStatuses>>;
  assert.deepEqual([...pauseLines(members)], [["T-1", [{ executor: E1, subtask: "T-1.1", by: "human", since: "2026-12-14T10:01:00.000Z" }]]]);
  assert.equal(members.find((m) => m.name === E2)!.session, "unknown");
});

// T-30.2 : la reprise atomique, la pause défaite, le journal, rien ne démarre un exécuteur en pause (règle 3).
// Fait échouer la commande incus dont l'argv contient tous ces mots (une seule fois si `once`).
function failing(words: string[], once = false): { off: () => void } {
  const inner = ctx.exec;
  let armed = true;
  ctx.exec = async (argv, opts) => {
    if (armed && words.every((w) => argv.some((a) => a.startsWith(w)))) {
      if (once) armed = false;
      return { code: 1, stdout: "", stderr: "Error: boom\n" };
    }
    return inner(argv, opts);
  };
  return { off: () => { armed = false; } };
}
const hcRuns = () => ctx.calls.filter((c) => c.includes("hc") && c[c.indexOf("hc") + 1] === "run").length;
const pausedE1 = () => {
  busy();
  instance(E1).status = "Stopped";
  keys(E1)[DRAIN_KEY] = "2026-12-14T10:00:00.000Z";
  keys(E1)[PAUSED_KEY] = JSON.stringify({ at: "2026-12-14T10:01:00.000Z", session: CONVERSATION, by: "human" });
};

test("a resume whose mark removal fails leaves the executor stopped and marked, without starting its agent; the next resume passes", async () => {
  pausedE1();
  const f = failing(["config", "unset", E1, PAUSED_KEY]);
  await assert.rejects(humanResume(ctx, cfg, p, journal, E1), /was not resumed.*forge team resume/);
  assert.equal(instance(E1).status, "Stopped");
  assert.notEqual(keys(E1)[PAUSED_KEY], undefined);
  assert.equal(hcRuns(), 0);
  f.off();
  await humanResume(ctx, cfg, p, journal, E1);
  assert.equal(instance(E1).status, "Running");
  assert.equal(keys(E1)[PAUSED_KEY], undefined);
  assert.equal(hcRuns(), 1);
});

test("an agent that does not start after the marks went leaves the executor free, with its mission, for the orchestrator", async () => {
  pausedE1();
  const f = failing(["hc"]);
  const said = await humanResume(ctx, cfg, p, journal, E1);
  f.off();
  assert.match(said, /did not start/);
  assert.equal(keys(E1)[PAUSED_KEY], undefined);
  assert.equal(keys(E1)[DRAIN_KEY], undefined);
  assert.deepEqual(JSON.parse(keys(E1)[MISSION_KEY]), HELD);
});

test("a pause that fails after the stop is undone: the executor runs again, unmarked, and the journal says why", async () => {
  busy();
  sessions[E1] = "idle";
  failing(["config", "set", E1, PAUSED_KEY]);
  await assert.rejects(humanPause(ctx, p, journal, E1, { sleep: async () => undefined }), /could not be recorded.*started again/);
  assert.equal(instance(E1).status, "Running");
  assert.equal(keys(E1)[DRAIN_KEY], undefined);
  assert.equal(keys(E1)[PAUSED_KEY], undefined);
  const last = journal.entries().filter((e) => e.op === "pause").at(-1)!;
  assert.equal(last.outcome, "refused");
});

test("a pause that fails and cannot restart the executor leaves it stopped and marked; resume starts it", async () => {
  busy();
  sessions[E1] = "idle";
  failing(["config", "set", E1, PAUSED_KEY]);
  failing(["start", E1]);
  await assert.rejects(humanPause(ctx, p, journal, E1, { sleep: async () => undefined }), /stopped and marked: forge team resume/);
  assert.equal(instance(E1).status, "Stopped");
  assert.equal(keys(E1)[PAUSED_KEY], undefined);
  assert.notEqual(keys(E1)[DRAIN_KEY], undefined);
});

test("every gesture leaves a line, and who: requested, paused, cut, resumed", async () => {
  busy();
  sessions[E1] = "working";
  let stop = () => {};
  await assert.rejects(humanPause(ctx, p, journal, E1, {
    by: PREVIEW, onSignal: (f) => { stop = f; return () => undefined; }, sleep: async () => stop(),
  }), /stopped waiting/);
  // Coupée : la marque reste, et la ligne le dit.
  assert.notEqual(keys(E1)[DRAIN_KEY], undefined);
  assert.equal(instance(E1).status, "Running");
  let lines = journal.entries().filter((e) => e.op === "pause" && e.to === E1);
  assert.equal(lines.length, 2);
  assert.equal(lines[0]!.outcome, "ok");
  assert.match(lines[0]!.text!, /preview:4242/);
  assert.equal(lines[1]!.outcome, "refused");
  // L'annulation par la reprise, puis une pause faite et sa reprise.
  await humanResume(ctx, cfg, p, journal, E1, { by: PREVIEW });
  sessions[E1] = "idle";
  await humanPause(ctx, p, journal, E1, { sleep: async () => undefined });
  await humanResume(ctx, cfg, p, journal, E1);
  lines = journal.entries().filter((e) => e.to === E1 && (e.op === "pause" || e.op === "resume"));
  assert.deepEqual(lines.map((e) => `${e.op}:${e.outcome}:${e.caller}`), [
    "pause:ok:host", "pause:refused:host", "resume:ok:host", "pause:ok:human", "pause:ok:human", "resume:ok:human",
  ]);
});

test("reading an executor's clone branch never starts a paused executor", async () => {
  pausedE1();
  await assert.rejects(inspectBranch(ctx, p, E1, "web", "agent/T-1.1"), /is paused/);
  assert.equal(instance(E1).status, "Stopped");
  assert.equal(ctx.calls.some((c) => c[0] === "incus" && c.includes("start")), false);
});

test("a container converge never starts a paused executor", async () => {
  pausedE1();
  await convergeExecutor(ctx, cfg, member(E1));
  assert.equal(instance(E1).status, "Stopped");
  assert.equal(ctx.calls.some((c) => c[0] === "incus" && c.includes("start")), false);
});

test("a preview's pause that lasts too long is a problem naming the mission that waits; it is never lifted", () => {
  const since = "2026-12-14T10:00:00.000Z";
  const row = (by: "human" | "preview", at: string) => ({
    name: E1, kind: "executor", present: true, mission: HELD, session: "paused", pause: { state: "paused", by, since: at },
  }) as unknown as Parameters<typeof pauseProblems>[0][number];
  const soon = new Date("2026-12-14T11:00:00Z");
  const late = new Date("2026-12-14T13:00:00Z");
  assert.deepEqual(pauseProblems([row("preview", since)], soon), []);
  assert.deepEqual(pauseProblems([row("human", since)], late), []);
  const [line] = pauseProblems([row("preview", since)], late);
  assert.match(line!, /T-1\.1/);

});

test("a human pause asked while the executor waits for a preview's pause stays after the preview ends", async () => {
  busy();
  sessions[E1] = "working";
  keys(E1)[DRAIN_KEY] = JSON.stringify({ at: "2026-12-14T10:00:00.000Z", by: `preview:${PREVIEW.by === "preview" ? PREVIEW.pid : 0}` });
  await humanPause(ctx, p, journal, E1, { sleep: async () => { sessions[E1] = "idle"; } });
  assert.equal(readPaused(keys(E1)[PAUSED_KEY])?.by, "human");
  assert.ok(journal.entries().some((e) => e.op === "pause" && e.caller === "human" && /taken over/.test(e.text ?? "")));
  // La fin du preview ne la lève pas.
  await humanResume(ctx, cfg, p, journal, E1, { by: PREVIEW });
  assert.equal(instance(E1).status, "Stopped");
  assert.notEqual(keys(E1)[PAUSED_KEY], undefined);
});

test("a human pause on an executor a preview already paused becomes the human's", async () => {
  busy();
  keys(E1)[PAUSED_KEY] = JSON.stringify({ at: "2026-12-14T10:01:00.000Z", session: CONVERSATION, by: `preview:${PREVIEW.by === "preview" ? PREVIEW.pid : 0}` });
  instance(E1).status = "Stopped";
  await humanPause(ctx, p, journal, E1);
  assert.equal(readPaused(keys(E1)[PAUSED_KEY])?.by, "human");
  assert.deepEqual(await resumeOrphanedPauses(ctx, cfg, journal, { previewAlive: GONE }), []);
});

test("a pause mark that waits for long is a problem, with its age; a recent one is not", () => {
  const row = (state: "pausing" | "paused") => ({
    name: E1, kind: "executor", present: true, mission: HELD, session: "working", pause: { state, by: "human", since: "2026-12-14T10:00:00.000Z" },
  }) as unknown as Parameters<typeof pauseProblems>[0][number];
  assert.deepEqual(pauseProblems([row("pausing")], new Date("2026-12-14T10:30:00Z")), []);
  const [line] = pauseProblems([row("pausing")], new Date("2026-12-14T13:00:00Z"));
  assert.match(line!, /3 h.*T-1\.1/);
  assert.deepEqual(pauseProblems([row("paused")], new Date("2026-12-14T13:00:00Z")), []);
});

// T-30.7 : la revue de T-30.2.
test("a VM whose pause cannot be recorded is not started again when its place was taken: stopped and marked", async () => {
  pausedVm();
  delete keys(E1)[PAUSED_KEY];
  instance(E1).status = "Running";
  sessions[E1] = "idle";
  failing(["config", "set", E1, PAUSED_KEY]);
  await assert.rejects(
    humanPause(ctx, vmCfg.project!, journal, E1, { cfg: vmCfg, hostMemory: 17 * GIB, sleep: async () => undefined }),
    /could not be recorded.*stopped and marked/);
  assert.equal(instance(E1).status, "Stopped");
  assert.equal(ctx.calls.some((c) => c[0] === "incus" && c.includes("start")), false);
  assert.notEqual(keys(E1)[DRAIN_KEY], undefined);
});

test("a VM whose pause cannot be recorded is started again when its place is there", async () => {
  pausedVm();
  delete keys(E1)[PAUSED_KEY];
  instance(E1).status = "Running";
  sessions[E1] = "idle";
  failing(["config", "set", E1, PAUSED_KEY]);
  await assert.rejects(
    humanPause(ctx, vmCfg.project!, journal, E1, { cfg: vmCfg, hostMemory: 64 * GIB, sleep: async () => undefined }),
    /could not be recorded.*started again/);
  assert.equal(instance(E1).status, "Running");
});

test("a journal that cannot be written does not fail a resume done by the host", async () => {
  busy();
  sessions[E1] = "idle";
  await humanPause(ctx, p, journal, E1, { by: PREVIEW, sleep: async () => undefined });
  const broken = { append: () => { throw new Error("disk full"); } } as unknown as Journal;
  assert.deepEqual(await resumeOrphanedPauses(ctx, cfg, broken, { previewAlive: GONE }), [E1]);
  assert.equal(instance(E1).status, "Running");
});

test("a VM converge never starts a paused VM: the pause is read under the lock, before the start", async () => {
  pausedVm();
  await convergeExecutor(ctx, vmCfg, projectMembers(vmCfg.project!).find((m) => m.name === E1)!);
  assert.equal(instance(E1).status, "Stopped");
  assert.equal(ctx.calls.some((c) => c[0] === "incus" && c.includes("start")), false);
});

test("a converge holds the missions lock for the start only: a VM whose agent never answers does not freeze the team", async () => {
  for (const name of [E1, E2]) instance(name).vm = true;
  instance(E1).status = "Stopped";
  const inner = ctx.exec;
  let heldAtStart: boolean | null = null;
  let heldAtAgentWait: boolean | null = null;
  let otherTookIt = false;
  ctx.exec = async (argv, opts) => {
    if (argv[0] === "incus" && argv.includes("start") && argv.includes(E1)) heldAtStart = existsSync(missionLockPath());
    if (argv[0] === "incus" && argv.includes("exec") && argv.includes(E1) && argv.at(-1) === "true" && heldAtAgentWait === null) {
      heldAtAgentWait = existsSync(missionLockPath());
      // Un autre exécuteur change de mission (assign, release) pendant que l'agent n'arrive pas.
      await withMissionLock(async () => { otherTookIt = true; }, { target: E2, waitMs: 0 });
      return { code: 1, stdout: "", stderr: "agent not running" };
    }
    return inner(argv, opts);
  };
  const run = convergeExecutor(ctx, vmCfg, projectMembers(vmCfg.project!).find((m) => m.name === E1)!).catch(() => undefined);
  await Promise.race([run, new Promise((r) => setTimeout(r, 1500))]);
  assert.equal(heldAtStart, true);
  assert.equal(heldAtAgentWait, false);
  assert.equal(otherTookIt, true);
});

test("a second wait that finds the executor already paused writes no second paused line", async () => {
  busy();
  sessions[E1] = "working";
  await humanPause(ctx, p, journal, E1, {
    sleep: async () => {
      // Un autre attendant met l'exécuteur en pause pendant cette attente.
      instance(E1).status = "Stopped";
      keys(E1)[PAUSED_KEY] = JSON.stringify({ at: "2026-12-14T10:00:00.000Z", session: CONVERSATION, by: "human" });
    },
  });
  assert.equal(journal.entries().filter((e) => e.op === "pause" && /^paused:/.test(e.text ?? "")).length, 0);
});

test("a human takeover of a preview's wait mark is undone when the pause then fails", async () => {
  busy();
  sessions[E1] = "idle";
  keys(E1)[DRAIN_KEY] = JSON.stringify({ at: "2026-12-14T10:00:00.000Z", by: "preview:4242" });
  failing(["config", "set", E1, PAUSED_KEY]);
  await assert.rejects(humanPause(ctx, p, journal, E1, { sleep: async () => undefined }), /could not be recorded/);
  assert.equal(instance(E1).status, "Running");
  assert.equal(keys(E1)[DRAIN_KEY], undefined);
  assert.equal(keys(E1)[PAUSED_KEY], undefined);
});

test("converge treats a marked executor like provision does: only a stopped one is paused, a running one with a done pause is told", () => {
  const paused = { [PAUSED_KEY]: JSON.stringify({ at: "2026-12-14T10:00:00.000Z", session: null, by: "human" }) };
  assert.equal(convergeStance(paused, "Stopped"), "paused");
  assert.equal(convergeStance({ [DRAIN_KEY]: "2026-12-14T10:00:00.000Z" }, "Stopped"), "paused");
  assert.equal(convergeStance(paused, "Running"), "inconsistent");
  assert.equal(convergeStance({ [DRAIN_KEY]: "2026-12-14T10:00:00.000Z" }, "Running"), "free");
  assert.equal(convergeStance({}, "Running"), "free");
});
