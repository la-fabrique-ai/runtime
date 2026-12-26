// La migration d'un hôte installé (T-75.4) : l'orchestrateur quitte le contrôle pour son conteneur. Une machine à états
// et un geste qui ne doit rien perdre : chaque étape qui échoue remet l'hôte dans son état d'avant (le contrôle et ses
// montages, l'ancien service relancé, aucun conteneur ni fichier de socket de l'hôte), la base des tickets intacte.
import { test, beforeEach, afterEach } from "node:test";
import { createServer, type Server } from "node:net";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig, type ForgeConfig } from "../src/services/config/config.ts";
import { CONTROL, ORCHESTRATOR } from "../src/services/project/project.ts";
import { convergeOrchestrator, dropLegacyOrchestrator, MIGRATION_KEY, migrateOrchestrator, probeTiming, TICKETS_MOUNT } from "../src/services/project/provision.ts";

import { ensureSocketDir, humanSocketPath, pilotSocketPath } from "../src/container-api/orchestrator-access.ts";

const REPO = join(import.meta.dirname, "..", "..");
let home: string;
const servers: Server[] = [];
const timers: NodeJS.Timeout[] = [];
// The new orchestrator answering on the host's pilot socket (what the proxy device would carry). The host removes
// the socket files when it undoes a migration, as the proxy device's removal does: the stand-in binds again when the
// file is gone, as the proxy does at the next attempt.
function answerOnPilotSocket(reply: string | null, humanReply: string | null = '{"ok":false,"error":"unknown verb"}'): void {
  ensureSocketDir();
  for (const [path, answer] of [[pilotSocketPath, reply], [humanSocketPath, humanReply]] as const) serveOn(path, answer);
}
function serveOn(pathOf: () => string, reply: string | null): void {
  const bind = () => {
    const sv = createServer((c) => {
      c.on("error", () => {});
      c.on("data", () => { if (reply === null) c.destroy(); else c.end(`${reply}\n`); });
    });
    servers.push(sv);
    sv.on("error", () => {});
    sv.listen(pathOf());
  };
  bind();
  timers.push(setInterval(() => { if (!existsSync(pathOf())) bind(); }, 2));
}
// A Unix socket path holds 107 bytes: the orchestrator's sockets live under the
// home, so a long TMPDIR (macOS, a mission folder) falls back to /tmp.
function shortTmp(): string {
  const t = tmpdir();
  return t.length <= 16 ? t : "/tmp";
}
beforeEach(() => {
  Object.assign(probeTiming, { attempts: 3, delayMs: 20, askMs: 300 });
  home = realpathSync(mkdtempSync(join(shortTmp(), "fm-")));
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
  for (const t of timers.splice(0)) clearInterval(t);
  for (const sv of servers.splice(0)) sv.close();
  rmSync(home, { recursive: true, force: true });
  for (const k of ["FORGE_HOME", "FORGE_REPO_DIR", "FORGE_WORKSPACES", "FORGE_MIRRORS", "FORGE_API_RUNTIME"]) delete process.env[k];
});

const cfg = (): ForgeConfig => parseConfig("/c.json", {
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/tickets" } },
});
const flat = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" "));
const socketDir = () => join(home, ".local", "share", "agent-forge", "orchestrator-run", "agent-forge");
const ON_CONTROL = `exec ${CONTROL} -- `;
const ON_ORCH = `exec ${ORCHESTRATOR} -- `;
const REMOVE_OLD = `${ON_CONTROL}${["rm", "-rf"].join(" ")} --one-file-system`;

