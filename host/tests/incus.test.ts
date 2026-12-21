import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { ForgeError } from "../../shared/src/system/context.ts";
import {
  listInstances, instanceStatus, instanceExists, configGet, configSet, imageProperty,
  execAsAgent, startInstance, stopInstance, deleteInstance, forgeProject, waitReady,
  writeForgeFile, pullForgeText, writeForUser, pullAsUser, AIUSER, ORCH_ACCOUNT, READ_MAX_BYTES, READ_TIMEOUT_S, configSetMany, configUnset, deviceOverride, deviceSet, deviceRemove,
  restartInstance, execArgv, vmSupport,
} from "../src/services/incus/incus.ts";

const P = ["incus", "--project", "agent-forge"];
const LIST_JSON = JSON.stringify([
  { name: "agent-alice-project", status: "Running" },
  { name: "agent-acme-widgets", status: "Stopped" },
]);

afterEach(() => { delete process.env.FORGE_INCUS_PROJECT; });

test("every call names the agent-forge project", async () => {
  const ctx = fakeContext({ rules: [{ match: "list -f json", stdout: "[]" }] });
  await listInstances(ctx);
  await instanceExists(ctx, "c");
  await configGet(ctx, "c", "k");
  await configSet(ctx, "c", "k", "v");
  await imageProperty(ctx, "agent-base", "k");
  await execAsAgent(ctx, "c", "true");
  await startInstance(ctx, "c");
  await stopInstance(ctx, "c");
  await deleteInstance(ctx, "c");
  assert.equal(ctx.calls.length, 9);
  for (const call of ctx.calls) assert.deepEqual(call.slice(0, 3), P, call.join(" "));
});

test("FORGE_INCUS_PROJECT points every call at another project", async () => {
  process.env.FORGE_INCUS_PROJECT = "forge-selftest";
  assert.equal(forgeProject(), "forge-selftest");
  const ctx = fakeContext();
  await configSet(ctx, "c", "k", "v");
  assert.deepEqual(ctx.calls[0], ["incus", "--project", "forge-selftest", "config", "set", "c", "k=v"]);
});

test("listInstances parses incus list -f json without jq", async () => {
  const ctx = fakeContext({ rules: [{ match: "incus --project agent-forge list", stdout: LIST_JSON }] });
  assert.deepEqual(await listInstances(ctx), [
    { name: "agent-alice-project", status: "Running", type: "container", config: {}, expandedConfig: {}, devices: {}, expandedDevices: {}, ipv4: [] },
    { name: "agent-acme-widgets", status: "Stopped", type: "container", config: {}, expandedConfig: {}, devices: {}, expandedDevices: {}, ipv4: [] },
  ]);
  assert.ok(!ctx.calls.some((c) => c.includes("jq")), "must not shell out to jq");
});

test("listInstances treats unparseable output as no instances", async () => {
  const ctx = fakeContext({ rules: [{ match: "incus --project agent-forge list", stdout: "not json" }] });
  assert.deepEqual(await listInstances(ctx), []);
});

test("instanceStatus returns the status, or null when absent", async () => {
  const ctx = fakeContext({ rules: [{ match: "incus --project agent-forge list", stdout: LIST_JSON }] });
  assert.equal(await instanceStatus(ctx, "agent-acme-widgets"), "Stopped");
  const empty = fakeContext({ rules: [{ match: "incus --project agent-forge list", stdout: "[]" }] });
  assert.equal(await instanceStatus(empty, "nope"), null);
});

test("instanceExists maps incus info's exit code to a boolean", async () => {
  const yes = fakeContext({ rules: [{ match: "incus --project agent-forge info", code: 0 }] });
  const no = fakeContext({ rules: [{ match: "incus --project agent-forge info", code: 1 }] });
  assert.equal(await instanceExists(yes, "c"), true);
  assert.equal(await instanceExists(no, "c"), false);
});

test("configGet trims and returns empty for an unset key", async () => {
  const set = fakeContext({ rules: [{ match: "config get", stdout: "alice/project\n" }] });
  assert.equal(await configGet(set, "c", "user.forge.repo"), "alice/project");
  const unset = fakeContext({ rules: [{ match: "config get", stdout: "\n" }] });
  assert.equal(await configGet(unset, "c", "user.forge.repo"), "");
});

test("configSet issues the expected argv", async () => {
  const ctx = fakeContext();
  await configSet(ctx, "agent-x", "user.forge.repo", "alice/project");
  assert.deepEqual(ctx.calls[0], [...P, "config", "set", "agent-x", "user.forge.repo=alice/project"]);
});

