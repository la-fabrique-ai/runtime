import { test } from "node:test";
import assert from "node:assert/strict";
import { parseConfig } from "../src/services/config/config.ts";
import { projectMembers } from "../src/services/project/project.ts";
import { memoryWarning } from "../src/services/project/team-memory.ts";

const GIB = 2 ** 30;
const cfg = (control: unknown) => parseConfig("/c.json", {
  limits: { memory: "8GiB" },
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 2, memory: "2GiB" }, control },
});

// project.control.memory is the control container's limit, and enters the sum.
test("control.memory enters the warning's sum instead of the profile's limit", () => {
  // 2 + 2 + 2 GiB fit in 8 GiB less 1 kept.
  assert.equal(memoryWarning(cfg({ memory: "2GiB" }), 1 * GIB, 8 * GIB), null);
  // Without it the control container takes the profile's 8 GiB.
  assert.match(memoryWarning(cfg(undefined), 1 * GIB, 8 * GIB) ?? "", /12\.0 GiB/);
});

test("the warning names only the limits the config leaves to the profile (#191)", () => {
  // executors.memory is set (2 GiB), control.memory is not.
  const w = memoryWarning(cfg(undefined), 1 * GIB, 8 * GIB) ?? "";
  assert.doesNotMatch(w, /Without project\.executors\.memory/);
  assert.match(w, /without project\.control\.memory/i);
});

// ---- La règle de l'état en place (T-18) : transitions, bug arrivé, somme.
import { hostReserveBytes, memoryInputs, planMemory, type MemoryEntry } from "../src/services/project/team-memory.ts";
import type { Instance } from "../src/services/incus/incus.ts";

const e = (name: string, o: Partial<MemoryEntry>): MemoryEntry =>
  ({ name, kind: "executor", exists: true, running: true, inPlace: 0, target: 0, held: false, vm: true, ...o });
const waits = (p: ReturnType<typeof planMemory>, n: string) => p.decisions.get(n)!.wait;

// Bug arrivé : 1 × 24 Go en mission, cible 3 × 8 Go sur 32 Go : rien n'est créé avant le rétrécissement.
test("a VM on a mission keeps its 24 GiB: the two new 8 GiB VMs wait, the control never does", () => {
  const entries = [
    e("control", { kind: "control", inPlace: 2 * GIB, target: 2 * GIB }),
    e("exec-1", { inPlace: 24 * GIB, target: 8 * GIB, held: true }),
    e("exec-2", { exists: false, running: false, target: 8 * GIB }),
    e("exec-3", { exists: false, running: false, target: 8 * GIB }),
  ];
  const plan = planMemory(entries, 0, 32 * GIB, 2 * GIB);
  assert.equal(waits(plan, "exec-2"), true);
  assert.equal(waits(plan, "exec-3"), true);
  assert.equal(waits(plan, "control"), false);
  const d = plan.decisions.get("exec-2")!;
  // 26 promised + 8 wanted - 30 available.
  assert.equal(d.wait && d.missingBytes, 4 * GIB);
});

test("once the VM is free and shrinks, the waiting VMs are created, and the shrinking one comes first", () => {
  const entries = [
    e("control", { kind: "control", inPlace: 2 * GIB, target: 2 * GIB }),
    e("exec-1", { inPlace: 24 * GIB, target: 8 * GIB }),
    e("exec-2", { exists: false, running: false, target: 8 * GIB }),
    e("exec-3", { exists: false, running: false, target: 8 * GIB }),
  ];
  const plan = planMemory(entries, 0, 32 * GIB, 2 * GIB);
  assert.equal(waits(plan, "exec-2") || waits(plan, "exec-3"), false);
  assert.equal(plan.promisedBytes, 26 * GIB);
  assert.deepEqual(plan.order, ["exec-1", "control", "exec-2", "exec-3"]);
});

test("a stopped instance counts for nothing, a growth waits for what it adds, an instance outside the config counts", () => {
  const entries = [
    e("exec-1", { inPlace: 8 * GIB, target: 16 * GIB }),
    e("exec-2", { running: false, inPlace: 8 * GIB, target: 8 * GIB }),
  ];
  assert.equal(waits(planMemory(entries, 0, 32 * GIB, 2 * GIB), "exec-1"), false);
  // 8 running + 16 outside the config: growing by 8 more passes the 30 available... 8 + 16 + 8 = 32 > 30.
  const plan = planMemory(entries, 16 * GIB, 32 * GIB, 2 * GIB);
  const d = plan.decisions.get("exec-1")!;
  assert.equal(d.wait && d.what, "grow");
  assert.equal(d.wait && d.missingBytes, 2 * GIB);
});

