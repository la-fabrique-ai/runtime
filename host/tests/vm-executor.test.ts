// Les exécuteurs VM d'un projet (#347, spec 5.5) : ce que converge crée,
// change et refuse, et ce que remove retire.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { defaultVmCpus, hostCpuRange } from "../../shared/src/config/vm-cpus.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { home, RULES, useHome } from "../../tests/lib/control-fixture.ts";
import { cmdTeam } from "../src/commands/team/index.ts";
import { ensureSecret, readSecret, secretPath } from "../src/container-api/secrets.ts";
import { RESTART_KEY } from "../src/services/incus/containers.ts";

useHome();

const EXEC = "agent-executor-1";
const HELD = { kind: "dev", ticket: "T-1", subtask: "T-1.2", repository: "web", branch: "agent/T-1.2", base: "agent/T-1.1" };
// Un fichier qui existe : /dev/kvm des tests.
const KVM = process.execPath;
const NO_CLONE: ExecRule[] = [{ match: "-- test -d /workspace/", code: 1 }, { match: "remote get-url team", code: 2 }];

function vmProject(executors: Record<string, unknown> = {}) {
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({
    limits: { memory: "1GiB" },
    project: { repositories: { web: { repo: "o/web" }, api: { repo: "o/API" } }, executors: { count: 1, kind: "vm", ...executors } },
  }));
}

// Un hôte qui sait lancer des VM, l'image VM construite, et le contrôle déjà là.
function vmHost(opts: { drivers?: string; image?: boolean } = {}): FakeIncus {
  const fake = FakeIncus.withRuntime({ proxy: true });
  fake.drivers = opts.drivers ?? "lxc | qemu";
  fake.addProfile("agent-forge", "agent-forge-vm");
  if (opts.image !== false) fake.addImage("agent-forge", "agent-base-vm", { "user.forge.commit": "aaaa1111" });
  fake.addInstance("agent-forge", "agent-control", { status: "Running", config: { "user.forge.role": "control" } });
  return fake;
}

// Une VM d'exécuteur déjà provisionnée, ses partages tous là.
function existingVm(fake: FakeIncus, config: Record<string, string> = {}): void {
  const disk = { type: "disk" };
  fake.addInstance("agent-forge", EXEC, {
    status: "Running", vm: true, profiles: ["agent-forge-vm"],
    config: { "user.forge.role": "executor", "limits.memory": "2GiB", ...config },
    devices: { workspace: disk, "origin-web": disk, "team-web": disk, "origin-api": disk, "team-api": disk },
  });
}

const flat = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" "));
const changes = (ctx: ReturnType<typeof fakeContext>) =>
  flat(ctx).filter((c) => / (launch|init|start|stop|restart|delete) /.test(c) || / config (set|unset|device add) /.test(c));

// Raison 1 : sur un hôte sans QEMU, ou sans l'image VM, rien n'est créé.
test("a VM project on a host without VM support, or without the VM image, creates no instance", async () => {
  vmProject();
  for (const [fake, fix] of [[vmHost({ drivers: "lxc" }), /incus_vm_support/], [vmHost({ image: false }), /forge image build --vm/]] as const) {
    const ctx = fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES] });
    await assert.rejects(() => cmdTeam(ctx, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 }), fix);
    assert.deepEqual(changes(ctx), []);
    assert.equal(fake.instances.get("agent-forge")!.has(EXEC), false);
  }
});