test("imageProperty returns empty when the image is unstamped", async () => {
  const ctx = fakeContext({ rules: [{ match: "image get-property", code: 1, stdout: "" }] });
  assert.equal(await imageProperty(ctx, "agent-base", "user.forge.commit"), "");
});

test("execAsAgent passes the script as one argv element, with no outer shell", async () => {
  const ctx = fakeContext();
  await execAsAgent(ctx, "agent-x", "git -C /workspace status --porcelain");
  assert.deepEqual(ctx.calls[0], [
    ...P, "exec", "agent-x", "--",
    "su", "-", "aiuser", "-c", "git -C /workspace status --porcelain",
  ]);
});

test("deleteInstance always forces, since the caller has already decided", async () => {
  const ctx = fakeContext();
  await deleteInstance(ctx, "agent-x");
  assert.deepEqual(ctx.calls[0], [...P, "delete", "agent-x", "--force"]);
});

// waitReady : un Context dont exec rend les réponses données, la dernière en boucle.
function readyContext(answers: { code: number; stdout: string; stderr: string }[]) {
  let n = 0;
  const ctx = { ...fakeContext(), exec: async () => answers[Math.min(n++, answers.length - 1)] };
  return { ctx, count: () => n };
}
const BUS = { code: 1, stdout: "", stderr: "Failed to connect to system scope bus via local transport: No such file or directory\n" };

test("waitReady retries while systemd's bus is not up, then resolves", async () => {
  const { ctx, count } = readyContext([BUS, BUS, { code: 0, stdout: "running\n", stderr: "" }]);
  await waitReady(ctx, "c", { delayMs: 0 });
  assert.equal(count(), 3);
});

test("waitReady gives up after the attempts, with the last stderr", async () => {
  const { ctx, count } = readyContext([BUS]);
  await assert.rejects(waitReady(ctx, "c", { attempts: 4, delayMs: 0 }), /did not finish booting[\s\S]*system scope bus/);
  assert.equal(count(), 4);
});

test("waitReady retries while systemd answers offline, then resolves", async () => {
  const off = { code: 1, stdout: "offline\n", stderr: "" };
  const { ctx, count } = readyContext([off, off, { code: 0, stdout: "running\n", stderr: "" }]);
  await waitReady(ctx, "c", { delayMs: 0 });
  assert.equal(count(), 3);
});

test("waitReady throws at once on a non-empty state that is neither ready nor offline", async () => {
  const { ctx, count } = readyContext([{ code: 1, stdout: "maintenance\n", stderr: "" }]);
  await assert.rejects(waitReady(ctx, "c", { delayMs: 0 }), /systemd state: maintenance/);
  assert.equal(count(), 1);
});

test("listInstances reads config, expanded devices and the IPv4 address", async () => {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", "c1", { config: { "user.a": "1" }, devices: { eth0: { type: "nic", network: "n" } }, ipv4: "10.0.0.5" });
  const [i] = await listInstances(fakeContext({ incus: fake }));
  assert.deepEqual(i.config, { "user.a": "1" });
  assert.equal(i.expandedDevices.eth0.network, "n");
  assert.deepEqual(i.ipv4, ["10.0.0.5"]);
});

// Raison 1 : les adresses d'une VM, Incus les tient de l'agent qui tourne dans
// la VM, où l'agent de forge est root : l'hôte ne les croit pas (le contrôle de
// l'adresse du proxy, le journal de sortie). Celles d'un container se lisent
// sur eth0, comme avant.
test("listInstances believes no address a VM reports, and reads a container's on eth0 only", async () => {
  const nic = (address: string) => ({ addresses: [{ family: "inet", address }] });
  const vm = { name: "v1", status: "Running", type: "virtual-machine", state: { network: { enp5s0: nic("10.77.0.10"), eth0: nic("10.77.0.2") } } };
  const ct = { name: "c1", status: "Running", type: "container", state: { network: { eth0: nic("10.77.0.20"), docker0: nic("172.17.0.1"), lo: nic("127.0.0.1") } } };
  const ctx = fakeContext({ rules: [{ match: "incus --project agent-forge list", stdout: JSON.stringify([vm, ct]) }] });
  const [v, c] = await listInstances(ctx);
  assert.deepEqual([v.type, v.ipv4], ["virtual-machine", []]);
  assert.deepEqual([c.type, c.ipv4], ["container", ["10.77.0.20"]]);
});