test("a container never waits though the sum passes the host, a VM beside containers does", () => {
  const entries = [
    e("control", { kind: "control", vm: false, inPlace: 2 * GIB, target: 2 * GIB }),
    e("exec-1", { vm: false, inPlace: 20 * GIB, target: 20 * GIB }),
    e("exec-2", { vm: false, exists: false, running: false, target: 20 * GIB }),
    e("exec-3", { exists: false, running: false, target: 8 * GIB }),
  ];
  const plan = planMemory(entries, 0, 32 * GIB, 2 * GIB);
  assert.equal(waits(plan, "exec-2"), false);
  assert.equal(waits(plan, "exec-3"), true);
  // A running container grows and a stopped one starts, whatever the sum.
  const grow = planMemory([e("exec-1", { vm: false, inPlace: 8 * GIB, target: 40 * GIB })], 0, 32 * GIB, 2 * GIB);
  assert.equal(waits(grow, "exec-1"), false);
});

test("the control never waits", () => {
  const plan = planMemory([e("control", { kind: "control", vm: false, exists: false, running: false, target: 40 * GIB })], 0, 32 * GIB, 2 * GIB);
  assert.equal(waits(plan, "control"), false);
});

test("the inputs read the limit in place (instance key, else the profile's) and the mission as held", () => {
  const c = cfg({ memory: "2GiB" });
  const inst = (name: string, config: Record<string, string>, status = "Running"): Instance =>
    ({ name, status, type: "virtual-machine", config, expandedConfig: config, devices: {}, expandedDevices: {}, ipv4: [] });
  const members = [{ name: "control", kind: "control" as const, index: null }, { name: "exec-1", kind: "executor" as const, index: 1 }];
  const { entries, outsideBytes } = memoryInputs(c, members,
    [inst("exec-1", { "limits.memory": "6GiB", mission: "x" }), inst("exec-9", {}, "Running")], 8 * GIB, (i) => i.config.mission !== undefined);
  assert.equal(entries[1].inPlace, 6 * GIB);
  assert.equal(entries[1].target, 2 * GIB);
  assert.equal(entries[1].held, true);
  assert.equal(entries[1].vm, true);
  assert.equal(entries[0].vm, false);
  assert.equal(entries[0].exists, false);
  // exec-9 has no key: the profile's 8 GiB.
  assert.equal(outsideBytes, 8 * GIB);
});

// ---- Les chemins qui démarrent, agrandissent ou créent une VM lisent la mémoire EN PLACE (T-18, correctif).
import { fitsInPlace } from "../src/services/project/team-memory.ts";

const RESERVE = 2 * GIB;
const fits = (entries: MemoryEntry[], name: string, newBytes: number) => fitsInPlace(entries, 0, 32 * GIB, RESERVE, name, newBytes).fits;

// (a) L'attribution d'une mission démarre une VM laissée arrêtée : sa limite doit tenir avec ce qui tourne.
test("a stopped VM does not start for a mission when the limits in place leave no room; it does once there is", () => {
  const stopped = e("exec-2", { running: false, inPlace: 8 * GIB, target: 8 * GIB });
  const entries = [e("control", { kind: "control", vm: false, inPlace: 2 * GIB, target: 2 * GIB }), e("exec-1", { inPlace: 24 * GIB, target: 8 * GIB, held: true }), stopped];
  assert.equal(fits(entries, "exec-2", 8 * GIB), false);
  assert.equal(fits([entries[0], { ...entries[1], inPlace: 8 * GIB }, stopped], "exec-2", 8 * GIB), true);
});

// (b) Le chemin de T-17 agrandit une VM libre : son ancienne limite sort de la somme, la nouvelle y entre.
test("a free VM grows only by what the room allows; a container never waits", () => {
  const entries = [e("control", { kind: "control", vm: false, inPlace: 2 * GIB, target: 2 * GIB }),
    e("exec-1", { inPlace: 8 * GIB, target: 24 * GIB }), e("exec-2", { inPlace: 8 * GIB, target: 8 * GIB })];
  // 2 + 8 + new 24 = 34 > 30.
  assert.equal(fits(entries, "exec-1", 24 * GIB), false);
  assert.equal(fits(entries, "exec-1", 20 * GIB), true);
  assert.equal(fits([e("exec-1", { vm: false, inPlace: 8 * GIB, target: 40 * GIB })], "exec-1", 40 * GIB), true);
});

