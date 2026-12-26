// « Refaire » et l'ordre des paquets (T-169), avec un faux `incus` : un script changé marque les exécuteurs ; un libre est refait,
// un occupé ou en pause seulement marqué, puis refait quand il est libre, jamais pendant une mission ; le projet sans script
// se comporte comme avant, l'issue d'un échec des paquets comprise.
// Machine à états (raison 3), frontière (raison 1 : « jamais pendant une mission », « avant les secrets »).
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExecRule } from "../../tests/lib/fake-context.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { installScript, scriptRule } from "../../tests/lib/prepare-archive.ts";
import { home, project, RULES, useHome } from "../../tests/lib/control-fixture.ts";
import { cmdTeam } from "../src/commands/team/index.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { removePrepareScript } from "../src/services/project/prepare-script.ts";
import { applyPrepareChange, redoWhenFree } from "../src/services/project/prepare-redo.ts";
import { PREPARE_KEY } from "../src/services/project/prepare-state.ts";
import { parsePrepareMark } from "../../shared/src/workstation-api/prepare-script.ts";

useHome();

const E1 = "agent-executor-1";
const E2 = "agent-executor-2";
const NO_CLONE: ExecRule[] = [{ match: "-- test -d /workspace/", code: 1 }, { match: "remote get-url team", code: 2 }];
const HELD = JSON.stringify({ kind: "dev", ticket: "T-1", subtask: "T-1.2", repository: "web", branch: "agent/T-1.2", base: "origin/main" });
const FP = "b".repeat(64);
const OLD = JSON.stringify({ state: "prepared", fingerprint: FP, at: "2026-12-01T00:00:00.000Z", seconds: 9 });

const calls = (ctx: { calls: string[][] }) => ctx.calls.map((c) => c.join(" "));
const mark = (fake: FakeIncus, name: string) => parsePrepareMark(fake.instances.get("agent-forge")!.get(name)?.config[PREPARE_KEY]);
const deleted = (ctx: { calls: string[][] }, name: string) => calls(ctx).some((c) => / delete /.test(c) && c.endsWith(`delete ${name} --force`));

// Un projet déjà créé : les deux exécuteurs sont là, préparés (OLD) ou non.
function existing(config: Record<string, string>, perExecutor: Record<string, Record<string, string>> = {}): FakeIncus {
  const fake = FakeIncus.withRuntime({ proxy: true });
  fake.addInstance("agent-forge", "agent-control", { status: "Running", config: { "user.forge.role": "control" } });
  fake.addInstance("agent-forge", "agent-orchestrator", { status: "Running", config: { "user.forge.role": "orchestrator", "limits.memory": "1GiB" } });
  for (const n of [E1, E2]) fake.addInstance("agent-forge", n, { status: "Running", config: { "user.forge.role": "executor", ...config, ...perExecutor[n] } });
  return fake;
}

test("a changed script redoes a free executor (removed, then created again with the script) and only marks one that holds a mission", async () => {
  const script = installScript(home, { "prepare.sh": "#!/bin/sh\n" });
  const fake = existing({ [PREPARE_KEY]: OLD }, { [E2]: { "user.forge.mission": HELD } });
  const ran: string[] = [];
  const { ctx } = project(fake, [...NO_CLONE, scriptRule(() => ({}), ran)]);
  assert.equal(await cmdTeam(ctx, ["converge"], { hostMemory: 2 ** 40 }), 0);
  // E1, libre : retiré puis recréé, le script rejoué, l'empreinte neuve.
  assert.ok(deleted(ctx, E1));
  assert.deepEqual(ran, [E1]);
  const m1 = mark(fake, E1);
  assert.ok(m1 !== null && m1 !== "unreadable" && m1.state === "prepared" && m1.fingerprint === script.fingerprint);
  // E2 tient une mission : ni retiré, ni arrêté, ni touché ; marqué à refaire (l'empreinte qu'il avait jouée gardée), plus aucune attribution.
  assert.ok(!deleted(ctx, E2) && !calls(ctx).some((c) => c.includes(`stop ${E2}`)));
  const m2 = mark(fake, E2);
  assert.ok(m2 !== null && m2 !== "unreadable");
  assert.deepEqual([m2.state, m2.fingerprint], ["redo", FP]);
  assert.equal(fake.instances.get("agent-forge")!.get(E2)!.config["user.forge.mission"], HELD);
});