// Raison 3 : une VM reçoit chaque partage avant son premier démarrage ; puis
// l'hôte attend son agent avant le premier exec.
test("a VM executor is created stopped, gets every share, then starts, and its agent is awaited before any exec", async () => {
  vmProject({ memory: "4GiB", cpu: 2, disk: "30GiB", packages: ["g++", "make"] });
  const fake = vmHost();
  const ctx = fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES] });
  assert.equal(await cmdTeam(ctx, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 }), 0);
  const calls = flat(ctx);
  const at = (part: string) => calls.findIndex((c) => c.includes(part));
  const init = at(`init agent-base-vm ${EXEC}`);
  assert.ok(init >= 0, calls.join("\n"));
  for (const part of ["--vm", "--profile agent-forge-vm", "-c limits.memory=4GiB", "-c limits.cpu=2", "-d root,size=30GiB"]) {
    assert.ok(calls[init].includes(part), `${part} in ${calls[init]}`);
  }
  const start = at(`start ${EXEC}`);
  for (const device of ["workspace", "origin-web", "team-web", "origin-api", "team-api"]) {
    const add = at(`config device add ${EXEC} ${device} disk`);
    assert.ok(add > init && add < start, `${device} added at ${add}, start at ${start}`);
  }
  // Le premier exec après le démarrage est l'attente de l'agent.
  const firstExec = calls.findIndex((c, i) => i > start && c.includes(`exec ${EXEC}`));
  assert.ok(calls[firstExec].endsWith(`exec ${EXEC} -- true`), calls[firstExec]);
  // Les paquets, une fois, en root.
  const apt = calls.filter((c) => c.includes(`exec ${EXEC}`) && c.includes("apt-get install") && c.includes("g++"));
  assert.equal(apt.length, 1, calls.join("\n"));
  assert.ok(apt[0].includes("g++ make") && !apt[0].includes("--user 1001"), apt[0]);
  // Pas de socket : le fichier de l'écoute TCP, avec le secret de cet exécuteur.
  const vm = fake.instances.get("agent-forge")!.get(EXEC)!;
  assert.equal(vm.devices["forge-api"], undefined);
  const api = JSON.parse(fake.files.get(`agent-forge/${EXEC}/var/lib/forge/api.json`)!.content) as { secret: string };
  assert.equal(api.secret, readSecret(EXEC));
  assert.equal(vm.config["user.forge.provisioning"], undefined);
});

// Raison 1 : une VM recréée sous le même nom ne garde pas le secret que sa vie
// d'avant a pu lire.
test("each new VM instance gets a new secret", async () => {
  vmProject();
  const old = ensureSecret(EXEC);
  const fake = vmHost();
  const ctx = fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES] });
  await cmdTeam(ctx, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 });
  const now = readSecret(EXEC);
  assert.ok(now !== null && now !== old);
  const api = JSON.parse(fake.files.get(`agent-forge/${EXEC}/var/lib/forge/api.json`)!.content) as { secret: string };
  assert.equal(api.secret, now);
});

// Raison 3 : une mémoire changée redémarre une VM libre ; une VM qui tient une
// mission n'est pas arrêtée, elle est marquée, et le reste converge.
test("a memory change restarts a free VM executor, and marks a busy one without stopping it", async () => {
  vmProject({ memory: "4GiB" });
  const free = vmHost();
  existingVm(free);
  const ctx = fakeContext({ incus: free, rules: RULES });
  await cmdTeam(ctx, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 });
  const calls = flat(ctx);
  const stop = calls.findIndex((c) => c.includes(`stop ${EXEC}`));
  const set = calls.findIndex((c) => c.includes(`config set ${EXEC} limits.memory=4GiB`) || c.includes(`config set ${EXEC} limits.memory 4GiB`));
  const start = calls.findIndex((c) => c.includes(`start ${EXEC}`));
  assert.ok(stop >= 0 && stop < set && set < start, calls.join("\n"));
  assert.equal(free.instances.get("agent-forge")!.get(EXEC)!.config[RESTART_KEY], undefined);

  const busy = vmHost();
  existingVm(busy, { "user.forge.mission": JSON.stringify(HELD) });
  const ctx2 = fakeContext({ incus: busy, rules: RULES });
  await cmdTeam(ctx2, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 });
  const vm = busy.instances.get("agent-forge")!.get(EXEC)!;
  assert.equal(vm.status, "Running");
  assert.ok(!flat(ctx2).some((c) => c.includes(`stop ${EXEC}`)), flat(ctx2).join("\n"));
  assert.equal(vm.config["limits.memory"], "2GiB");
  assert.ok((vm.config[RESTART_KEY] ?? "").includes("memory"), JSON.stringify(vm.config));
  // Le reste converge quand même : les fichiers de l'agent sont poussés.
  assert.ok(flat(ctx2).some((c) => c.includes(`file push`) && c.includes(`${EXEC}/usr/local/bin/forge-team`)), flat(ctx2).join("\n"));
});