// (c) Bug arrivé : la réduction d'une VM libre qui n'a pas eu lieu (elle reste à 24 Go) ne libère rien :
// ce qui attendait n'est pas créé.
test("a shrink that did not happen frees nothing: the VM to create still waits", () => {
  const entries = [
    e("control", { kind: "control", vm: false, inPlace: 2 * GIB, target: 2 * GIB }),
    e("exec-1", { inPlace: 24 * GIB, target: 8 * GIB, held: false }),
    e("exec-2", { exists: false, running: false, target: 8 * GIB }),
  ];
  assert.equal(waits(planMemory(entries, 0, 32 * GIB, RESERVE), "exec-2"), false); // the plan credits the shrink to come...
  assert.equal(fits(entries, "exec-2", 8 * GIB), false); // ...the state in place does not.
  assert.equal(fits([entries[0], { ...entries[1], inPlace: 8 * GIB }, entries[2]], "exec-2", 8 * GIB), true);
});

// Une réduction libère de la place : elle passe même quand l'hôte est déjà en dépassement.
test("a running VM that shrinks always fits, even on a host already over its room", () => {
  const entries = [e("exec-1", { inPlace: 24 * GIB, target: 8 * GIB }), e("exec-2", { inPlace: 24 * GIB, target: 24 * GIB })];
  assert.equal(fits(entries, "exec-1", 8 * GIB), true);
  assert.equal(fits(entries, "exec-1", 28 * GIB), false);
});

// ---- Une place libérée autrement que par un redémarrage (T-18, machine à états)
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { createWaitingExecutors } from "../src/services/project/provision.ts";
import { deleteInstance } from "../src/services/incus/incus.ts";
import { executorName } from "../src/services/project/project.ts";

test("a VM that waited for memory is created once another instance is removed, and not before", async () => {
  const vmCfg = parseConfig("/c.json", {
    limits: { memory: "2GiB" },
    project: { repositories: { web: { repo: "o/web" } }, executors: { kind: "vm", count: 2, memory: "8GiB" }, control: { memory: "2GiB" } },
  });
  const [a, b] = [executorName(1), executorName(2)];
  const fake = FakeIncus.withRuntime();
  const project = "agent-forge";
  const inst = (name: string, mem: string, role: string) =>
    fake.addInstance(project, name, { status: "Running", vm: true, config: { "limits.memory": mem, "user.forge.role": role } });
  inst("control", "2GiB", "control");
  inst(a, "8GiB", "executor");
  // An executor left after lowering the count: 6 GiB in place, outside the config.
  inst("old-executor", "6GiB", "executor");
  const ctx = fakeContext({ incus: fake });
  const created: string[] = [];
  const t = { ramBytes: 20 * GIB, create: async (_c: unknown, _f: unknown, m: { name: string }) => { created.push(m.name); } };
  // 2 + 8 + 6 in place of 20, no reserve: 8 more for the second VM does not fit.
  await createWaitingExecutors(ctx, vmCfg, t);
  assert.deepEqual(created, []);
  await deleteInstance(ctx, "old-executor");
  await createWaitingExecutors(ctx, vmCfg, t);
  assert.deepEqual(created, [b]);
});

test("the retry never creates a container: only a VM waits", async () => {
  const fake = FakeIncus.withRuntime();
  const ctx = fakeContext({ incus: fake });
  const created: string[] = [];
  await createWaitingExecutors(ctx, cfg({ memory: "2GiB" }), { ramBytes: 1000 * GIB, create: async (_c, _f, m) => { created.push(m.name); } });
  assert.deepEqual(created, []);
});

// ---- L'état en dépassement et le démarrage de l'hôte (T-18.2).
import { bootDecision, overbooking } from "../src/services/project/team-memory.ts";

