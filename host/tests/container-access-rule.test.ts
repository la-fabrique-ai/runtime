// Tout container d'un projet n'a qu'une règle d'accès, la sienne : le proxy sur son port et le DHCP.
// Les frontières : la règle elle-même, chaque genre de container lancé avec elle quel que soit le réglage de la
// liste, la VM qui garde la sienne, et l'unité de l'orchestrateur qui porte les variables du proxy.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig, type ForgeConfig } from "../src/services/config/config.ts";
import { CONTROL, executorName, ORCHESTRATOR, projectMembers } from "../src/services/project/project.ts";
import { ensureOrchestrator, orchestratorUnit, provisionControl, provisionExecutor } from "../src/services/project/provision.ts";
import { desiredStrictAcl, desiredVmAcl, desiredVmProfile, VM_ACL } from "../src/services/incus/objects.ts";
import { proxyPlan } from "../../shared/src/system/ipv4.ts";
import { loadConfig } from "../src/services/config/config.ts";

const REPO = join(import.meta.dirname, "..", "..");
let home: string;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir().length <= 16 ? tmpdir() : "/tmp", "far-")));
  mkdirSync(join(home, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(home, ".config", "agent-forge", "claude-token"), "tok-test\n");
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_DATA_HOME;
  process.env.FORGE_HOME = home;
  process.env.FORGE_REPO_DIR = REPO;
  process.env.FORGE_WORKSPACES = join(home, "workspaces");
  process.env.FORGE_MIRRORS = join(home, "mirrors");
  process.env.FORGE_API_RUNTIME = "/run/user/1000/forge-api";
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const k of ["FORGE_HOME", "FORGE_REPO_DIR", "FORGE_WORKSPACES", "FORGE_MIRRORS", "FORGE_API_RUNTIME"]) delete process.env[k];
});

const IDENTITY: ExecRule[] = [
  { match: "git config --global --includes user.name", stdout: "Host User\n" },
  { match: "git config --global --includes user.email", stdout: "host@example.com\n" },
];
const NO_CLONE: ExecRule[] = [{ match: "-- test -d /workspace/", code: 1 }, { match: "remote get-url team", code: 2 }];
const NO_OLD_ADAPTER: ExecRule = { match: "test -d /var/lib/forge-orch/adapter", code: 1 };

const config = (strict: boolean): ForgeConfig =>
  parseConfig("/c.json", {
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1, strict }, tickets: { base: "~/tickets" } },
  });
const member = (cfg: ForgeConfig, name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;
const flat = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" "));

function setup(rules: ExecRule[] = []) {
  const fake = FakeIncus.withRuntime({ commit: "IMGSHA", proxy: true });
  const ctx = fakeContext({ incus: fake, rules: [...rules, ...IDENTITY, ...NO_CLONE, NO_OLD_ADAPTER, { match: "getent passwd forge-orch", code: 2 }] });
  return { fake, ctx };
}

// Raison 1 : ce qu'un container peut joindre, c'est la règle qui le dit.
test("the rule of a container lets through the proxy's port and DHCP, nothing else", () => {
  const plan = proxyPlan("10.77.0.1/24", 0);
  const acl = desiredStrictAcl(plan);
  assert.deepEqual(acl.ingress, []);
  assert.deepEqual(acl.egress.map((r) => [r.action, r.protocol, r.destination, r.destination_port]), [
    ["allow", "tcp", plan.proxyAddress, "3128"],
    ["allow", "udp", plan.bridgeAddress, "67"],
  ]);
});

// Raison 1 : une voie d'entrée par genre de container, et aucune valeur du réglage n'en ouvre une autre.
for (const strict of [true, false]) {
  test(`every kind of container is launched on its own rule, with executors.strict ${strict}`, async () => {
    const cfg = config(strict);
    const { ctx } = setup();
    await provisionExecutor(ctx, cfg, member(cfg, executorName(1)));
    await provisionControl(ctx, cfg, member(cfg, CONTROL));
    assert.equal(await ensureOrchestrator(ctx, cfg), "created");
    const launches = flat(ctx).filter((c) => / launch agent-base /.test(c));
    assert.equal(launches.length, 3, launches.join("\n"));
    for (const launch of launches) {
      for (const part of ["-d eth0,security.acls=forge-egress-strict", "-d eth0,security.acls.default.egress.action=reject",
        "-d eth0,security.acls.default.ingress.action=reject"]) {
        assert.ok(launch.includes(part), `${part}\n${launch}`);
      }
      assert.ok(!/security\.acls=forge-egress(\s|$|,)/.test(launch), launch);
    }
  });
}