// Raisons 6 et 3 : une VM sans CPU n'en aurait qu'un (Incus) ; une VM d'avant
// ce changement, sans la clé, montre `cpu` en attente et la reçoit au redémarrage.
test("a VM executor without executors.cpu is created with a limits.cpu, and an existing one without the key gets it", async () => {
  vmProject({});
  const want = String(hostCpuRange(cpus().length) ?? defaultVmCpus(cpus().length));
  const fresh = vmHost();
  const ctx = fakeContext({ incus: fresh, rules: [...NO_CLONE, ...RULES] });
  assert.equal(await cmdTeam(ctx, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 }), 0);
  assert.ok(flat(ctx).find((c) => c.includes(`init agent-base-vm ${EXEC}`))!.includes(`-c limits.cpu=${want}`), flat(ctx).join("\n"));

  const old = vmHost();
  existingVm(old, { "limits.memory": "" });
  const ctx2 = fakeContext({ incus: old, rules: RULES });
  await cmdTeam(ctx2, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 });
  const vm = old.instances.get("agent-forge")!.get(EXEC)!;
  assert.equal(vm.config["limits.cpu"], want);
  assert.ok(flat(ctx2).some((c) => c.includes(`stop ${EXEC}`)), flat(ctx2).join("\n"));
});

// Raison 3 : la converge suivante, la mission rendue, redémarre et retire la marque.
test("the converge after the release restarts a marked VM and clears its mark", async () => {
  vmProject({ memory: "4GiB" });
  const fake = vmHost();
  existingVm(fake, { [RESTART_KEY]: "memory" });
  const ctx = fakeContext({ incus: fake, rules: RULES });
  await cmdTeam(ctx, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 });
  const vm = fake.instances.get("agent-forge")!.get(EXEC)!;
  assert.equal(vm.config["limits.memory"], "4GiB");
  assert.equal(vm.config[RESTART_KEY], undefined);
  assert.ok(flat(ctx).some((c) => c.includes(`stop ${EXEC}`)));
});

// Raison 4, le geste qui dérange : forge team apply n'installe ni ne redémarre chez un agent au travail ; la VM
// est marquée, et l'hôte fait le reste quand elle est libre (le converge d'une VM libre installe les paquets).
test("apply installs the packages in a free VM, and only marks a busy one: no apt, no stop", async () => {
  vmProject({ packages: ["git"], memory: "4GiB" });
  const free = vmHost();
  existingVm(free);
  const ctx = fakeContext({ incus: free, rules: RULES });
  assert.equal(await cmdTeam(ctx, ["apply", "install"], { kvm: KVM }), 0);
  assert.ok(flat(ctx).some((c) => c.includes(`exec ${EXEC}`) && c.includes("apt-get install") && c.includes("git")), flat(ctx).join("\n"));
  // Seulement l'installation : la mémoire demandée attend un restart que personne n'a demandé.
  assert.ok(!flat(ctx).some((c) => c.includes(`stop ${EXEC}`)), flat(ctx).join("\n"));
  assert.equal(free.instances.get("agent-forge")!.get(EXEC)!.config["user.forge.packages"], "git");

  const busy = vmHost();
  existingVm(busy, { "user.forge.mission": JSON.stringify(HELD) });
  const ctx2 = fakeContext({ incus: busy, rules: RULES });
  assert.equal(await cmdTeam(ctx2, ["apply", "install", "restart"], { kvm: KVM }), 0);
  const vm = busy.instances.get("agent-forge")!.get(EXEC)!;
  assert.ok(!flat(ctx2).some((c) => c.includes("apt-get") || c.includes(`stop ${EXEC}`)), flat(ctx2).join("\n"));
  assert.equal(vm.config["limits.memory"], "2GiB");
  const waits = vm.config[RESTART_KEY] ?? "";
  assert.ok(waits.includes("packages") && waits.includes("memory"), JSON.stringify(vm.config));
});

