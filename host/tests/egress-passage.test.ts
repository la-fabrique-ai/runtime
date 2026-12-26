// The passage of a forge in place: containers with the old direct rule go behind the proxy one by one.
// Raison 3 (machine à états : un en mission attend, un second lancement finit, le profil attend) et raison 1
// (une vérification qui échoue ne change aucune règle ; aucun chemin ne laisse une règle plus lâche).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig, type ForgeConfig } from "../src/services/config/config.ts";
import { CONTROL, executorName, ORCHESTRATOR } from "../src/services/project/project.ts";
import { desiredProfile, effectiveEgress, egressNames } from "../src/services/incus/objects.ts";
import { MISSION_KEY } from "../src/container-api/missions.ts";
import { withMissionLock } from "../src/container-api/mission-lock.ts";
import { runPassage, type PassageOptions } from "../src/services/egress/passage.ts";
import type { Reach } from "../src/services/egress/passage-reach.ts";

let home: string;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir().length <= 16 ? tmpdir() : "/tmp", "fpa-")));
  mkdirSync(join(home, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(home, ".config", "agent-forge", "claude-token"), "tok-test\n");
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_DATA_HOME;
  process.env.FORGE_HOME = home;
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

const IDS = { uid: 1000, gid: 1000 };
const cfg = (): ForgeConfig => parseConfig("/c.json", {
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 2 }, tickets: { base: "~/tickets" } },
});
const MISSION = JSON.stringify({ kind: "dev", ticket: "T-1", subtask: "T-1.1", repository: "web", branch: "agent/T-1.1", base: "origin/main" });
const NAMES = egressNames("agent-forge");
const PASS: Reach = { ok: true };

// A forge from before: the profile's card is the old direct one, and every container inherits it.
function oldForge(extra: { held?: boolean } = {}) {
  const fake = FakeIncus.withRuntime({ commit: "IMGSHA", proxy: true });
  fake.profiles.get("agent-forge")!.set("agent-forge", { name: "agent-forge", description: "", config: {}, devices: desiredProfile(cfg(), IDS, { lowLevel: true }).devices });
  const role = (name: string, r: string, config: Record<string, string> = {}) =>
    fake.addInstance("agent-forge", name, { profiles: ["agent-forge"], config: { "user.forge.role": r, ...config } });
  role(executorName(1), "executor", extra.held ? { [MISSION_KEY]: MISSION } : {});
  role(executorName(2), "executor");
  role(ORCHESTRATOR, "orchestrator");
  role(CONTROL, "control");
  return fake;
}
const nicOf = (fake: FakeIncus, name: string) => fake.expandedDevices("agent-forge", name).eth0!;
const behind = (fake: FakeIncus, name: string) => effectiveEgress(fake.expandedDevices("agent-forge", name), NAMES) === "strict";
const profileCard = (fake: FakeIncus) => fake.profiles.get("agent-forge")!.get("agent-forge")!.devices.eth0!["security.acls"];

const calm: PassageOptions = {
  verify: async () => PASS, pilotMoment: async () => "rest", preparationOpen: async () => false, lockWaitMs: 50, pauseMs: 0,
};
const run = (fake: FakeIncus, opts: PassageOptions = calm, rules: ExecRule[] = []) => {
  const ctx = fakeContext({ incus: fake, rules });
  return { ctx, done: runPassage(ctx, cfg(), IDS, opts) };
};

test("a container on a mission is not moved until its mission ends; a second run finishes, and the profile changes last", async () => {
  const fake = oldForge({ held: true });
  const first = run(fake);
  const r1 = await first.done;
  assert.equal(behind(fake, executorName(2)), true);
  assert.equal(behind(fake, ORCHESTRATOR), true);
  assert.equal(behind(fake, CONTROL), true);
  assert.equal(behind(fake, executorName(1)), false, "the mission's container keeps its rule");
  assert.deepEqual(r1.left.map((l) => l.name), [executorName(1)]);
  assert.match(first.ctx.out_lines.join("\n"), /run forge update again/i);
  // The profile still gives the old card: the executor inherits it, and a change would switch it at once.
  assert.equal(profileCard(fake), "forge-egress");
  assert.equal(fake.instances.get("agent-forge")!.get(executorName(1))!.status, "Running");

  // The mission ends; the same command finishes.
  delete fake.instances.get("agent-forge")!.get(executorName(1))!.config[MISSION_KEY];
  const r2 = await run(fake).done;
  assert.deepEqual(r2.left, []);
  assert.equal(behind(fake, executorName(1)), true);
  assert.equal(profileCard(fake), NAMES.strictAcl);
});