// Raison 1 : ce que systemctl répond vient de l'instance ; dans une VM l'agent
// est root et choisit ce programme. Le refus le rend imprimable et le coupe.
test("waitReady's refusal carries the instance's answer printable and cut", async () => {
  const { ctx } = readyContext([{ code: 1, stdout: "\x1b]0;owned\x07maintenance\n", stderr: `\x1b[2J${"x".repeat(5000)}` }]);
  await assert.rejects(waitReady(ctx, "c", { delayMs: 0 }), (e: Error) =>
    !/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(e.message) && e.message.length < 1200 && e.message.includes("maintenance"));
});

test("writeForgeFile pushes the content as root with its mode, then removes its temp file", async () => {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", "c1");
  const ctx = fakeContext({ incus: fake });
  const r = await writeForgeFile(ctx, "c1", "/etc/x", "hi\n", { mode: "600", gid: 1001 });
  assert.equal(r.code, 0);
  assert.deepEqual(fake.files.get("agent-forge/c1/etc/x"), { content: "hi\n", uid: "0", gid: "1001", mode: "600" });
  const argv = ctx.calls[0];
  assert.ok(!existsSync(argv[argv.indexOf("push") + 1]), "temp file must be gone");
});

test("writeForgeFile removes its temp directory when the push fails", async () => {
  const ctx = fakeContext({ rules: [{ match: "file push", code: 1, stderr: "boom" }] });
  const r = await writeForgeFile(ctx, "c1", "/etc/x", "hi");
  assert.equal(r.code, 1);
  assert.ok(!existsSync(dirname(ctx.calls[0][ctx.calls[0].indexOf("push") + 1])));
});

// La règle de T-114 : root n'écrit ni ne lit jamais là où un utilisateur de l'instance peut poser un lien.
test("writeForgeFile and pullForgeText refuse a path under a user's directory, or one that is not normalized", async () => {
  const ctx = fakeContext({});
  for (const bad of ["/home/aiuser/.claude/CLAUDE.md", "/home", "/var/lib/forge-orch/x", "/tmp/x", "/workspace/x", "/run/x", "/etc", "/opt", "/etc/../home/aiuser/x", "etc/x", "/etc//x"]) {
    await assert.rejects(writeForgeFile(ctx, "c1", bad, "x"), ForgeError, bad);
    await assert.rejects(pullForgeText(ctx, "c1", bad), ForgeError, bad);
  }
  assert.deepEqual(ctx.calls, [], "nothing reached incus");
});

// Le compte de l'orchestrateur est écrit à la main dans incus.ts (qui n'importe pas provision.ts) : rien ne le lie à l'autre.
test("ORCH_ACCOUNT is the orchestrator's user as provision.ts and access.ts name it", async () => {
  const { ORCH_HOME } = await import("../src/services/project/provision.ts");
  const { ORCH_SOCKET } = await import("../src/container-api/access.ts");
  assert.deepEqual(ORCH_ACCOUNT, { uid: ORCH_SOCKET.uid, gid: ORCH_SOCKET.gid, home: ORCH_HOME });
});

test("writeForUser writes as that user, content on stdin, mode in argv, never a file push", async () => {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", "c1");
  const ctx = fakeContext({ incus: fake });
  assert.equal((await writeForUser(ctx, "c1", AIUSER, "/home/aiuser/.claude/CLAUDE.md", "secret-ish\n", { mode: "644" })).code, 0);
  assert.deepEqual(fake.files.get("agent-forge/c1/home/aiuser/.claude/CLAUDE.md"), { content: "secret-ish\n", uid: "1001", gid: "1001", mode: "644" });
  const call = ctx.calls[0].join(" ");
  assert.ok(call.includes("--user 1001 --group 1001"), call);
  assert.ok(!call.includes("file push") && !call.includes("secret-ish"), "the content is on stdin, not in argv");
  await writeForUser(ctx, "c1", ORCH_ACCOUNT, "/var/lib/forge-orch/a", "x");
  assert.equal(fake.files.get("agent-forge/c1/var/lib/forge-orch/a")?.uid, "1002");
  await assert.rejects(writeForUser(ctx, "c1", AIUSER, "/home/aiuser/x", "x", { mode: "0o7" }), ForgeError);
});

test("pullAsUser reads as that user, bounded in size and time; a missing file is null, a huge one never equals a text forge wrote", async () => {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", "c1");
  const ctx = fakeContext({ incus: fake });
  assert.equal(await pullAsUser(ctx, "c1", AIUSER, "/home/aiuser/x"), null);
  await writeForUser(ctx, "c1", AIUSER, "/home/aiuser/x", "hi\n");
  assert.equal(await pullAsUser(ctx, "c1", AIUSER, "/home/aiuser/x"), "hi\n");
  const call = ctx.calls.at(-1)!.join(" ");
  assert.ok(call.includes("--user 1001") && call.includes(`timeout ${READ_TIMEOUT_S} head -c ${READ_MAX_BYTES + 1} -- /home/aiuser/x`), call);
  assert.ok(!call.includes("file pull"));
  await writeForUser(ctx, "c1", AIUSER, "/home/aiuser/big", "x".repeat(READ_MAX_BYTES + 10));
  assert.equal((await pullAsUser(ctx, "c1", AIUSER, "/home/aiuser/big"))!.length, READ_MAX_BYTES + 1);
});