// Le minuteur de l'hôte : la mission est libérée, l'exécuteur marqué est refait ; tant qu'il la tient, il ne l'est pas.
test("a marked executor is redone by the host's timer once its mission is gone, and not before", async () => {
  installScript(home, { "prepare.sh": "#!/bin/sh\n" });
  const fake = existing({ [PREPARE_KEY]: OLD }, { [E2]: { "user.forge.mission": HELD } });
  const { ctx } = project(fake, [...NO_CLONE, scriptRule(() => ({}))]);
  await cmdTeam(ctx, ["converge"], { hostMemory: 2 ** 40 });
  const cfg = loadConfig(configPath());
  const before = ctx.calls.length;
  // Toujours en mission : la file ne retire rien et ne touche pas à l'exécuteur (T-184 : elle ne prend que ce qui est marqué ET libre).
  assert.deepEqual((await redoWhenFree(ctx, cfg)).map((r) => [r.executor, r.effect]), []);
  assert.ok(!ctx.calls.slice(before).some((c) => c.includes("delete")), "no delete during a mission");
  assert.equal((mark(fake, E2) as { state: string }).state, "redo");
  // La mission est libérée : refait.
  delete fake.instances.get("agent-forge")!.get(E2)!.config["user.forge.mission"];
  const reports = await redoWhenFree(ctx, cfg);
  assert.deepEqual(reports.filter((r) => r.effect !== "unchanged").map((r) => [r.executor, r.effect]), [[E2, "redone"]]);
  const m = mark(fake, E2);
  assert.ok(m !== null && m !== "unreadable" && m.state === "prepared" && m.fingerprint !== FP);
});

test("an executor in pause or running a CI check is only marked, never removed", async () => {
  installScript(home, { "prepare.sh": "#!/bin/sh\n" });
  const ci = JSON.stringify({ repository: "web", branch: "agent/T-1.1", until: Date.now() + 3_600_000 });
  const fake = existing({ [PREPARE_KEY]: OLD }, { [E1]: { "user.forge.paused": JSON.stringify({ at: "2026-12-01T00:00:00.000Z", session: null, by: "human" }) }, [E2]: { "user.forge.ci": ci } });
  fake.instances.get("agent-forge")!.get(E1)!.status = "Stopped";
  const ctx = fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES] });
  const reports = await applyPrepareChange(ctx, loadConfig(configPath()), loadConfig(configPath()).project!, { fingerprint: "c".repeat(64), files: [] }, { create: false });
  assert.deepEqual(reports.map((r) => [r.executor, r.effect]).sort(), [[E1, "marked"], [E2, "marked"]].sort());
  assert.ok(!calls(ctx).some((c) => c.includes("delete")));
});

test("a script that failed with the same fingerprint stays failed; another fingerprint redoes it; an executor without a mark waits for the script", async () => {
  const script = installScript(home, { "prepare.sh": "#!/bin/sh\n" });
  const failed = JSON.stringify({ state: "failed", fingerprint: script.fingerprint, at: "2026-12-01T00:00:00.000Z", seconds: 3 });
  const fake = existing({}, { [E1]: { [PREPARE_KEY]: failed } });
  const ctx = fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES] });
  const cfg = loadConfig(configPath());
  const reports = await applyPrepareChange(ctx, cfg, cfg.project!, script, { create: false });
  // E1 : même empreinte, même échec attendu : intact. E2 : jamais préparé avec ce script : à refaire.
  assert.deepEqual(reports.map((r) => [r.executor, r.effect]), [[E1, "unchanged"], [E2, "redone"]]);
  assert.ok(!deleted(ctx, E1) && deleted(ctx, E2));
  const other = await applyPrepareChange(ctx, cfg, cfg.project!, { fingerprint: "d".repeat(64), files: [] }, { create: false });
  assert.deepEqual(other.find((r) => r.executor === E1)!.effect, "redone");
});

test("removing the script redoes the executors that played it, and leaves an unmarked one as it was", async () => {
  installScript(home, { "prepare.sh": "#!/bin/sh\n" });
  const fake = existing({}, { [E1]: { [PREPARE_KEY]: OLD } });
  const ctx = fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES] });
  const cfg = loadConfig(configPath());
  removePrepareScript();
  const reports = await applyPrepareChange(ctx, cfg, cfg.project!, null, { create: false });
  assert.deepEqual(reports.map((r) => [r.executor, r.effect]), [[E1, "redone"], [E2, "unchanged"]]);
  assert.ok(deleted(ctx, E1) && !deleted(ctx, E2));
});

