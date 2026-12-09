// forge remove (first install, §6.2, decision 64), with a fake host, a fake
// limactl and hc, and temporary configuration folders.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdRemove } from "../src/commands/machine/remove.ts";
import { viaCommand } from "../src/services/herdr/machines.ts";
import { forgeSshConfigPath, renderForgeSshConfig, writeForgeSshConfig } from "../src/services/install/ssh-config.ts";
import { forgeKeyPath, hostDir, knownHostsPath, loadHosts, saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule, type FakeContext } from "../../tests/lib/fake-context.ts";
import { rpcAnswers, rpcFails, rpcRefuses } from "../../tests/lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let home: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  home = mkdtempSync(join(tmpdir(), "forge-remove-"));
  process.env.FORGE_HOME = home;
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(home, { recursive: true, force: true });
});

const DONE: LaptopHost["done"] = ["vm", "inventory", "playbook", "ssh", "identity", "claude", "setup", "image"];
const LOCAL: LaptopHost = {
  name: "forge-local", kind: "lima", address: "127.0.0.1", port: 60022, user: "forge", admin: "alice",
  adminKey: "/keys/lima", exposure: "local", done: DONE,
};
const ACME: LaptopHost = {
  name: "forge-acme", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: DONE,
};

// Installed as forge install leaves a host: its record, its folder, its block
// in forge's SSH file, its key in forge's known_hosts.
function installed(...hosts: LaptopHost[]): void {
  for (const h of hosts) {
    saveHost(h);
    mkdirSync(hostDir(h.name), { recursive: true });
    writeFileSync(forgeKeyPath(h.name), "ssh-ed25519 AAAA key\n");
  }
  writeForgeSshConfig(renderForgeSshConfig(hosts, { knownHosts: knownHostsPath(), keyPath: forgeKeyPath }));
  writeFileSync(knownHostsPath(), "forge-local ssh-ed25519 AAAA\n");
}

const tickets = (list: object[]): ExecRule => rpcAnswers("tickets.list", { tickets: list, problems: [] });
const ticket = (id: string, status: string, sub: { inDev?: number; done?: number }) => ({
  id, title: `Ticket ${id}`, status, priority: 1, waiting: 0, held: false, lastQa: null, prs: [],
  subtasks: { ready: 0, inDev: sub.inDev ?? 0, done: sub.done ?? 0, cancelled: 0 },
});
const NOTHING = tickets([ticket("T-1", "done", { done: 2 }), ticket("T-2", "todo", {})]);
const LIMA_VM: ExecRule = {
  match: "limactl list --json forge-local", stdout: `${JSON.stringify({ name: "forge-local", status: "Running", sshLocalPort: 60022, config: { user: { name: "alice" } } })}\n`,
};
const MACHINES = (alias: string): ExecRule => ({
  match: "hc machine ls --json",
  stdout: JSON.stringify({ machines: [
    { name: `${alias}-control`, target: viaCommand(alias, "agent-control") },
    { name: "someone-else", target: "ssh elsewhere" },
  ] }),
});
const called = (ctx: FakeContext) => ctx.calls.map((c) => c.join(" "));
const asked = (ctx: FakeContext) => ctx.err_lines.filter((l) => / \[y\/N\]> $/.test(l)).map((l) => l.replace(/ \[y\/N\]> $/, ""));