// Règle 7 : la somme que le problème affiché lit ; la même arithmétique que le converge.
test("an overbooked state is seen by its figures; a stopped instance and a state that fits are not", () => {
  const entries = [
    e("control", { kind: "control", inPlace: 2 * GIB }),
    e("exec-1", { inPlace: 24 * GIB }),
    e("exec-2", { inPlace: 8 * GIB }),
    e("exec-3", { inPlace: 8 * GIB, running: false }),
  ];
  const o = overbooking(entries, [{ name: "stray", bytes: 2 * GIB, vm: false }], 32 * GIB, 2 * GIB)!;
  // 2 + 24 + 8 + 2 (outside) = 36 against 30.
  assert.equal(o.promisedBytes, 36 * GIB);
  assert.equal(o.overBytes, 6 * GIB);
  assert.equal(o.running[0].name, "exec-1");
  assert.equal(overbooking(entries, [], 40 * GIB, 2 * GIB), null);
});

// Règle 3 (la revue de l'humain) : seule une VM attend ; un container compte, mais passe toujours.
test("a container never waits and still counts; a VM waits beside it", () => {
  const entries = [
    e("control", { kind: "control", inPlace: 2 * GIB, target: 2 * GIB }),
    e("exec-1", { exists: false, running: false, target: 24 * GIB, vm: false }),
    e("exec-2", { exists: false, running: false, target: 8 * GIB }),
  ];
  const plan = planMemory(entries, 0, 32 * GIB, 2 * GIB);
  assert.equal(waits(plan, "exec-1"), false);
  assert.equal(waits(plan, "exec-2"), true);
  // The container's 24 counted before the VM was checked: 2 + 24 + 8 > 30.
  assert.equal(plan.promisedBytes, 26 * GIB);
  const grow = planMemory([e("exec-1", { inPlace: 8 * GIB, target: 40 * GIB, vm: false })], 0, 32 * GIB, 2 * GIB);
  assert.equal(waits(grow, "exec-1"), false);
});

// Règle 3 : un état en dépassement n'est un problème que si une VM tourne dedans.
test("an overbooked host of containers only is no problem; one VM in the sum makes it one", () => {
  const containers = [e("control", { kind: "control", vm: false, inPlace: 2 * GIB }), e("exec-1", { inPlace: 30 * GIB, vm: false })];
  assert.equal(overbooking(containers, [{ name: "stray", bytes: 4 * GIB, vm: false }], 32 * GIB, 2 * GIB), null);
  assert.ok(overbooking(containers, [{ name: "stray", bytes: 4 * GIB, vm: true }], 32 * GIB, 2 * GIB));
  assert.ok(overbooking([...containers, e("exec-2", { inPlace: 1 * GIB })], [], 32 * GIB, 2 * GIB));
  // A stopped VM is not running in the sum.
  assert.equal(overbooking([...containers, e("exec-2", { inPlace: 1 * GIB, running: false })], [], 32 * GIB, 2 * GIB), null);
});

// Règle 3 : au démarrage, ce qui ne tient pas reste arrêté, le contrôle jamais.
test("at the host's start an executor starts only while the sum fits; a control not yet back is reserved", () => {
  const stopped = (n: string) => e(n, { running: false, inPlace: 8 * GIB });
  // 32 GiB, 2 reserved: 30 available. Control (2, still stopped) + exec-1 running (8) + 8 = 18, then 26.
  const entries = [e("control", { kind: "control", running: false, inPlace: 2 * GIB }),
    e("exec-1", { inPlace: 8 * GIB }), stopped("exec-2"), stopped("exec-3"), stopped("exec-4")];
  assert.deepEqual(bootDecision(entries, 0, 32 * GIB, 2 * GIB, "exec-2"), { start: true });
  const d = bootDecision(entries.map((x) => x.name === "exec-2" ? { ...x, running: true } : x), 0, 32 * GIB, 2 * GIB, "exec-3");
  assert.deepEqual(d, { start: true });
  const full = bootDecision(entries.map((x) => x.name === "exec-2" || x.name === "exec-3" ? { ...x, running: true } : x), 0, 32 * GIB, 2 * GIB, "exec-4");
  // 2 + 8 + 8 + 8 + 8 = 34 against 30.
  assert.deepEqual(full, { start: false, needBytes: 8 * GIB, missingBytes: 4 * GIB });
  // A container is never left stopped by this rule.
  assert.deepEqual(bootDecision(entries.map((x) => x.name === "exec-4" ? { ...x, vm: false } : x), 0, 32 * GIB, 2 * GIB, "exec-4"), { start: true });
});

