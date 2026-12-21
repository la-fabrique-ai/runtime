import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseConfig } from "../src/services/config/config.ts";
import { listeners } from "../src/container-api/server.ts";
import type { ApiDeps } from "../src/container-api/missions.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { dropSocketFiles, requireSocketDirUnshared, ensureSocketDir, humanSocketPath, orchestratorSocketDir, pilotSocketPath } from "../src/container-api/orchestrator-access.ts";

let home: string;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir().length <= 16 ? tmpdir() : "/tmp", "fo-")));
  delete process.env.XDG_DATA_HOME;
  process.env.FORGE_HOME = home;
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

// The host side of the sockets is a protection of the host: the folder, its mode, its length.
test("the socket folder is made 0700 and the forge user's, and a looser one left by an older run is tightened", () => {
  const dir = ensureSocketDir();
  assert.equal(dir, orchestratorSocketDir());
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  chmodSync(dir, 0o755);
  chmodSync(join(dir, ".."), 0o755);
  ensureSocketDir();
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(join(dir, "..")).mode & 0o777, 0o700);
});

test("a socket path longer than a Unix socket can hold is refused, not truncated", () => {
  process.env.FORGE_HOME = join(home, "x".repeat(100));
  assert.throws(() => humanSocketPath(), /longer than 107 bytes/);
  assert.throws(() => pilotSocketPath(), /longer than 107 bytes/);
});

test("the files of the sockets are removed with a container that failed, and only those", () => {
  const dir = ensureSocketDir();
  for (const f of ["human.sock", "pilot.sock", "other"]) writeFileSync(join(dir, f), "");
  dropSocketFiles();
  assert.deepEqual([existsSync(join(dir, "human.sock")), existsSync(join(dir, "pilot.sock")), existsSync(join(dir, "other"))], [false, false, true]);
});

// The API serves the orchestrator's container as the control used to be served: one socket for it, and the control's
// own while an installation of before still runs its orchestrator there.
test("the API opens a socket for the orchestrator's container besides the control's and the executors'", () => {
  const cfg = parseConfig("/c.json", { project: { repositories: { web: { repo: "o/web" } }, executors: { count: 2 }, tickets: { base: "~/tickets" } } });
  assert.deepEqual(listeners({ cfg } as ApiDeps).map((l) => l.name),
    ["agent-control", "agent-executor-1", "agent-executor-2", "agent-orchestrator"]);
  assert.deepEqual(listeners({ cfg: parseConfig("/c.json", {}) } as ApiDeps), []);
});

// Rule 1: a failed `incus list` is not "no instance mounts the folder".
test("the socket folder check refuses when incus list fails, and when a device mounts the folder", async () => {
  ensureSocketDir();
  const failing = fakeContext({ rules: [{ match: "list -f json", code: 1, stderr: "boom" }] });
  await assert.rejects(requireSocketDirUnshared(failing), /incus list failed/);
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", "agent-x", { devices: { d: { type: "disk", source: orchestratorSocketDir(), path: "/s" } } });
  await assert.rejects(requireSocketDirUnshared(fakeContext({ incus: fake })), /mounts the orchestrator's socket folder/);
  fake.instances.get("agent-forge")!.get("agent-x")!.devices = {};
  await requireSocketDirUnshared(fakeContext({ incus: fake }));
});