// The state of a host of before T-75: the orchestrator, its base, its state, its briefs and its API channel in the control.
const BASE = () => join(home, "tickets");
const LEGACY_DEVICES = (): Record<string, Record<string, string>> => ({
  workspace: { type: "disk", source: join(home, "workspaces", CONTROL), path: "/workspace" },
  tickets: { type: "disk", source: BASE(), path: TICKETS_MOUNT },
  "orch-state": { type: "disk", source: join(home, ".local", "share", "agent-forge", "orchestrator", "agent-forge"), path: "/var/lib/forge-orch/state" },
  "briefs-orch": { type: "disk", source: join(home, ".local", "share", "agent-forge", "briefs"), path: "/var/lib/forge-orch/briefs", readonly: "true" },
  "forge-api": { type: "proxy", bind: "instance", listen: "unix:/var/lib/forge/api.sock", connect: "unix:/run/user/1000/forge-api/agent-control.sock", uid: "1002", gid: "1002", mode: "0600" },
});
const ACTIVE = (who: string): ExecRule => ({ match: `${who}systemctl is-active forge-orchestrator`, stdout: "active\n" });
const QUIET: ExecRule[] = [
  { match: "git config --global --includes user.name", stdout: "Host User\n" },
  { match: "git config --global --includes user.email", stdout: "host@example.com\n" },
  ACTIVE(ON_CONTROL), ACTIVE(ON_ORCH), { match: "test -d /var/lib/forge-orch/adapter", code: 1 },
];

function legacyHost(rules: ExecRule[] = [], devices = LEGACY_DEVICES(), answer: string | null = '{"ok":true,"tickets":[],"problems":[]}',
  humanAnswer: string | null = '{"ok":false,"error":"unknown verb"}') {
  answerOnPilotSocket(answer, humanAnswer);
  const fake = FakeIncus.withRuntime({ commit: "IMGSHA", proxy: true });
  fake.addInstance("agent-forge", CONTROL, {
    status: "Running", profiles: ["agent-forge"], config: { "user.forge.role": "control" }, devices,
  });
  mkdirSync(BASE(), { recursive: true });
  writeFileSync(join(BASE(), "T-1.md"), "# T-1\nthe first ticket\n");
  writeFileSync(join(BASE(), "T-2.md"), "# T-2\nthe second ticket\n");
  utimesSync(join(BASE(), "T-1.md"), 1_700_000_000, 1_700_000_000);
  return { fake, ctx: fakeContext({ incus: fake, rules: [...rules, ...QUIET] }) };
}

const instance = (fake: FakeIncus, name: string) => fake.instances.get("agent-forge")!.get(name);
// What the host holds of the tickets: every file, its bytes and its date.
const baseState = () => Object.fromEntries(readdirSync(BASE()).map((f) => [f, [readFileSync(join(BASE(), f), "utf8"), statSync(join(BASE(), f)).mtimeMs]]));

// A step that fails puts the host back as it was: nothing of the new container is left, the control mounts what it did,
// the old service runs again if it ran, the tickets are the same files with the same dates.
function assertBack(fake: FakeIncus, ctx: ReturnType<typeof fakeContext>, before: { devices: unknown; base: unknown }, serviceStopped: boolean) {
  assert.equal(instance(fake, ORCHESTRATOR), undefined, "no container of the orchestrator is left");
  assert.equal(existsSync(join(socketDir(), "human.sock")) || existsSync(join(socketDir(), "pilot.sock")), false);
  assert.deepEqual(instance(fake, CONTROL)!.devices, before.devices, "the control mounts what it mounted");
  assert.deepEqual(baseState(), before.base, "no ticket lost or rewritten");
  const calls = flat(ctx);
  const stop = calls.findIndex((c) => c.endsWith(`${ON_CONTROL}systemctl stop forge-orchestrator`));
  const start = calls.findLastIndex((c) => c.endsWith(`${ON_CONTROL}systemctl start forge-orchestrator`));
  if (serviceStopped) assert.ok(start > stop && stop >= 0, `the old service runs again\n${calls.join("\n")}`);
  else assert.equal(stop, -1, "the old service was never stopped");
  assert.ok(!calls.some((c) => c.includes(REMOVE_OLD) || c.includes("userdel")), "nothing of the control's old orchestrator is removed");
}