// Raison 6 : une installation de paquets ratée par apply repousse quand même les consignes, puis l'échec remonte.
test("apply install pushes the instructions even when the package install fails, then fails", async () => {
  vmProject({ packages: ["git"] });
  const fake = vmHost();
  existingVm(fake);
  const ctx = fakeContext({ incus: fake, rules: [{ match: "apt-get install", code: 100, stderr: "offline" }, ...RULES] });
  await assert.rejects(() => cmdTeam(ctx, ["apply", "install"], { kvm: KVM }), /installing git failed: offline/);
  assert.ok(flat(ctx).some((c) => c.includes("CLAUDE.md")), flat(ctx).join("\n"));
});

// Revue de sécurité, raison 3 : forge project (apply install restart) ne démarre pas une VM en pause ; elle est
// marquée, forge team resume la démarre, et l'hôte la redémarre à la libération suivante.
test("apply marks a paused, stopped VM and never starts it", async () => {
  vmProject({ packages: ["git"], memory: "4GiB" });
  const fake = vmHost();
  existingVm(fake, { "user.forge.mission": JSON.stringify(HELD),
    "user.forge.paused": JSON.stringify({ at: "2026-12-14T10:00:00.000Z", session: null }) });
  fake.instances.get("agent-forge")!.get(EXEC)!.status = "Stopped";
  const ctx = fakeContext({ incus: fake, rules: RULES });
  assert.equal(await cmdTeam(ctx, ["apply", "install", "restart"], { kvm: KVM }), 0);
  const vm = fake.instances.get("agent-forge")!.get(EXEC)!;
  assert.equal(vm.status, "Stopped");
  assert.ok(!flat(ctx).some((c) => c.includes(`start ${EXEC}`) || c.includes("apt-get")), flat(ctx).join("\n"));
  assert.ok((vm.config[RESTART_KEY] ?? "").includes("memory"), JSON.stringify(vm.config));
});

// Raison 4 : une clé de mission illisible n'est pas libre ; et apply refuse un mot inconnu.
test("apply treats an unreadable mission key as busy, and refuses a word it does not know", async () => {
  vmProject({ packages: ["git"] });
  const fake = vmHost();
  existingVm(fake, { "user.forge.mission": "{not json" });
  const ctx = fakeContext({ incus: fake, rules: RULES });
  await cmdTeam(ctx, ["apply", "install"], { kvm: KVM });
  assert.ok(!flat(ctx).some((c) => c.includes("apt-get") || c.includes(`stop ${EXEC}`)), flat(ctx).join("\n"));
  await assert.rejects(() => cmdTeam(fakeContext({ incus: fake, rules: RULES }), ["apply", "converge"], { kvm: KVM }), /install and\/or restart/);
});

// Raison 4 : un converge qui passe chez une VM occupée ne lui installe pas non plus de paquet ; il la marque.
test("converge does not install packages in a VM that holds a mission: it marks it", async () => {
  vmProject({ packages: ["git"] });
  const busy = vmHost();
  existingVm(busy, { "user.forge.mission": JSON.stringify(HELD), "limits.memory": "" });
  const ctx = fakeContext({ incus: busy, rules: RULES });
  await cmdTeam(ctx, ["converge"], { kvm: KVM });
  assert.ok(!flat(ctx).some((c) => c.includes("apt-get")), flat(ctx).join("\n"));
  assert.ok((busy.instances.get("agent-forge")!.get(EXEC)!.config[RESTART_KEY] ?? "").includes("packages"));
});

// Raison 1 : converge ne convertit jamais un exécuteur d'un genre à l'autre.
test("converge refuses to change the kind of existing executors, names them, and changes nothing", async () => {
  vmProject();
  const fake = vmHost();
  fake.addInstance("agent-forge", EXEC, { status: "Running", config: { "user.forge.role": "executor" } });
  const ctx = fakeContext({ incus: fake, rules: RULES });
  await assert.rejects(() => cmdTeam(ctx, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 }), (e: Error) =>
    e.message.includes(EXEC) && e.message.includes("forge team remove"));
  assert.deepEqual(changes(ctx), []);
});