test("a container already behind the proxy whose settings cannot be written is passed, with a warning, not left", async () => {
  const fake = oldForge();
  const { ctx, done } = run(fake, calm, [{ match: `${executorName(1)}/etc/forge/maven-settings.xml`, code: 1, stderr: "disk full" }]);
  const r = await done;
  assert.equal(behind(fake, executorName(1)), true);
  assert.ok(r.passed.includes(executorName(1)));
  assert.deepEqual(r.left, []);
  assert.match(ctx.err_lines.join("\n"), /behind the proxy but its proxy settings could not be written/);
});

test("a container that was running runs again after the change, and one that was stopped stays stopped", async () => {
  const fake = oldForge();
  fake.instances.get("agent-forge")!.get(executorName(2))!.status = "Stopped";
  await run(fake).done;
  assert.equal(fake.instances.get("agent-forge")!.get(executorName(1))!.status, "Running");
  assert.equal(fake.instances.get("agent-forge")!.get(executorName(2))!.status, "Stopped");
  assert.equal(behind(fake, executorName(2)), true);
});

test("a check that fails changes nothing for that kind, says which name failed, and the other kinds go on", async () => {
  const fake = oldForge();
  const verify: PassageOptions["verify"] = async (_c, _p, needs) =>
    needs.some((n) => n.host === "api.anthropic.com") ? { ok: false, failures: [{ name: "api.anthropic.com", what: "refused by the proxy (403)", cause: "domain" }] } : PASS;
  const { ctx, done } = run(fake, { ...calm, verify });
  const r = await done;
  assert.equal(behind(fake, executorName(1)), false);
  assert.equal(behind(fake, executorName(2)), false);
  assert.equal(behind(fake, CONTROL), false);
  assert.equal(behind(fake, ORCHESTRATOR), true, "the orchestrator needs only the Studio: its check passes");
  assert.deepEqual(r.left.map((l) => l.name).sort(), [CONTROL, executorName(1), executorName(2)].sort());
  assert.match(ctx.out_lines.join("\n"), /api\.anthropic\.com: refused by the proxy/);
  assert.match(ctx.out_lines.join("\n"), /egress\.allowlist/);
  assert.equal(profileCard(fake), "forge-egress");
  // Nothing was stopped for a container whose check failed.
  assert.equal(ctx.calls.some((c) => c.join(" ").includes(`stop ${executorName(1)}`)), false);
});

test("a probe that cannot be launched is a failed check: nothing changes, and no probe is left", async () => {
  const fake = oldForge();
  const { ctx, done } = run(fake, { pilotMoment: calm.pilotMoment, preparationOpen: calm.preparationOpen, lockWaitMs: 50, pauseMs: 0 },
    [{ match: "launch agent-base forge-probe", code: 1, stderr: "no memory" }]);
  const r = await done;
  for (const n of [executorName(1), executorName(2), ORCHESTRATOR, CONTROL]) assert.equal(behind(fake, n), false, n);
  assert.equal(r.passed.length, 0);
  assert.match(ctx.out_lines.join("\n"), /the probe could not be launched/);
  assert.equal(fake.instances.get("agent-forge")!.has("forge-probe"), false);
});

test("a proxy that does not answer is a failed check", async () => {
  const fake = oldForge();
  const probe = '{"step":"address","ok":true}\n{"step":"proxy","ok":false,"why":"refused","what":"ECONNREFUSED"}\n{"step":"done"}';
  const { ctx, done } = run(fake, { pilotMoment: calm.pilotMoment, preparationOpen: calm.preparationOpen, lockWaitMs: 50, pauseMs: 0 },
    [{ match: "forge-probe -- node -e", stdout: `${probe}\n` }]);
  await done;
  for (const n of [executorName(1), ORCHESTRATOR, CONTROL]) assert.equal(behind(fake, n), false, n);
  assert.match(ctx.out_lines.join("\n"), /the proxy: ECONNREFUSED/);
  assert.equal(fake.instances.get("agent-forge")!.has("forge-probe"), false, "the probe is removed whatever it said");
});

test("the orchestrator is not changed while a mission change is in progress; the command run again finishes", async () => {
  const fake = oldForge();
  let result: Awaited<ReturnType<typeof runPassage>> | undefined;
  await withMissionLock(async () => { result = await run(fake).done; });
  assert.equal(behind(fake, ORCHESTRATOR), false);
  assert.equal(behind(fake, executorName(1)), false, "executors take the same lock");
  assert.ok(result!.left.some((l) => l.name === ORCHESTRATOR));
  await run(fake).done;
  assert.equal(behind(fake, ORCHESTRATOR), true);
});