const FAILING: { step: string; rule: ExecRule; stopped: boolean }[] = [
  { step: "create", rule: { match: "-c user.forge.role=orchestrator", code: 1, stderr: "launch refused" }, stopped: false },
  { step: "create", rule: { match: `${ON_ORCH}which setfacl`, code: 1 }, stopped: false },
  { step: "stop-old", rule: { match: `${ON_CONTROL}systemctl stop forge-orchestrator`, code: 1, stderr: "stop refused" }, stopped: true },
  { step: "move-base", rule: { match: "config device remove agent-control tickets", code: 1, stderr: "unmount refused" }, stopped: true },
  { step: "move-base", rule: { match: "config device remove agent-control orch-state", code: 1, stderr: "unmount refused" }, stopped: true },
  { step: "move-base", rule: { match: `config device add ${ORCHESTRATOR} tickets`, code: 1, stderr: "mount refused" }, stopped: true },
  { step: "move-base", rule: { match: `config device add ${ORCHESTRATOR} orch-state`, code: 1, stderr: "mount refused" }, stopped: true },
  { step: "start-new", rule: { match: `${ON_ORCH}systemctl restart forge-orchestrator`, code: 1, stderr: "restart refused" }, stopped: true },
  { step: "start-new", rule: { match: `config device add ${ORCHESTRATOR} orch-pilot`, code: 1, stderr: "socket refused" }, stopped: true },
  { step: "start-new", rule: { match: `${ON_ORCH}systemctl is-active forge-orchestrator`, stdout: "failed\n", code: 3 }, stopped: true },
];
for (const { step, rule, stopped } of FAILING) {
  test(`migration: a failure at "${step}" (${rule.match.slice(-40)}) puts the host back as it was, the old service running, the tickets untouched`, async () => {
    const { fake, ctx } = legacyHost([rule]);
    const before = { devices: structuredClone(instance(fake, CONTROL)!.devices), base: baseState() };
    const result = await migrateOrchestrator(ctx, cfg());
    assert.equal(result.status, "rolled-back");
    assert.equal((result as { step: string }).step, step);
    assertBack(fake, ctx, before, stopped);
    assert.ok(ctx.err_lines.some((l) => l.includes("was undone")), ctx.err_lines.join("\n"));
  });
}

// The point of no return: the service is active but its socket does not answer a real read (it died after start,
// or cannot read the base under the new idmap). The migration is undone: the old service runs, the base is intact.
for (const [what, answer] of [["closes the connection", null], ["answers a refusal", '{"ok":false,"error":"base unreadable"}']] as const) {
  test(`migration: an active service whose socket ${what} is not sealed: the host goes back, the old service runs`, async () => {
    const { fake, ctx } = legacyHost([], LEGACY_DEVICES(), answer);
    const before = { devices: structuredClone(instance(fake, CONTROL)!.devices), base: baseState() };
    const result = await migrateOrchestrator(ctx, cfg());
    assert.equal(result.status, "rolled-back");
    assert.equal((result as { step: string }).step, "start-new");
    assertBack(fake, ctx, before, true);
  });
}

// human.sock carries every human gesture: a silent one (a broken orch-human device, a wrong path) is not sealed in.
for (const [what, answer] of [["closes the connection", null], ["answers something that is not JSON", "nope"]] as const) {
  test(`migration: the Pilot socket answers but human.sock ${what}: the host goes back, the old service runs`, async () => {
    const { fake, ctx } = legacyHost([], LEGACY_DEVICES(), undefined, answer);
    const before = { devices: structuredClone(instance(fake, CONTROL)!.devices), base: baseState() };
    const result = await migrateOrchestrator(ctx, cfg());
    assert.equal(result.status, "rolled-back");
    assert.equal((result as { step: string }).step, "start-new");
    assert.match((result as { reason: string }).reason, /human\.sock/);
    assertBack(fake, ctx, before, true);
  });
}

