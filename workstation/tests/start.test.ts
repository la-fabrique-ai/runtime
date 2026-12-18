// forge start : revenir à sa forge après avoir tout fermé. Les étapes sont
// fausses ici : on vérifie ce qui est relancé, et seulement ce qui doit l'être.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { ForgeError } from "../../shared/src/system/context.ts";
import { cmdStart, type StartDeps, type StudioSync } from "../src/commands/machine/start.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let dir: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  dir = mkdtempSync(join(tmpdir(), "forge-start-"));
  process.env.FORGE_HOME = join(dir, "home");
  mkdirSync(process.env.FORGE_HOME);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(dir, { recursive: true, force: true });
});

const LOCAL: LaptopHost = {
  name: "forge-local", kind: "lima", address: "127.0.0.1", port: 60022, user: "forge", admin: "me",
  adminKey: "/k", exposure: "local", done: ["vm", "inventory", "playbook", "ssh", "identity", "claude", "setup", "image"],
};

const NO_STUDIO: StudioSync = { configured: false, done: true, problems: [], set: null };

function world(over: Partial<{ vm: string | null; team: boolean; console: boolean; vmCode: number; teamCode: number;
  studio: StudioSync | { error: string }; screen: boolean }> = {}) {
  const ran: string[] = [];
  const state = { vm: over.vm === undefined ? "Stopped" : over.vm, team: over.team ?? false };
  const deps: StartDeps = {
    limaStatus: async () => state.vm,
    startVm: async () => { ran.push("vm"); if (!over.vmCode) state.vm = "Running"; return over.vmCode ?? 0; },
    teamReady: async () => state.team,
    teamUp: async () => { ran.push("team"); state.team = !over.teamCode; return over.teamCode ?? 0; },
    pilot: async () => { ran.push("pilot"); return 0; },
    studioSync: async () => { ran.push("studio"); return over.studio ?? NO_STUDIO; },
    pullBriefs: async () => { ran.push("pull"); return 0; },
    consoleReady: () => over.console ?? true,
    openConsole: () => { ran.push("console"); return "/c/console.log"; },
    hasScreen: () => over.screen ?? true,
  };
  return { ran, deps };
}

test("after everything was closed: the VM, the team, the Studio, the Pilot, then the console on it", async () => {
  saveHost(LOCAL);
  const { ran, deps } = world();
  const ctx = fakeContext();
  assert.equal(await cmdStart(ctx, { deps, platform: "darwin" }), 0);
  assert.deepEqual(ran, ["vm", "team", "studio", "pilot", "console"]);
  assert.deepEqual(ctx.err_lines, []);
});

test("what already runs is left as it is", async () => {
  saveHost(LOCAL);
  const { ran, deps } = world({ vm: "Running", team: true });
  const ctx = fakeContext();
  assert.equal(await cmdStart(ctx, { deps, platform: "darwin" }), 0);
  assert.deepEqual(ran, ["studio", "pilot", "console"]);
});

test("the console opens on macOS and Linux when it is set up, not on another system nor when it is not", async () => {
  saveHost(LOCAL);
  for (const [platform, console, expected] of [["darwin", false, ["studio", "pilot"]], ["linux", false, ["studio", "pilot"]], ["win32", true, ["studio", "pilot"]], ["linux", true, ["studio", "pilot", "console"]]] as const) {
    const { ran, deps } = world({ vm: "Running", team: true, console });
    assert.equal(await cmdStart(fakeContext(), { deps, platform }), 0);
    assert.deepEqual(ran, expected);
  }
});

test("without a graphical session, forge start does not open the console nor claim it does", async () => {
  saveHost(LOCAL);
  const { ran, deps } = world({ vm: "Running", team: true, screen: false });
  const ctx = fakeContext();
  assert.equal(await cmdStart(ctx, { deps, platform: "linux" }), 0);
  assert.deepEqual(ran, ["studio", "pilot"]);
  assert.match(ctx.out_lines.join("\n"), /not opened: no graphical session/);
  assert.doesNotMatch(ctx.out_lines.join("\n"), /Console: opening/);
});

test("a forge not installed, or a failure, stops there and says what to run", async () => {
  await assert.rejects(cmdStart(fakeContext(), { deps: world().deps }), (e: Error) => e instanceof ForgeError && /forge init/.test(e.message));
  saveHost({ ...LOCAL, done: ["vm"] });
  await assert.rejects(cmdStart(fakeContext(), { deps: world().deps }), /forge init/);
  saveHost(LOCAL);
  await assert.rejects(cmdStart(fakeContext(), { deps: world({ vm: null }).deps }), /forge init/);
  await assert.rejects(cmdStart(fakeContext(), { deps: world({ vmCode: 1 }).deps }), /limactl start/);
  const failing = world({ teamCode: 2 });
  assert.equal(await cmdStart(fakeContext(), { deps: failing.deps, platform: "darwin" }), 2);
  assert.deepEqual(failing.ran, ["vm", "team"]);
});

test("--fresh hands the Pilot a new session, with --bypass-permissions when asked", async () => {
  saveHost(LOCAL);
  const { deps } = world({ vm: "Running", team: true });
  const asked: unknown[] = [];
  deps.pilot = async (_ctx, _host, fresh) => { asked.push(fresh); return 0; };
  assert.equal(await cmdStart(fakeContext(), { deps, platform: "linux", fresh: true, bypassPermissions: true }), 0);
  assert.equal(await cmdStart(fakeContext(), { deps, platform: "linux" }), 0);
  assert.deepEqual(asked, [{ fresh: true, yes: undefined, bypassPermissions: true }, { fresh: undefined, yes: undefined, bypassPermissions: undefined }]);
});

test("the Studio is synced before the console: its briefs pulled when the host's briefs folder holds its set", async () => {
  const synced: StudioSync = { configured: true, done: true, problems: [], set: "presences" };
  saveHost({ ...LOCAL, briefs: { folder: join(dir, "briefs"), set: "presences" } });
  const here = world({ vm: "Running", team: true, studio: synced });
  assert.equal(await cmdStart(fakeContext(), { deps: here.deps, platform: "darwin" }), 0);
  assert.deepEqual(here.ran, ["studio", "pull", "pilot", "console"]);
  // Un autre jeu dans le dossier : rien n'est rapatrié.
  saveHost({ ...LOCAL, briefs: { folder: join(dir, "briefs"), set: "brief" } });
  const other = world({ vm: "Running", team: true, studio: synced });
  assert.equal(await cmdStart(fakeContext(), { deps: other.deps, platform: "darwin" }), 0);
  assert.deepEqual(other.ran, ["studio", "pilot", "console"]);
});

test("a Studio out of reach does not stop forge start", async () => {
  saveHost(LOCAL);
  const { ran, deps } = world({ vm: "Running", team: true, studio: { error: "the reserved channel does not answer" } });
  assert.equal(await cmdStart(fakeContext(), { deps, platform: "darwin" }), 0);
  assert.deepEqual(ran, ["studio", "pilot", "console"]);
});
