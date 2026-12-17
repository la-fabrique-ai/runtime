// Le démarrage de l'hôte et l'état en dépassement lus d'Incus (T-18.2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { memoryProblems, startAfterBoot } from "../src/services/project/memory-state.ts";
import { startMissionVms } from "../src/container-api/restarts.ts";

const GIB = 2 ** 30;
const cfg = parseConfig("/c.json", {
  limits: { memory: "2GiB" },
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 3, memory: "8GiB" }, control: { memory: "2GiB" } },
});

function host(states: Record<string, { status: "Running" | "Stopped"; mission?: boolean; container?: boolean; manual?: boolean; paused?: boolean; marked?: boolean }>): FakeIncus {
  const fake = FakeIncus.withRuntime();
  fake.addProfile("agent-forge", "agent-forge");
  fake.addInstance("agent-forge", "agent-control", { status: "Running", config: { "limits.memory": "2GiB" } });
  for (const [name, s] of Object.entries(states)) {
    fake.addInstance("agent-forge", name, { status: s.status, vm: s.container !== true, config: { "limits.memory": "8GiB", ...(s.status === "Stopped" ? { "volatile.last_state.power": s.manual ? "STOPPED" : "RUNNING" } : {}), ...(s.mission ? { "user.forge.mission": "{}" } : {}), ...(s.marked ? { "user.forge.memory-stopped": "2026-01-01T00:00:00Z" } : {}), ...(s.paused ? { "user.forge.drain": "2026-01-01T00:00:00Z" } : {}) } });
  }
  return fake;
}
const started = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" ")).filter((c) => / start /.test(c));

// Règle 3 + 4 : 32 GiB, 2 de réserve (0 ici : l'hôte de test n'en a pas) ; contrôle 2 + deux de 8 tiennent, pas trois.
test("after the host's start the stopped executors restart one by one while the sum fits, the mission holder first, never the control", async () => {
  const fake = host({ "agent-executor-1": { status: "Stopped" }, "agent-executor-2": { status: "Stopped" }, "agent-executor-3": { status: "Stopped", mission: true } });
  const ctx = fakeContext({ incus: fake });
  await startAfterBoot(ctx, cfg, { uptimeS: 60, ramBytes: 20 * GIB });
  // 20 GiB: control 2 + 8 + 8 = 18; the third (8) would make 26.
  assert.deepEqual(started(ctx).map((c) => /agent-executor-\d/.exec(c)![0]), ["agent-executor-3", "agent-executor-1"]);
  assert.ok(ctx.err_lines.join("\n").includes("agent-executor-2"), ctx.err_lines.join("\n"));
  assert.equal(fake.instances.get("agent-forge")!.get("agent-executor-2")!.status, "Stopped");
  assert.equal(fake.instances.get("agent-forge")!.get("agent-control")!.status, "Running");
});

// Règle 3 (T-37, point 3) : une pause marquée reste arrêtée au démarrage de l'hôte, même si Incus note RUNNING et que la place y est.
test("after the host's start an executor marked paused stays stopped, whatever Incus noted and the room", async () => {
  const ctx = fakeContext({ incus: host({ "agent-executor-1": { status: "Stopped", paused: true }, "agent-executor-2": { status: "Stopped" } }) });
  await startAfterBoot(ctx, cfg, { uptimeS: 60, ramBytes: 64 * GIB });
  assert.deepEqual(started(ctx).map((c) => /agent-executor-\d/.exec(c)![0]), ["agent-executor-2"]);
  assert.deepEqual(ctx.err_lines, []);
});

// Règle 3 (machine à états) : ne repart que ce qui tournait avant l'arrêt de l'hôte, même dans la fenêtre.
test("after the host's start an executor the human stopped by hand stays stopped", async () => {
  const ctx = fakeContext({ incus: host({ "agent-executor-1": { status: "Stopped", manual: true }, "agent-executor-2": { status: "Stopped" } }) });
  await startAfterBoot(ctx, cfg, { uptimeS: 60, ramBytes: 64 * GIB });
  assert.deepEqual(started(ctx).map((c) => /agent-executor-\d/.exec(c)![0]), ["agent-executor-2"]);
});

// Règle 3 (la revue de l'humain) : un container repart avec Incus, et le service n'y touche pas.
test("after the host's start a stopped container executor is left to Incus, whatever the sum", async () => {
  const ctx = fakeContext({ incus: host({ "agent-executor-1": { status: "Stopped", container: true } }) });
  await startAfterBoot(ctx, cfg, { uptimeS: 60, ramBytes: 4 * GIB });
  assert.deepEqual(started(ctx), []);
  assert.deepEqual(ctx.err_lines, []);
});