test("pullForgeText returns a forge file's content, or null when it is missing", async () => {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", "c1");
  const ctx = fakeContext({ incus: fake });
  assert.equal(await pullForgeText(ctx, "c1", "/etc/x"), null);
  await writeForgeFile(ctx, "c1", "/etc/x", "hi\n");
  assert.equal(await pullForgeText(ctx, "c1", "/etc/x"), "hi\n");
});

test("configSetMany sends every pair in one call; configUnset one key", async () => {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", "c1");
  const ctx = fakeContext({ incus: fake });
  await configSetMany(ctx, "c1", { a: "1", b: "2" });
  assert.deepEqual(ctx.calls, [[...P, "config", "set", "c1", "a=1", "b=2"]]);
  await configUnset(ctx, "c1", "a");
  assert.deepEqual(ctx.calls[1], [...P, "config", "unset", "c1", "a"]);
});

test("device, restart and exec helpers build their argv", async () => {
  const ctx = fakeContext();
  await deviceOverride(ctx, "c1", "eth0", { "security.acls": "x" });
  await deviceSet(ctx, "c1", "eth0", { "security.acls": "y", a: "b" });
  await deviceRemove(ctx, "c1", "eth0");
  await restartInstance(ctx, "c1");
  await execArgv(ctx, "c1", ["ls", "-l"], { K: "V" });
  await execArgv(ctx, "c1", ["true"]);
  assert.deepEqual(ctx.calls, [
    [...P, "config", "device", "override", "c1", "eth0", "security.acls=x"],
    [...P, "config", "device", "set", "c1", "eth0", "security.acls=y", "a=b"],
    [...P, "config", "device", "remove", "c1", "eth0"],
    [...P, "restart", "c1"],
    [...P, "exec", "c1", "--env", "K=V", "--", "ls", "-l"],
    [...P, "exec", "c1", "--", "true"],
  ]);
});

// What a host can start (#347): a VM needs Incus's qemu driver and /dev/kvm; the refusal names the fix.
test("vmSupport is ok only with the qemu driver and /dev/kvm", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kvm-"));
  const kvm = join(dir, "kvm");
  const check = async (drivers: string, withKvm: boolean) => {
    const fake = FakeIncus.withRuntime();
    fake.drivers = drivers;
    if (withKvm) writeFileSync(kvm, ""); else rmSync(kvm, { force: true });
    return vmSupport(fakeContext({ incus: fake }), { kvm });
  };
  // /dev/kvm is checked first: without it the real cause is named, whatever the driver says.
  for (const drivers of ["lxc", "lxc | qemu"]) {
    const r = await check(drivers, false);
    assert.equal(r.ok, false, drivers);
    if (!r.ok) { assert.match(r.reason, /kvm/); assert.doesNotMatch(r.reason, /incus_vm_support/); }
  }
  const noDriver = await check("lxc", true);
  assert.equal(noDriver.ok, false);
  if (!noDriver.ok) assert.match(noDriver.reason, /qemu driver.*incus_vm_support/);
  assert.deepEqual(await check("lxc | qemu", true), { ok: true });
  assert.deepEqual(await check("qemu|lxc", true), { ok: true });
  // A server that cannot be read is not a server that can start VMs.
  const ctx = fakeContext({ rules: [{ match: "incus query /1.0", code: 1, stderr: "not reachable" }] });
  assert.equal((await vmSupport(ctx, { kvm })).ok, false);
});

// T-114, « plus aucune autre voie » : un `incus file push` ou `file pull` ne s'écrit que dans incus.ts, derrière les deux portes.
test("no code of the host runs `incus file push` or `file pull` outside the two doors of incus.ts", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const roots = [join(import.meta.dirname, "..", "src"), join(import.meta.dirname, "..", "..", "containers", "control", "src")];
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (p.endsWith(".ts") && !p.endsWith(join("services", "incus", "incus.ts")) && /"file",\s*"(push|pull)"/.test(readFileSync(p, "utf8"))) offenders.push(p);
    }
  };
  for (const r of roots) walk(r);
  assert.deepEqual(offenders, []);
});