// Raison 4 : remove retire l'instance et son secret, après un oui ; un non ne
// retire rien. Un exécuteur de la config dont le genre a changé se retire.
test("removing an executor removes its secret after a yes; a no keeps both", async () => {
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 } },
  }));
  for (const yes of [false, true]) {
    const fake = vmHost();
    existingVm(fake);
    ensureSecret(EXEC);
    const ctx = fakeContext({ incus: fake, rules: RULES, answers: [yes] });
    assert.equal(await cmdTeam(ctx, ["remove", EXEC]), yes ? 0 : 1);
    assert.equal(fake.instances.get("agent-forge")!.has(EXEC), !yes);
    assert.equal(existsSync(secretPath(EXEC)), !yes);
  }
});

test("removing a leftover VM executor removes its secret", async () => {
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1, kind: "vm" } },
  }));
  const fake = vmHost();
  const name = "agent-executor-2";
  fake.addInstance("agent-forge", name, { status: "Running", vm: true, config: { "user.forge.role": "executor" } });
  ensureSecret(name);
  const ctx = fakeContext({ incus: fake, rules: RULES });
  assert.equal(await cmdTeam(ctx, ["remove", name], { force: true }), 0);
  assert.equal(existsSync(secretPath(name)), false);
});

// Raison 1 (T-18.2) : « jamais le contrôle laissé arrêté » tient à ces deux clés.
test("converge keeps the control container autostarting and the executors out of Incus's autostart", async () => {
  vmProject({ memory: "4GiB" });
  const fake = vmHost();
  existingVm(fake);
  const ctx = fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES] });
  await cmdTeam(ctx, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 });
  const inst = fake.instances.get("agent-forge")!;
  assert.equal(inst.get("agent-control")!.config["boot.autostart"], "true");
  assert.equal(inst.get(EXEC)!.config["boot.autostart"], "false");
});

// Règle 3 (la revue de l'humain) : le redémarrage un à un ne vaut que pour les VM ; un container garde l'autostart d'Incus.
test("converge leaves a container executor to Incus's autostart, and lifts a false a former converge set", async () => {
  vmProject({ kind: "container", memory: "4GiB" });
  const fake = vmHost();
  const disk = { type: "disk" };
  fake.addInstance("agent-forge", EXEC, {
    status: "Running", profiles: ["agent-forge"],
    config: { "user.forge.role": "executor", "limits.memory": "4GiB", "boot.autostart": "false" },
    devices: { workspace: disk, "origin-web": disk, "team-web": disk, "origin-api": disk, "team-api": disk },
  });
  const ctx = fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES] });
  await cmdTeam(ctx, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 });
  const inst = fake.instances.get("agent-forge")!;
  assert.equal(inst.get(EXEC)!.config["boot.autostart"], undefined);
  assert.equal(inst.get("agent-control")!.config["boot.autostart"], "true");
});

// Raisons 1 et 3 (T-116) : forge ne pose plus de marqueur de mode ni de lieu, et le converge retire ceux
// d'une instance d'avant : la clé Incus et les deux fichiers, comme aiuser (jamais en root), pour un exécuteur
// VM, un exécuteur container et le contrôle.
const markerCalls = (ctx: ReturnType<typeof fakeContext>) => flat(ctx).filter((c) => c.includes("forge-place") || c.includes("forge-mode") || c.includes("user.forge.mode"));
test("a converge sets no mode marker and removes the old ones, as aiuser, on a VM, a container and the control", async () => {
  vmProject();
  const created = vmHost();
  const c1 = fakeContext({ incus: created, rules: [...NO_CLONE, ...RULES] });
  assert.equal(await cmdTeam(c1, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 }), 0);
  assert.deepEqual(markerCalls(c1).filter((c) => c.includes(EXEC)), []);

  const existing = vmHost();
  existingVm(existing);
  existing.instances.get("agent-forge")!.get(EXEC)!.config["user.forge.mode"] = "supervised";
  const c2 = fakeContext({ incus: existing, rules: RULES });
  assert.equal(await cmdTeam(c2, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 }), 0);
  assert.equal(existing.instances.get("agent-forge")!.get(EXEC)!.config["user.forge.mode"], undefined);
  assert.ok(markerCalls(c2).some((c) => c.includes(`exec ${EXEC} --user 1001`) && c.includes("forge-place") && c.includes("forge-mode")), flat(c2).join("\n"));
  assert.ok(markerCalls(c2).every((c) => c.includes("config unset") || c.includes("rm -f")), markerCalls(c2).join("\n"));
});