test("a local host with no work left is removed after yes, and kept after no", async () => {
  installed(LOCAL, ACME);
  const no = fakeContext({ rules: [NOTHING, LIMA_VM, MACHINES("forge-local")], answers: [false] });
  assert.equal(await cmdRemove(no, { host: "forge-local" }), 1);
  assert.ok(!called(no).some((c) => c.startsWith("limactl delete") || c.startsWith("hc machine rm")), called(no).join("\n"));
  assert.ok(existsSync(hostDir("forge-local")));
  assert.deepEqual(loadHosts().map((h) => h.name), ["forge-local", "forge-acme"]);

  const yes = fakeContext({ rules: [NOTHING, LIMA_VM, MACHINES("forge-local")], answers: [true] });
  assert.equal(await cmdRemove(yes, { host: "forge-local" }), 0);
  assert.deepEqual(asked(yes), ["Remove forge-local from this machine?"]);
  // What will be deleted is shown before the question.
  const shown = yes.out_lines.join("\n");
  assert.match(shown, /limactl delete/);
  assert.ok(shown.includes(hostDir("forge-local")), shown);
  assert.ok(shown.includes("forge-local-control"), shown);
  const c = called(yes);
  assert.ok(c.includes("limactl delete --force forge-local"), c.join("\n"));
  assert.ok(c.includes("hc machine rm forge-local-control"), c.join("\n"));
  assert.ok(!c.includes("hc machine rm someone-else"), c.join("\n"));
  assert.ok(c.some((x) => x.startsWith(`ssh-keygen -R forge-local -f ${knownHostsPath()}`)), c.join("\n"));
  assert.equal(existsSync(hostDir("forge-local")), false);
  assert.deepEqual(loadHosts().map((h) => h.name), ["forge-acme"]);
  const ssh = readFileSync(forgeSshConfigPath(), "utf8");
  assert.doesNotMatch(ssh, /^Host forge-local$/m);
  assert.match(ssh, /^Host forge-acme$/m);
});

test("a host with work not fetched is refused, naming the ticket; --force asks once more", async () => {
  installed(ACME);
  const work = tickets([ticket("T-7", "human-review", { done: 1 }), ticket("T-8", "done", { done: 3 }), ticket("T-9", "dev", { inDev: 1 })]);
  const refused = fakeContext({ rules: [work, MACHINES("forge-acme")], answers: [true] });
  await assert.rejects(cmdRemove(refused, { host: "forge-acme" }), (e: Error) =>
    /T-7/.test(e.message) && /T-9/.test(e.message) && !/T-8/.test(e.message) && /forge fetch T-7/.test(e.message) && /--force/.test(e.message));
  assert.deepEqual(asked(refused), []);
  assert.ok(loadHosts().some((h) => h.name === "forge-acme"));

  const forced = fakeContext({ rules: [work, MACHINES("forge-acme")], answers: [true, true] });
  assert.equal(await cmdRemove(forced, { host: "forge-acme", force: true }), 0);
  const q = asked(forced);
  assert.equal(q.length, 2, q.join("\n"));
  assert.match(q[0], /T-7.*T-9/);
  assert.equal(q[1], "Remove forge-acme from this machine?");
  assert.deepEqual(loadHosts(), []);
});

test("a host that does not answer is refused without --force, exit 2", async () => {
  installed(ACME);
  const ctx = fakeContext({ rules: [rpcFails("tickets.list", 255, "ssh: connect to host 203.0.113.10: Connection refused")], answers: [true] });
  assert.equal(await cmdRemove(ctx, { host: "forge-acme" }), 2);
  assert.match(ctx.err_lines.join("\n"), /cannot tell/);
  assert.ok(loadHosts().some((h) => h.name === "forge-acme"));
});

test("a remote host's removal runs nothing on it, and lists what forge installed there", async () => {
  installed(ACME);
  const ctx = fakeContext({ rules: [NOTHING, MACHINES("forge-acme")], answers: [true] });
  assert.equal(await cmdRemove(ctx, { host: "forge-acme" }), 0);
  // ssh-keygen -R edits forge's known_hosts here; only ssh reaches the host.
  const onHost = called(ctx).filter((c) => c.startsWith("ssh ") && (c.includes(" forge-acme ") || c.includes("203.0.113.10")));
  assert.deepEqual(onHost.map((c) => c.split(" -- ")[1]), ["'forge-host' 'rpc'"]);
  const out = ctx.out_lines.join("\n");
  assert.match(out, /forge-acme itself was not changed\. forge installed there: /);
  assert.match(out, /Incus/);
});

// A host installed before forge project: forge rpc refuses its tickets, and it has none.
test("a host without a project has no work left: removed after yes", async () => {
  installed(ACME);
  const ctx = fakeContext({ rules: [rpcRefuses("tickets.list", "refused", "no project on this host: forge project"), MACHINES("forge-acme")], answers: [true] });
  assert.equal(await cmdRemove(ctx, { host: "forge-acme" }), 0);
  assert.doesNotMatch(ctx.err_lines.join("\n"), /cannot tell/);
});