// Un service relancé bien après le démarrage ne rallume pas ce que l'humain a arrêté.
test("a service started long after the host's start restarts nothing", async () => {
  const ctx = fakeContext({ incus: host({ "agent-executor-1": { status: "Stopped" } }) });
  await startAfterBoot(ctx, cfg, { uptimeS: 3600, ramBytes: 64 * GIB });
  assert.deepEqual(started(ctx), []);
});

// Règle 7 : le problème lit l'état en place, pas le voulu.
test("an overbooked state is a problem with figures; one that fits is none", async () => {
  const over = fakeContext({ incus: host({ "agent-executor-1": { status: "Running" }, "agent-executor-2": { status: "Running" } }) });
  const [line] = await memoryProblems(over, cfg, 16 * GIB);
  assert.ok(line !== undefined);
  const fits = fakeContext({ incus: host({ "agent-executor-1": { status: "Stopped" } }) });
  assert.deepEqual(await memoryProblems(fits, cfg, 20 * GIB), []);
  // A host of containers only never shows it; a VM beside them does.
  const containers = host({ "agent-executor-1": { status: "Running", container: true }, "agent-executor-2": { status: "Running", container: true } });
  assert.deepEqual(await memoryProblems(fakeContext({ incus: containers }), cfg, 16 * GIB), []);
  containers.addInstance("agent-forge", "agent-executor-3", { status: "Running", vm: true, config: { "limits.memory": "8GiB" } });
  assert.equal((await memoryProblems(fakeContext({ incus: containers }), cfg, 16 * GIB)).length, 1);
});

// Règle 2 (un contrat entre deux côtés) : le verbe que forge project lit avant d'écrire.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { cmdTeam } from "../src/commands/team/index.ts";
import { home, useHome } from "../../tests/lib/control-fixture.ts";

useHome();

test("forge team project-waits answers one line, refuses what is not a project, and writes nothing", async () => {
  const path = join(home, "agent-forge", "config.json");
  const text = JSON.stringify({ limits: { memory: "1GiB" }, project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 } } });
  writeFileSync(path, text);
  const fake = host({ "agent-executor-1": { status: "Running" } });
  const ctx = fakeContext({ incus: fake });
  assert.equal(await cmdTeam(ctx, ["project-waits"], { stdin: async () => JSON.stringify({ executors: { count: 2, memory: "1GiB" }, control: { memory: "1GiB" } }) }), 0);
  const line = JSON.parse(ctx.out_lines.at(-1)!) as { version: number; waits: unknown };
  assert.equal(line.version, 1);
  assert.ok(Array.isArray(line.waits));
  for (const bad of ["not json", JSON.stringify({ control: {} })]) {
    await assert.rejects(() => cmdTeam(fakeContext({ incus: fake }), ["project-waits"], { stdin: async () => bad }), /project-waits/);
  }
  assert.equal((await import("node:fs")).readFileSync(path, "utf8"), text);
});

// Règle 6 : l'hôte du 17 décembre 2026. Le proxy n'a sa limite (512 MiB) que dans son profil ; lue de la seule
// config locale, elle devenait celle du profil de l'hôte (75 % de 30,8 GiB = 23,1) : 26,0 + 23,1 = 49,1 au lieu de 26,5.
test("the proxy's limit comes from its profile: 26.5 GiB of limits on 30.8 GiB is no overbooking", async () => {
  const real = parseConfig("/c.json", {
    limits: { memory: "75%" },
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 3, memory: "8GiB" }, control: { memory: "2GiB" } },
  });
  const fake = host({ "agent-executor-1": { status: "Running" }, "agent-executor-2": { status: "Running" }, "agent-executor-3": { status: "Running" } });
  fake.addProfile("agent-forge", "forge-proxy", { config: { "limits.memory": "512MiB" } });
  fake.addInstance("agent-forge", "forge-proxy", { status: "Running", profiles: ["forge-proxy"], config: {} });
  const ram = Math.round(30.8 * GIB);
  assert.deepEqual(await memoryProblems(fakeContext({ incus: fake }), real, ram), []);
  // A real overrun is still said, with what the total is made of (the proxy at 0.5, not 23.1).
  const [line] = await memoryProblems(fakeContext({ incus: fake }), real, 20 * GIB);
  assert.ok(line.includes("add up to 26.5 GiB") && line.includes("forge-proxy 0.5 GiB"), line);
});

