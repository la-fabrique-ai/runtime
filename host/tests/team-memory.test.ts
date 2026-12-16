import { test } from "node:test";
import assert from "node:assert/strict";
import { parseConfig } from "../src/services/config/config.ts";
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
import { memoryInputs, planMemory, type MemoryEntry } from "../src/services/project/team-memory.ts";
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
    ({ name, status, type: "virtual-machine", config, devices: {}, expandedDevices: {}, ipv4: [] });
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