test("without a terminal nothing is removed", async () => {
  installed(LOCAL);
  const ctx = fakeContext({ rules: [NOTHING, LIMA_VM, MACHINES("forge-local")], tty: false });
  await assert.rejects(cmdRemove(ctx, { host: "forge-local" }), (e: Error) =>
    /nothing was removed: forge asks before deleting, and got no answer/.test(e.message) && /Usage: forge remove/.test(e.message));
  assert.ok(!called(ctx).some((c) => c.startsWith("limactl delete") || c.startsWith("hc machine rm") || c.startsWith("ssh-keygen -R")));
  assert.ok(existsSync(hostDir("forge-local")));
});

// Recette #236 : un hôte dont le playbook n'a jamais tourné n'a rien de forge.
test("a host whose playbook never ran is not said to hold what forge installs", async () => {
  installed({ ...ACME, done: [] });
  const ctx = fakeContext({ rules: [MACHINES("forge-acme")], answers: [true] });
  assert.equal(await cmdRemove(ctx, { host: "forge-acme" }), 0);
  const out = ctx.out_lines.join("\n");
  assert.match(out, /forge-acme itself was not changed: forge's playbook never ran there\./);
  assert.doesNotMatch(out, /Incus/);
});

// #232 : un hôte cloud dont l'état OpenTofu garde des ressources est refusé,
// avec la commande qui les détruit ; détruites, forge remove l'oublie.
const CLOUD: LaptopHost = {
  name: "forge-dev", kind: "cloud", address: "203.0.113.20", relayAddress: "203.0.113.21", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/dev", exposure: "public", done: ["vm", "inventory", "playbook", "ssh", "claude", "relay"],
};
test("a cloud host with AWS resources is refused with forge cloud destroy; once they are destroyed it is removed", async () => {
  installed(CLOUD);
  const state = join(hostDir("forge-dev"), "terraform.tfstate");
  writeFileSync(state, JSON.stringify({ version: 4, resources: [{ type: "aws_instance", name: "dev" }] }));
  const refused = fakeContext({ rules: [MACHINES("forge-dev")], answers: [true] });
  assert.equal(await cmdRemove(refused, { host: "forge-dev" }), 1);
  assert.match(refused.err_lines.join("\n"), /forge cloud destroy --host forge-dev/);
  assert.ok(loadHosts().some((h) => h.name === "forge-dev"));

  writeFileSync(state, JSON.stringify({ version: 4, resources: [] }));
  const ctx = fakeContext({ rules: [MACHINES("forge-dev")], answers: [true] });
  assert.equal(await cmdRemove(ctx, { host: "forge-dev" }), 0);
  assert.deepEqual(loadHosts(), []);
});

// #231 : le conseil dit la vraie suite (récupérer, puis --force), et la
// connexion partagée est fermée avant que l'alias soit oublié.
test("the refusal says fetch, then --force, since fetching does not lift it", async () => {
  installed(ACME);
  const work = tickets([ticket("T-7", "human-review", { done: 1 })]);
  const ctx = fakeContext({ rules: [work, MACHINES("forge-acme")], answers: [] });
  await assert.rejects(cmdRemove(ctx, { host: "forge-acme" }), (e: Error) =>
    /forge fetch T-7/.test(e.message) && /then forge remove --host forge-acme --force/.test(e.message));
});

test("the shared SSH connection is closed before the alias is forgotten", async () => {
  installed(ACME);
  const ctx = fakeContext({ rules: [NOTHING, MACHINES("forge-acme")], answers: [true] });
  assert.equal(await cmdRemove(ctx, { host: "forge-acme" }), 0);
  const c = called(ctx);
  const exit = c.findIndex((x) => x.startsWith("ssh -F ") && x.endsWith(" -O exit forge-acme"));
  assert.ok(exit >= 0, c.join("\n"));
  assert.ok(exit < c.findIndex((x) => x.startsWith("ssh-keygen -R")), c.join("\n"));
});