// T-37, point 4 (règle 3 et 4) : une VM avec mission arrêtée faute de place se voit, et l'hôte la démarre seul
// dès que la place revient, avant une création ; une VM en pause n'est ni vue ni démarrée.
test("a stopped VM holding a mission that does not fit is a problem, and the host starts it once it fits; a paused one is neither", async () => {
  const fake = host({ "agent-executor-1": { status: "Running" }, "agent-executor-2": { status: "Stopped", mission: true, marked: true }, "agent-executor-3": { status: "Stopped", mission: true, paused: true } });
  const ctx = fakeContext({ incus: fake });
  // 16 GiB: control 2 + 8 running; the 8 of the stopped holder would pass.
  const problems = await memoryProblems(ctx, cfg, 16 * GIB);
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.ok(problems[0].includes("agent-executor-2") && !problems[0].includes("agent-executor-3"), problems[0]);
  await startMissionVms({ ctx, cfg, hostMemory: 16 * GIB, vmStartMs: 1 });
  assert.deepEqual(started(ctx), []);
  assert.equal(fake.instances.get("agent-forge")!.get("agent-executor-2")!.status, "Stopped");
  // La place revient : plus de problème, et le minuteur démarre le porteur de mission, jamais la pause.
  assert.deepEqual(await memoryProblems(ctx, cfg, 64 * GIB), []);
  await startMissionVms({ ctx, cfg, hostMemory: 64 * GIB, vmStartMs: 1 });
  assert.deepEqual(started(ctx).map((c) => /agent-executor-\d/.exec(c)![0]), ["agent-executor-2"]);
  assert.equal(fake.instances.get("agent-forge")!.get("agent-executor-3")!.status, "Stopped");
});

const cfgOf = (fake: FakeIncus, name: string) => fake.instances.get("agent-forge")!.get(name)!.config;

// T-37.3 (règle 3) : la règle qui laisse arrêtée une VM avec mission la marque (une clé de config, donc la marque
// survit à un redémarrage de l'hôte) ; seule la marquée est réessayée ; la marque part au démarrage.
test("a mission VM the memory rule leaves stopped is marked, restarted once it fits, and loses the mark; the mark outlives the service", async () => {
  const fake = host({ "agent-executor-1": { status: "Running" }, "agent-executor-2": { status: "Stopped", mission: true } });
  await startAfterBoot(fakeContext({ incus: fake }), cfg, { uptimeS: 60, ramBytes: 16 * GIB });
  assert.ok(cfgOf(fake, "agent-executor-2")["user.forge.memory-stopped"] !== undefined);
  // A new service (the host restarted): only the config is left, and it is enough.
  const ctx = fakeContext({ incus: fake });
  await startMissionVms({ ctx, cfg, hostMemory: 64 * GIB, vmStartMs: 1 });
  assert.deepEqual(started(ctx).map((c) => /agent-executor-\d/.exec(c)![0]), ["agent-executor-2"]);
  assert.equal(cfgOf(fake, "agent-executor-2")["user.forge.memory-stopped"], undefined);
});

test("a mission VM the human stopped by hand is never restarted by the host, and shows as a problem", async () => {
  const fake = host({ "agent-executor-1": { status: "Stopped", mission: true, manual: true } });
  const ctx = fakeContext({ incus: fake });
  await startMissionVms({ ctx, cfg, hostMemory: 64 * GIB, vmStartMs: 1 });
  assert.deepEqual(started(ctx), []);
  assert.equal(fake.instances.get("agent-forge")!.get("agent-executor-1")!.status, "Stopped");
  const problems = await memoryProblems(ctx, cfg, 64 * GIB);
  assert.equal(problems.length, 1);
  assert.ok(problems[0].includes("agent-executor-1"), problems[0]);
});

// T-37.4 (revue de sécurité) : une marque restée sur une VM stoppée dont la mission est libérée est retirée, la VM n'est pas démarrée.
test("the memory-stopped mark of a released stopped VM is cleared without starting it", async () => {
  const fake = host({ "agent-executor-1": { status: "Stopped", marked: true } });
  const ctx = fakeContext({ incus: fake });
  await startMissionVms({ ctx, cfg, hostMemory: 64 * GIB, vmStartMs: 1 });
  assert.deepEqual(started(ctx), []);
  assert.equal(cfgOf(fake, "agent-executor-1")["user.forge.memory-stopped"], undefined);
});