test("migration: a ticket rewritten while the base moves refuses the migration and undoes it", async () => {
  const { fake, ctx } = legacyHost();
  const before = { devices: structuredClone(instance(fake, CONTROL)!.devices), base: baseState() };
  // The base is read before and after the move: the ACL step is where something else could write.
  const touching = {
    ...ctx, exec: async (argv: string[], o?: Parameters<typeof ctx.exec>[1]) => {
      if (argv.join(" ").includes("setfacl")) writeFileSync(join(BASE(), "T-2.md"), "# T-2\nrewritten\n");
      return ctx.exec(argv, o);
    },
  };
  const result = await migrateOrchestrator(touching, cfg());
  assert.equal(result.status, "rolled-back");
  assert.match((result as { reason: string }).reason, /ticket base changed/);
  assert.equal(instance(fake, ORCHESTRATOR), undefined);
  assert.deepEqual(instance(fake, CONTROL)!.devices, before.devices);
});

test("migration: a ticket the old service writes while the container is created does not refuse the migration", async () => {
  const { fake, ctx } = legacyHost();
  // The old service still runs during the create step: it writes a ticket there.
  const writing = {
    ...ctx, exec: async (argv: string[], o?: Parameters<typeof ctx.exec>[1]) => {
      if (argv.join(" ").includes("-c user.forge.role=orchestrator")) writeFileSync(join(BASE(), "T-2.md"), "# T-2\nwritten by the old service\n");
      return ctx.exec(argv, o);
    },
  };
  const result = await migrateOrchestrator(writing, cfg());
  assert.equal(result.status, "migrated", JSON.stringify(result));
  assert.equal(readFileSync(join(BASE(), "T-2.md"), "utf8"), "# T-2\nwritten by the old service\n");
});

test("migration: a base mounted in the control from another folder than project.tickets.base is refused before anything is created", async () => {
  const devices = LEGACY_DEVICES();
  devices.tickets.source = join(home, "elsewhere");
  mkdirSync(devices.tickets.source);
  const { fake, ctx } = legacyHost([], devices);
  const result = await migrateOrchestrator(ctx, cfg());
  assert.equal(result.status, "rolled-back");
  assert.equal((result as { step: string }).step, "check");
  assert.equal(instance(fake, ORCHESTRATOR), undefined);
  assert.ok(!flat(ctx).some((c) => c.includes(" launch ") || c.includes("systemctl stop")), flat(ctx).join("\n"));
});

test("migration: the host of before moves to the container: base, state and briefs follow, the old service is stopped before the mounts move, the control is cleaned last", async () => {
  const { fake, ctx } = legacyHost();
  const before = baseState();
  assert.equal(await convergeOrchestrator(ctx, cfg()), "migrated");
  const orch = instance(fake, ORCHESTRATOR)!;
  assert.equal(orch.config["user.forge.provisioning"], undefined, "provisioned: the marker is gone");
  assert.equal(orch.config[MIGRATION_KEY], undefined);
  assert.deepEqual(orch.devices.tickets, { type: "disk", source: BASE(), path: TICKETS_MOUNT });
  assert.ok(orch.devices["orch-state"] && orch.devices["briefs-orch"] && orch.devices["orch-human"] && orch.devices["orch-pilot"]);
  // The control keeps the workspace only: no base, state, briefs of the old orchestrator, no API channel.
  assert.deepEqual(Object.keys(instance(fake, CONTROL)!.devices), ["workspace"]);
  assert.deepEqual(baseState(), before, "no ticket lost or rewritten");

  const calls = flat(ctx);
  const at = (needle: string) => calls.findIndex((c) => c.includes(needle));
  const launch = at(" launch ");
  const stop = at(`${ON_CONTROL}systemctl stop forge-orchestrator`);
  const unmount = at("config device remove agent-control tickets");
  const mount = at(`config device add ${ORCHESTRATOR} tickets`);
  const start = at(`${ON_ORCH}systemctl restart forge-orchestrator`);
  const cleanup = at(REMOVE_OLD);
  const apiChannel = at("config device remove agent-control forge-api");
  assert.ok(launch >= 0 && launch < stop && stop < unmount && unmount < mount && mount < start && start < cleanup && cleanup < apiChannel, calls.join("\n"));
  assert.ok(at(`${ON_CONTROL}userdel forge-orch`) > cleanup);
});