test("a container executor and the control lose the old mode markers, and set none", async () => {
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 } },
  }));
  const fake = FakeIncus.withRuntime({ proxy: true });
  const ctx = fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES] });
  assert.equal(await cmdTeam(ctx, ["converge"]), 0);
  assert.deepEqual(markerCalls(ctx), []);
  // Le converge suivant tient des instances déjà là.
  const again = fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES] });
  assert.equal(await cmdTeam(again, ["converge"]), 0);
  assert.ok(markerCalls(again).every((c) => c.includes("config unset") || c.includes("rm -f")), markerCalls(again).join("\n"));
  for (const n of ["agent-control", EXEC]) {
    assert.ok(markerCalls(again).some((c) => c.includes(`exec ${n} --user 1001`) && c.includes("rm -f")), `${n}\n${flat(again).join("\n")}`);
  }
});

test("a removal that fails warns and does not fail the converge", async () => {
  vmProject();
  const existing = vmHost();
  existingVm(existing);
  const ctx = fakeContext({ incus: existing, rules: [{ match: "forge-mode", code: 1 }, ...RULES] });
  assert.equal(await cmdTeam(ctx, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 }), 0);
  assert.ok(ctx.err_lines.some((l) => l.includes("old mode markers")), ctx.err_lines.join("\n"));
});

// T-37, point 6 (règle 3 et 4) : forge project / apply restart sur une VM qui tient une mission et qui est
// arrêtée ne la démarre pas si la place manque ; elle est marquée, et l'hôte la démarre quand la place revient.
test("apply restart on a stopped VM holding a mission starts it only when its limit fits", async () => {
  vmProject({ memory: "4GiB" });
  // 100000 GiB : plus que n'importe quel hôte de test.
  const huge = vmHost();
  existingVm(huge, { "user.forge.mission": JSON.stringify(HELD), "limits.memory": "100000GiB" });
  huge.instances.get("agent-forge")!.get(EXEC)!.status = "Stopped";
  const ctx = fakeContext({ incus: huge, rules: RULES });
  assert.equal(await cmdTeam(ctx, ["apply", "restart"], { kvm: KVM }), 0);
  const vm = huge.instances.get("agent-forge")!.get(EXEC)!;
  assert.equal(vm.status, "Stopped");
  assert.ok(!flat(ctx).some((c) => c.includes(`start ${EXEC}`)), flat(ctx).join("\n"));
  assert.ok((vm.config[RESTART_KEY] ?? "").includes("memory"), JSON.stringify(vm.config));
  assert.ok(ctx.out_lines.join("\n").includes("WAITING"), ctx.out_lines.join("\n"));
  assert.ok(ctx.out_lines.join("\n").includes('"waiting":1'), ctx.out_lines.join("\n"));

  const small = vmHost();
  existingVm(small, { "user.forge.mission": JSON.stringify(HELD) });
  small.instances.get("agent-forge")!.get(EXEC)!.status = "Stopped";
  const ctx2 = fakeContext({ incus: small, rules: RULES });
  assert.equal(await cmdTeam(ctx2, ["apply", "restart"], { kvm: KVM }), 0);
  assert.ok(flat(ctx2).some((c) => c.includes(`start ${EXEC}`)), flat(ctx2).join("\n"));
});