// Non-régression : un projet sans script, sans marque, n'est ni retiré ni marqué par la convergence.
test("without a script and without marks, the converge removes and marks nothing", async () => {
  const fake = existing({});
  const { ctx } = project(fake, NO_CLONE);
  assert.equal(await cmdTeam(ctx, ["converge"], { hostMemory: 2 ** 40 }), 0);
  assert.ok(!calls(ctx).some((c) => c.includes(" delete ")));
  for (const n of [E1, E2]) assert.equal(mark(fake, n), null);
});

// ---------------------------------------------------------------- les VM : l'ordre des paquets

const KVM = process.execPath;
function vmProject(extra: Record<string, unknown>): FakeIncus {
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({
    limits: { memory: "1GiB" },
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1, kind: "vm", packages: ["g++"], ...extra } },
  }));
  const fake = FakeIncus.withRuntime({ proxy: true });
  fake.drivers = "lxc | qemu";
  fake.addProfile("agent-forge", "agent-forge-vm");
  fake.addImage("agent-forge", "agent-base-vm", { "user.forge.commit": "aaaa1111" });
  fake.addInstance("agent-forge", "agent-control", { status: "Running", config: { "user.forge.role": "control" } });
  return fake;
}

test("in a VM the packages come first, then the script, then the clones, the token and the instructions", async () => {
  installScript(home, { "prepare.sh": "#!/bin/sh\n" });
  const fake = vmProject({});
  const ctx = fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES, scriptRule(() => ({}))] });
  assert.equal(await cmdTeam(ctx, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 }), 0);
  const all = calls(ctx).filter((c) => c.includes(E1));
  const at = (part: string) => all.findIndex((c) => c.includes(part));
  const apt = at("apt-get install");
  const script = at("forge-prepare-");
  assert.ok(apt > 0 && script > apt, `apt ${apt}, script ${script}`);
  for (const part of ["claude-token", "CLAUDE.md", " clone "]) assert.ok(at(part) > script, `${part} after the script`);
});

// Non-régression : sans script, un échec des paquets garde l'issue d'avant : les consignes partent, puis l'échec remonte.
test("without a script a packages failure still pushes the instructions and then fails; with a script it stops before any secret", async () => {
  const aptFails: ExecRule = { match: "apt-get install", code: 100, stderr: "E: Unable to locate package g++\n" };
  const plain = vmProject({});
  const c1 = fakeContext({ incus: plain, rules: [...NO_CLONE, ...RULES, aptFails] });
  await assert.rejects(() => cmdTeam(c1, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 }), /installing g\+\+ failed: E: Unable to locate package g\+\+/);
  assert.ok([...plain.files.keys()].some((k) => k.includes(`/${E1}/`) && k.includes("CLAUDE.md")), "the instructions went");
  assert.equal(mark(plain, E1), null);

  installScript(home, { "prepare.sh": "#!/bin/sh\n" });
  const ran: string[] = [];
  const closed = vmProject({});
  const c2 = fakeContext({ incus: closed, rules: [...NO_CLONE, ...RULES, aptFails, scriptRule(() => ({}), ran)] });
  assert.equal(await cmdTeam(c2, ["converge"], { kvm: KVM, hostMemory: 2 ** 40 }), 1);
  assert.deepEqual(ran, [], "the script is not played over failed packages");
  assert.ok(![...closed.files.keys()].some((k) => k.includes(`/${E1}/`) && (k.includes("CLAUDE.md") || k.includes("api.json"))));
  const m = mark(closed, E1);
  assert.ok(m !== null && m !== "unreadable" && m.state === "failed");
});

// Ce que `forge project prepare send` dit avant d'agir se lit ici : une CI en cours retient l'exécuteur comme une mission.
test("prepare-read reports an executor running a CI check as busy, like a mission or a pause", async () => {
  installScript(home, { "prepare.sh": "#!/bin/sh\n" });
  const ci = JSON.stringify({ repository: "web", branch: "agent/T-1.1", until: Date.now() + 3_600_000 });
  const fake = existing({ [PREPARE_KEY]: OLD }, { [E1]: { "user.forge.ci": ci }, [E2]: { "user.forge.mission": HELD } });
  const ctx = fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES] });
  assert.equal(await cmdTeam(ctx, ["prepare-read"], {}), 0);
  const out = JSON.parse(ctx.out_lines.join("")) as { executors: { executor: string; busy: boolean }[] };
  assert.deepEqual(out.executors.map((e) => [e.executor, e.busy]), [[E1, true], [E2, true]]);
});