for (const [why, opts] of [
  ["the Pilot is at work", { pilotMoment: async () => "working" as const }],
  ["the Pilot is in a conversation", { pilotMoment: async () => "talking" as const }],
  ["a preparation turn is open", { preparationOpen: async () => true }],
  ["the tickets in preparation cannot be read", { preparationOpen: async () => { throw new Error("down"); } }],
] as [string, PassageOptions][]) {
  test(`the control container is not changed while ${why}, and the Pilot's container keeps running`, async () => {
    const fake = oldForge();
    const r = await run(fake, { ...calm, ...opts }).done;
    assert.equal(behind(fake, CONTROL), false);
    assert.equal(fake.instances.get("agent-forge")!.get(CONTROL)!.status, "Running");
    assert.equal(behind(fake, ORCHESTRATOR), true, "the others are not held back");
    assert.ok(r.left.some((l) => l.name === CONTROL && /moment/.test(l.reason)));
    assert.equal(profileCard(fake), "forge-egress");
    // The moment comes: the command run again finishes.
    await run(fake).done;
    assert.equal(behind(fake, CONTROL), true);
    assert.equal(profileCard(fake), NAMES.strictAcl);
  });
}

test("the control container goes after the orchestrator and the executors", async () => {
  const fake = oldForge();
  const { ctx, done } = run(fake);
  await done;
  const order = ctx.out_lines.filter((l) => l.startsWith("passed:")).map((l) => l.split(" ")[1]);
  assert.deepEqual(order, [executorName(1), executorName(2), ORCHESTRATOR, CONTROL]);
});

test("what the command says before: what restarts and what it costs; nothing is said when there is nothing to move", async () => {
  const fake = oldForge();
  const { ctx, done } = run(fake);
  await done;
  const said = ctx.out_lines.join("\n");
  assert.match(said, new RegExp(`${ORCHESTRATOR} restarts`));
  assert.match(said, /conversation ends/);
  const again = run(fake);
  await again.done;
  assert.deepEqual(again.ctx.out_lines, []);
});

test("the preview is removed when it does not run, and left when it runs", async () => {
  const fake = oldForge();
  fake.addInstance("agent-forge", "agent-preview", { profiles: ["agent-forge"], status: "Stopped", config: { "user.forge.role": "preview" } });
  await run(fake).done;
  assert.equal(fake.instances.get("agent-forge")!.has("agent-preview"), false);
  fake.addInstance("agent-forge", "agent-preview", { profiles: ["agent-forge"], config: { "user.forge.role": "preview" } });
  fake.profiles.get("agent-forge")!.get("agent-forge")!.devices = desiredProfile(cfg(), IDS, { lowLevel: true }).devices;
  const r = await run(fake).done;
  assert.ok(r.left.some((l) => l.name === "agent-preview"));
  assert.ok(fake.instances.get("agent-forge")!.has("agent-preview"));
});

test("a container whose eth0 is neither rule is left as it is and named", async () => {
  const fake = oldForge();
  fake.addInstance("agent-forge", "agent-odd", { profiles: ["agent-forge"], devices: { eth0: { type: "nic", network: "forgebr0", "security.acls": "mine" } }, config: { "user.forge.role": "executor" } });
  const r = await run(fake).done;
  assert.ok(r.left.some((l) => l.name === "agent-odd" && /neither/.test(l.reason)));
  assert.equal(nicOf(fake, "agent-odd")["security.acls"], "mine");
});

test("the profile's card is the proxy's rule on a forge with nothing to move", async () => {
  const fake = FakeIncus.withRuntime({ proxy: true });
  fake.profiles.get("agent-forge")!.set("agent-forge", { name: "agent-forge", description: "", config: {}, devices: desiredProfile(cfg(), IDS, { lowLevel: true }).devices });
  await run(fake).done;
  assert.equal(profileCard(fake), NAMES.strictAcl);
});

test("the instance a failed image build keeps is neither passed nor left, and does not hold the profile's old card", async () => {
  const fake = oldForge();
  fake.addInstance("agent-forge", "forge-image-build", {
    profiles: ["agent-forge"], config: {},
    devices: { eth0: { ...nicOf(fake, executorName(1)), "security.acls": "forge-egress" } },
  });
  const r = await run(fake).done;
  assert.deepEqual(r.left, []);
  assert.deepEqual(r.remaining, []);
  assert.equal(behind(fake, "forge-image-build"), false, "it has its own card, forge does not touch it");
  assert.equal(profileCard(fake), NAMES.strictAcl);
});