// Raison 1 : un projet sans proxy ne lance aucun container (rien ne se lance avec une sortie ouverte).
test("without the proxy or its rule, no container is launched", async () => {
  const cfg = config(false);
  for (const gone of ["forge-proxy", "forge-egress-strict"]) {
    const { fake, ctx } = setup();
    if (gone === "forge-proxy") fake.instances.get("agent-forge")!.delete("forge-proxy");
    else fake.acls.delete(gone);
    await assert.rejects(provisionExecutor(ctx, cfg, member(cfg, executorName(1))), /forge setup/);
    await assert.rejects(provisionControl(ctx, cfg, member(cfg, CONTROL)), /forge setup/);
    await assert.rejects(ensureOrchestrator(ctx, cfg), /forge setup/);
    assert.ok(!flat(ctx).some((c) => / (launch|init) /.test(c)), flat(ctx).join("\n"));
  }
});

// Raison 1 : la VM garde sa règle (autre brief) : ni la règle des containers, ni leurs variables.
test("the VM executor keeps its own rule", () => {
  const cfg = loadConfig(join(home, "none.json"));
  const nic = desiredVmProfile(cfg, { uid: 1000, gid: 1000 }).devices.eth0;
  assert.equal(nic["security.acls"], VM_ACL);
  assert.ok(desiredVmAcl("10.77.0.1").egress.some((r) => r.action === "allow" && r.destination_port === "7070"));
});

// Raison 2 : l'unité de l'orchestrateur est lue par systemd, qui ne voit pas les variables de l'instance.
test("the orchestrator's unit carries the proxy variables, Node's switch included, once the container is behind the proxy", async () => {
  const cfg = config(true);
  const { fake, ctx } = setup();
  await ensureOrchestrator(ctx, cfg);
  const unit = fake.files.get(`agent-forge/${ORCHESTRATOR}/etc/systemd/system/forge-orchestrator.service`)!.content.split("\n");
  assert.ok(unit.includes('Environment="HTTPS_PROXY=http://10.77.0.2:3128"'), unit.join("\n"));
  assert.ok(unit.includes('Environment="NODE_USE_ENV_PROXY=1"'), unit.join("\n"));
  // The unit is the service's own: nothing of an agent's tools in it.
  assert.ok(!unit.some((l) => /MAVEN|GRADLE|docker/i.test(l)));
});

test("an orchestrator still on the old direct rule gets no proxy variable: it could not reach the proxy", async () => {
  const cfg = config(true);
  const { fake, ctx } = setup();
  fake.addInstance("agent-forge", ORCHESTRATOR, {
    status: "Running", profiles: ["agent-forge"], config: { "user.forge.role": "orchestrator", "limits.memory": "1GiB" },
    devices: { tickets: { type: "disk", source: join(home, "tickets"), path: "/var/lib/forge-orch/tickets" } },
  });
  await ensureOrchestrator(ctx, cfg);
  const unit = fake.files.get(`agent-forge/${ORCHESTRATOR}/etc/systemd/system/forge-orchestrator.service`)!.content;
  assert.ok(!unit.includes("Environment="), unit);
  assert.ok(orchestratorUnit(cfg.project!.tickets, { HTTPS_PROXY: "http://x:1" }).includes('Environment="HTTPS_PROXY=http://x:1"'));
});

// Raison 1 : le script que l'agent lance sur ses propres fichiers ne casse pas ce qu'un agent y a mis, ne suit pas un
// lien (il le remplace) et dit ce qu'il refuse.
test("the script of the agent's own files leaves a foreign file as it is, replaces a link, and says what it refused", async () => {
  const { AGENT_PROXY_SCRIPT } = await import("../src/services/egress/strict.ts");
  const { spawnSync } = await import("node:child_process");
  const { lstatSync, readFileSync, symlinkSync } = await import("node:fs");
  const h = join(home, "agent");
  mkdirSync(join(h, ".docker"), { recursive: true });
  writeFileSync(join(h, ".docker", "config.json"), "[1, 2]");
  mkdirSync(join(h, ".gradle"), { recursive: true });
  const target = join(home, "elsewhere");
  writeFileSync(target, "untouched");
  symlinkSync(target, join(h, ".gradle", "gradle.properties"));
  const r = spawnSync(process.execPath, ["-e", AGENT_PROXY_SCRIPT, "http://10.77.0.2:3128", "10.77.0.2", "3128"],
    { env: { ...process.env, HOME: h }, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /docker: not a JSON object/);
  assert.equal(readFileSync(join(h, ".docker", "config.json"), "utf8"), "[1, 2]");
  assert.equal(readFileSync(target, "utf8"), "untouched");
  assert.ok(lstatSync(join(h, ".gradle", "gradle.properties")).isFile());
  assert.match(readFileSync(join(h, ".gradle", "gradle.properties"), "utf8"), /systemProp\.https\.proxyHost=10\.77\.0\.2/);
});