test("migration: a host already migrated is not migrated again: nothing is created, stopped or unmounted", async () => {
  const { fake, ctx } = legacyHost();
  await convergeOrchestrator(ctx, cfg());
  const again = fakeContext({ incus: fake, rules: QUIET });
  assert.equal(await convergeOrchestrator(again, cfg()), "updated");
  const calls = flat(again);
  assert.ok(!calls.some((c) => c.includes(" launch ") || c.includes("systemctl stop") || c.includes("config device remove") || c.includes("userdel")), calls.join("\n"));
});

test("migration: a control without the old orchestrator (a fresh install) is just converged, no migration", async () => {
  const { ctx } = legacyHost([], { workspace: LEGACY_DEVICES().workspace });
  assert.equal(await convergeOrchestrator(ctx, cfg()), "updated");
  assert.ok(!flat(ctx).some((c) => c.includes("systemctl stop") || c.includes("userdel")));
});

test("migration: a failed migration is tried again at the next converge, and then goes through", async () => {
  const { fake, ctx } = legacyHost([{ match: `${ON_ORCH}systemctl restart forge-orchestrator`, code: 1 }]);
  assert.equal(await convergeOrchestrator(ctx, cfg()), "legacy");
  assert.equal(instance(fake, ORCHESTRATOR), undefined);
  const next = fakeContext({ incus: fake, rules: QUIET });
  assert.equal(await convergeOrchestrator(next, cfg()), "migrated");
  assert.equal(instance(fake, ORCHESTRATOR)!.config["user.forge.provisioning"], undefined);
});

test("migration: a converge killed after the mounts left leaves a record: the next converge puts them back and migrates again", async () => {
  const { fake, ctx } = legacyHost();
  const legacy = LEGACY_DEVICES();
  const snapshot = { devices: { tickets: legacy.tickets, "orch-state": legacy["orch-state"], "briefs-orch": legacy["briefs-orch"] }, wasActive: true };
  // What the kill leaves: the container marked and carrying the record, its first mount, the control without the three.
  fake.addInstance("agent-forge", ORCHESTRATOR, {
    status: "Running", profiles: ["agent-forge"],
    config: { "user.forge.role": "orchestrator", "user.forge.provisioning": ORCHESTRATOR, [MIGRATION_KEY]: JSON.stringify(snapshot) },
    devices: { tickets: legacy.tickets },
  });
  for (const d of Object.keys(snapshot.devices)) delete instance(fake, CONTROL)!.devices[d];
  // Without a legacy mount left the control no longer looks like an old one, so the marked container is the half-provisioned one:
  // put one mount back, as a kill between two unmounts leaves it.
  instance(fake, CONTROL)!.devices["briefs-orch"] = legacy["briefs-orch"];
  assert.equal(await convergeOrchestrator(ctx, cfg()), "migrated");
  assert.deepEqual(Object.keys(instance(fake, CONTROL)!.devices), ["workspace"]);
  assert.equal(instance(fake, ORCHESTRATOR)!.config["user.forge.provisioning"], undefined);
  assert.ok(flat(ctx).some((c) => c.includes("config device add agent-control tickets")), "the mounts went back before the second attempt");
  assert.deepEqual(Object.keys(baseState()), ["T-1.md", "T-2.md"]);
});

test("migration: the cleanup of the control refuses while a mount of the old orchestrator is there: the base is never under a removal", async () => {
  const { ctx } = legacyHost();
  await assert.rejects(dropLegacyOrchestrator(ctx), /still mounts tickets, orch-state, briefs-orch/);
  assert.ok(!flat(ctx).some((c) => c.includes(REMOVE_OLD)), flat(ctx).join("\n"));
});