// ---- T-37.1 : la règle sans trous.
import { bootDecision as boot2, fitsInPlace as fit2 } from "../src/services/project/team-memory.ts";

// Règle 3 (point 2) : un seul choix pour une VM en pause. Arrêtée elle ne compte pas, la règle ne la démarre
// pas : ni attente, ni place réservée, ni démarrage de l'hôte ; sa reprise (fitsInPlace) dit la place qui manque.
test("a paused stopped VM never waits, reserves nothing, and is not started at the host's start; its resume asks fitsInPlace", () => {
  const paused = e("exec-1", { running: false, inPlace: 8 * GIB, target: 8 * GIB, paused: true });
  const entries = [e("control", { kind: "control", vm: false, inPlace: 2 * GIB, target: 2 * GIB }), paused,
    e("exec-2", { exists: false, running: false, target: 8 * GIB })];
  const plan = planMemory(entries, 0, 12 * GIB, 0);
  assert.equal(waits(plan, "exec-1"), false);
  // Place libre : 12 - 2 = 10 ; la VM à créer (8) l'a prise, la VM en pause n'a rien réservé.
  assert.equal(waits(plan, "exec-2"), false);
  assert.equal(plan.promisedBytes, 10 * GIB);
  assert.deepEqual(boot2(entries, 0, 12 * GIB, 0, "exec-1"), { start: false, paused: true });
  // La reprise retrouve sa place, ou dit qu'elle manque.
  const resumed = [entries[0], paused, { ...entries[2], exists: true, running: true, inPlace: 8 * GIB }];
  assert.deepEqual(fit2(resumed, 0, 12 * GIB, 0, "exec-1", 8 * GIB), { fits: false, needBytes: 8 * GIB, missingBytes: 6 * GIB });
});

test("memoryInputs marks a stopped executor with a pause mark as paused, and a running one as not", () => {
  const cfg = parseConfig("/c.json", { limits: { memory: "2GiB" },
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 2, kind: "vm", memory: "2GiB" } } });
  const inst = (name: string, status: string, config: Record<string, string>) =>
    ({ name, status, type: "virtual-machine", config, expandedConfig: config }) as unknown as Instance;
  const { entries } = memoryInputs(cfg, projectMembers(cfg.project!), [
    inst("agent-executor-1", "Stopped", { "user.forge.drain": "2026-01-01T00:00:00Z" }),
    inst("agent-executor-2", "Running", { "user.forge.drain": "2026-01-01T00:00:00Z" })], 8 * GIB, () => false);
  assert.deepEqual(entries.filter((x) => x.kind === "executor").map((x) => x.paused), [true, false]);
});

// Règle 3 (point 5) : une VM arrêtée qui tient une mission reprend sa place avant qu'une création ne la prenne.
test("a stopped VM holding a mission is decided before a VM to create, though it comes after it in the config", () => {
  const entries = [e("control", { kind: "control", vm: false, inPlace: 2 * GIB, target: 2 * GIB }),
    e("exec-1", { exists: false, running: false, target: 8 * GIB }),
    e("exec-2", { running: false, inPlace: 8 * GIB, target: 8 * GIB, held: true })];
  // 12 - 2 = 10 : une seule des deux tient.
  const plan = planMemory(entries, 0, 12 * GIB, 0);
  assert.equal(waits(plan, "exec-2"), false);
  assert.equal(waits(plan, "exec-1"), true);
  assert.ok(plan.order.indexOf("exec-2") < plan.order.indexOf("exec-1"));
});

// Règle 3 (point 7) : une réserve illisible ne compte plus zéro ; une valeur lue reste la sienne.
test("an unreadable reserve counts for the role's default, a readable one for itself", async () => {
  const none = fakeContext({ rules: [{ match: "systemctl show", code: 1 }] });
  assert.equal(await hostReserveBytes(none), (384 + 256) * 2 ** 20);
  const inf = fakeContext({ rules: [{ match: "systemctl show", stdout: "infinity\n" }] });
  assert.equal(await hostReserveBytes(inf), (384 + 256) * 2 ** 20);
  const read = fakeContext({ rules: [{ match: "systemctl show", stdout: "1000\n" }] });
  assert.equal(await hostReserveBytes(read), 2000);
});
