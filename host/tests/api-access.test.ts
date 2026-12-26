import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { AIUSER_SOCKET, API_DEVICE, ensureApiAccess, ensureApiAccessVm, ensureApiChannel, ORCH_SOCKET, restartApiService } from "../src/container-api/access.ts";

beforeEach(() => {
  process.env.FORGE_API_RUNTIME = "/run/user/1000/forge-api";
  process.env.FORGE_REPO_DIR = join(import.meta.dirname, "..", "..");
});
afterEach(() => {
  delete process.env.FORGE_API_RUNTIME;
  delete process.env.FORGE_REPO_DIR;
});

function setup(name: string) {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", name, { status: "Running" });
  const ctx = fakeContext({ incus: fake });
  const device = () => fake.instances.get("agent-forge")!.get(name)!.devices[API_DEVICE];
  return { fake, ctx, device };
}

test("an executor gets the channel, owned by aiuser: /var/lib/forge, the proxy device, forge-team", async () => {
  const { fake, ctx, device } = setup("agent-web-dev");
  await ensureApiAccess(ctx, "agent-web-dev", AIUSER_SOCKET);
  const calls = ctx.calls.map((c) => c.join(" "));
  assert.ok(calls.includes("incus --project agent-forge exec agent-web-dev -- mkdir -p /var/lib/forge"), calls.join("\n"));
  assert.ok(calls.includes("incus --project agent-forge config device add agent-web-dev forge-api proxy bind=instance " +
    "listen=unix:/var/lib/forge/api.sock connect=unix:/run/user/1000/forge-api/agent-web-dev.sock uid=1001 gid=1001 mode=0600"), calls.join("\n"));
  assert.deepEqual(device(), {
    type: "proxy", bind: "instance", listen: "unix:/var/lib/forge/api.sock",
    connect: "unix:/run/user/1000/forge-api/agent-web-dev.sock", uid: "1001", gid: "1001", mode: "0600",
  });
  const pushed = fake.files.get("agent-forge/agent-web-dev/usr/local/bin/forge-team")!;
  assert.deepEqual([pushed.uid, pushed.mode], ["0", "755"]);
  assert.ok(pushed.content.startsWith("#!/usr/bin/env node"));
});

test("a second call adds no second device but refreshes forge-team", async () => {
  const { ctx } = setup("agent-web-dev");
  await ensureApiAccess(ctx, "agent-web-dev", AIUSER_SOCKET);
  await ensureApiAccess(ctx, "agent-web-dev", AIUSER_SOCKET);
  assert.equal(ctx.calls.filter((c) => c.includes("add")).length, 1);
  assert.equal(ctx.calls.filter((c) => c.includes("push")).length, 2);
});

test("the orchestrator's container socket belongs to the orchestrator's user, and the container gets no forge-team", async () => {
  const { fake, ctx, device } = setup("agent-orchestrator");
  await ensureApiChannel(ctx, "agent-orchestrator", ORCH_SOCKET);
  assert.deepEqual([device().uid, device().gid], ["1002", "1002"]);
  assert.equal(device().connect, "unix:/run/user/1000/forge-api/agent-orchestrator.sock");
  assert.equal(fake.files.has("agent-forge/agent-orchestrator/usr/local/bin/forge-team"), false);
});

// Rule 1: a channel already there is the wanted one or it is replaced; a failed list refuses.
test("an existing forge-api device with another owner or a looser mode is replaced; a failed list refuses", async () => {
  const { fake, ctx, device } = setup("agent-orchestrator");
  await ensureApiChannel(ctx, "agent-orchestrator", ORCH_SOCKET);
  const calls = () => ctx.calls.filter((c) => c.includes("device") && (c.includes("add") || c.includes("remove"))).length;
  await ensureApiChannel(ctx, "agent-orchestrator", ORCH_SOCKET);
  assert.equal(calls(), 1, "the same device is left alone");
  for (const tweak of [{ uid: "0" }, { gid: "0" }, { mode: "0666" }]) {
    Object.assign(device(), tweak);
    await ensureApiChannel(ctx, "agent-orchestrator", ORCH_SOCKET);
    assert.deepEqual([device().uid, device().gid, device().mode], ["1002", "1002", "0600"]);
  }
  const failing = fakeContext({ incus: fake, rules: [{ match: "list -f json", code: 1, stderr: "boom" }] });
  await assert.rejects(ensureApiChannel(failing, "agent-orchestrator", ORCH_SOCKET), /incus list failed/);
});

test("restartApiService try-restarts the user service; a failure is a warning", async () => {
  const ok = fakeContext();
  await restartApiService(ok);
  assert.deepEqual(ok.calls, [["systemctl", "--user", "try-restart", "forge-api.service"]]);
  assert.deepEqual(ok.err_lines, []);
  const bad = fakeContext({ rules: [{ match: "systemctl", code: 1, stderr: "Failed to connect to bus\n" }] });
  await restartApiService(bad);
  assert.match(bad.err_lines[0], /^WARNING: could not restart/);
});

// Raison 2 : le fichier que forge-team lit dans une VM, et à qui il est.
test("a VM executor gets /var/lib/forge/api.json (host, port, its secret), root's, read by aiuser's group only, and forge-team; no proxy device", async () => {
  const { fake, ctx, device } = setup("agent-executor-1");
  await ensureApiAccessVm(ctx, "agent-executor-1", { host: "10.77.0.1", port: 7070 }, "ab".repeat(32));
  const file = fake.files.get("agent-forge/agent-executor-1/var/lib/forge/api.json")!;
  assert.deepEqual(JSON.parse(file.content), { host: "10.77.0.1", port: 7070, secret: "ab".repeat(32) });
  assert.deepEqual([file.uid, file.gid, file.mode], ["0", "1001", "640"]);
  assert.ok(fake.files.has("agent-forge/agent-executor-1/usr/local/bin/forge-team"));
  assert.equal(device(), undefined);
});