test("migration: a cleanup that failed is taken up again at the next converge, the API channel being the last thing to go", async () => {
  const { fake, ctx } = legacyHost([{ match: REMOVE_OLD, code: 1, stderr: "busy" }]);
  assert.equal(await convergeOrchestrator(ctx, cfg()), "migrated");
  assert.ok(ctx.err_lines.some((l) => l.includes("still holds the old orchestrator's files")), ctx.err_lines.join("\n"));
  assert.ok(instance(fake, CONTROL)!.devices["forge-api"], "the marker of the leftover stays");
  assert.ok(instance(fake, ORCHESTRATOR), "and the migration itself stands: the new container serves");
  const next = fakeContext({ incus: fake, rules: QUIET });
  assert.equal(await convergeOrchestrator(next, cfg()), "updated");
  assert.equal(instance(fake, CONTROL)!.devices["forge-api"], undefined);
});

test("migration: with an adapter, the base's device leaves the control and is not mounted in the container; the folder of the host stays", async () => {
  writeFileSync(join(home, "adapter-cmd"), "#!/bin/sh\necho '{}'\n", { mode: 0o755 });
  const adapterCfg = parseConfig("/c.json", {
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { adapter: { command: join(home, "adapter-cmd") } } },
  });
  const { fake, ctx } = legacyHost();
  assert.equal(await convergeOrchestrator(ctx, adapterCfg), "migrated");
  assert.equal(instance(fake, ORCHESTRATOR)!.devices.tickets, undefined);
  assert.equal(instance(fake, CONTROL)!.devices.tickets, undefined);
  assert.ok(existsSync(join(BASE(), "T-1.md")));
});

test("migration: a state kept inside the control, with no host folder mounted, refuses the migration before anything is created", async () => {
  const devices = LEGACY_DEVICES();
  delete devices["orch-state"];
  const { fake, ctx } = legacyHost([{ match: `${ON_CONTROL}find /var/lib/forge-orch/state`, stdout: "/var/lib/forge-orch/state/cursor\n" }], devices);
  const result = await migrateOrchestrator(ctx, cfg());
  assert.equal(result.status, "rolled-back");
  assert.equal((result as { step: string }).step, "check");
  assert.equal(instance(fake, ORCHESTRATOR), undefined);
  assert.ok(!flat(ctx).some((c) => c.endsWith(`${ON_CONTROL}systemctl stop forge-orchestrator`)), "the old service is left running");
});

// (a) A plain Error (a raw fs call) after the old service stopped is not a crash: the migration is undone like any failure.
test("migration: a plain error reading the base after the old service stopped undoes the migration: the old service runs again", async () => {
  const { fake, ctx } = legacyHost();
  const before = { devices: structuredClone(instance(fake, CONTROL)!.devices), base: baseState() };
  const breaking = {
    ...ctx, exec: async (argv: string[], o?: Parameters<typeof ctx.exec>[1]) => {
      const r = await ctx.exec(argv, o);
      // The base folder turns into a file as the old service stops: readdirSync throws ENOTDIR (not a ForgeError).
      if (argv.join(" ").endsWith("systemctl stop forge-orchestrator")) {
        rmSync(BASE(), { recursive: true });
        writeFileSync(BASE(), "not a folder");
      }
      return r;
    },
  };
  const result = await migrateOrchestrator(breaking, cfg());
  assert.equal(result.status, "rolled-back");
  assert.equal((result as { step: string }).step, "stop-old");
  assert.equal(instance(fake, ORCHESTRATOR), undefined);
  assert.deepEqual(instance(fake, CONTROL)!.devices, before.devices);
  const calls = flat(ctx);
  assert.ok(calls.findLastIndex((c) => c.endsWith(`${ON_CONTROL}systemctl start forge-orchestrator`)) > calls.findIndex((c) => c.endsWith(`${ON_CONTROL}systemctl stop forge-orchestrator`)), calls.join("\n"));
});

// (b) The cleanup of the old orchestrator fails after the migration: the Pilot still gets its channel.
test("migration: a cleanup that fails after the migration leaves the Pilot its channel at the same converge", async () => {
  const { fake, ctx } = legacyHost([{ match: REMOVE_OLD, code: 1, stderr: "busy" }]);
  const { convergeControl } = await import("../src/services/project/provision.ts");
  assert.equal(await convergeOrchestrator(ctx, cfg()), "migrated");
  assert.ok(instance(fake, CONTROL)!.devices["forge-api"], "the leftover stays");
  await convergeControl(ctx, cfg(), { name: CONTROL } as never);
  assert.ok(instance(fake, CONTROL)!.devices["orch-channel"], "the Pilot has its relay");
});

// (c) A migration record written by something else is not replayed.
const recordOf = (mutate: (devices: Record<string, Record<string, string>>) => void) => {
  const legacy = LEGACY_DEVICES();
  const devices: Record<string, Record<string, string>> = { tickets: legacy.tickets, "orch-state": legacy["orch-state"], "briefs-orch": legacy["briefs-orch"] };
  mutate(devices);
  return JSON.stringify({ devices, wasActive: true });
};
for (const [what, mutate] of [
  ["a device outside the moved ones", (d: Record<string, Record<string, string>>) => { d.workspace = { type: "disk", source: "/", path: "/host" }; }],
  ["a type other than disk", (d: Record<string, Record<string, string>>) => { d.tickets.type = "nic"; }],
  ["an unexpected source", (d: Record<string, Record<string, string>>) => { d.tickets.source = "/etc"; }],
  ["an unexpected key", (d: Record<string, Record<string, string>>) => { d["orch-state"]["raw.mount.options"] = "x"; }],
] as const) {
  test(`migration: a record with ${what} is not replayed`, async () => {
    const { fake, ctx } = legacyHost();
    fake.addInstance("agent-forge", ORCHESTRATOR, {
      status: "Running", profiles: ["agent-forge"],
      config: { "user.forge.role": "orchestrator", "user.forge.provisioning": ORCHESTRATOR, [MIGRATION_KEY]: recordOf(mutate) },
      devices: {},
    });
    await assert.rejects(convergeOrchestrator(ctx, cfg()), /invalid migration record/);
    assert.ok(!flat(ctx).some((c) => c.includes("config device add agent-control")), flat(ctx).join("\n"));
    assert.ok(instance(fake, ORCHESTRATOR), "nothing was deleted either");
  });
}

// (d) A socket path too long is refused before anything is created or stopped.
test("migration: a socket path over 107 bytes is refused before the container is created and the old service stopped", async () => {
  const { fake, ctx } = legacyHost();
  process.env.XDG_DATA_HOME = join(home, "x".repeat(110));
  const result = await migrateOrchestrator(ctx, cfg());
  assert.equal(result.status, "rolled-back");
  assert.equal((result as { step: string }).step, "check");
  assert.equal(instance(fake, ORCHESTRATOR), undefined);
  assert.ok(!flat(ctx).some((c) => c.includes(" launch ") || c.includes("systemctl stop")), flat(ctx).join("\n"));
});

test("a fresh install with a socket path over 107 bytes leaves no container of the orchestrator", async () => {
  const { fake, ctx } = legacyHost([], { workspace: LEGACY_DEVICES().workspace });
  process.env.XDG_DATA_HOME = join(home, "x".repeat(110));
  await assert.rejects(convergeOrchestrator(ctx, cfg()), /longer than 107 bytes/);
  assert.equal(instance(fake, ORCHESTRATOR), undefined);
  assert.ok(!flat(ctx).some((c) => c.includes(" launch ")), flat(ctx).join("\n"));
});
