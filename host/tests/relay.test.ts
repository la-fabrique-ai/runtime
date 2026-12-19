import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { proxyPlan } from "../../shared/src/system/ipv4.ts";
import { desiredAcl, desiredRelayAcl, desiredRelayProfile, desiredStrictAcl, desiredVmAcl } from "../src/services/incus/objects.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { RELAY_KEY, RELAY_RECIPE, checkKey, convergeRelay, installKey, keyPresent } from "../src/services/relay/relay.ts";
import { addressIn, parseAddress } from "../../shared/src/system/ipv4.ts";
import { relayKeyCommand } from "../src/commands/team/relay-key.ts";

process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "forge-relay-"));
const plan = proxyPlan("10.77.0.1/24", 0);
const names = { slot: 0, proxyAcl: "forge-proxy", strictAcl: "forge-egress-strict", relayAcl: "forge-relay" };
const profile = desiredRelayProfile(loadConfig(join(process.env.XDG_CONFIG_HOME, "none.json")), names, { lowLevel: true });
const nic: Record<string, string> = { ...profile.devices.eth0, "ipv4.address": plan.relayAddress };

const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs1", format: "pem" }) as string;
const ed = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }) as string;

function setup(opts: { proxy?: boolean } = {}) {
  const fake = FakeIncus.withRuntime();
  fake.addProfile("agent-forge", "forge-relay", { devices: { eth0: nic } });
  if (opts.proxy ?? true) fake.addInstance("agent-forge", "forge-proxy", { status: "Running", config: { "user.forge.proxy_recipe": "1" } });
  return fake;
}
const inst = (fake: FakeIncus) => fake.instances.get("agent-forge")!.get("forge-relay")!;
const joined = (c: { calls: string[][] }) => c.calls.map((x) => x.join(" "));

// What the relay may reach: the relay ACL (rule 1: a container, a network).
test("the relay's ACL reaches the proxy's relay port and DHCP only, and its NIC rejects everything else", () => {
  assert.deepEqual(desiredRelayAcl(plan).egress, [
    { action: "allow", state: "enabled", protocol: "tcp", destination: "10.77.0.2", destination_port: "3129" },
    { action: "allow", state: "enabled", protocol: "udp", destination: "10.77.0.1", destination_port: "67" }]);
  assert.equal(nic["security.acls"], "forge-relay");
  assert.equal(nic["security.acls.default.egress.action"], "reject");
  assert.equal(nic["security.acls.default.ingress.action"], "reject");
  // A strict executor does not inherit the relay's port; the relay does not inherit the human's.
  assert.ok(desiredStrictAcl(plan).egress.every((r) => r.destination_port !== "3129"));
  assert.ok(desiredRelayAcl(plan).egress.every((r) => r.destination_port !== "3128"));
});

test("a missing relay is launched on the proxy's relay port, given a private key folder, and stamped last", async () => {
  const fake = setup();
  const c = fakeContext({ incus: fake });
  assert.deepEqual(await convergeRelay(c, { plan, nic }), { outcome: "created" });
  const calls = joined(c).filter((x) => !x.includes(" list "));
  assert.match(calls[0], /^incus --project agent-forge launch images:ubuntu\/26\.04 forge-relay --profile forge-relay /);
  assert.ok(calls[0].includes("environment.HTTPS_PROXY=http://10.77.0.2:3129"));
  assert.ok(!calls[0].includes(":3128"));
  assert.ok(calls.some((x) => x.includes("install -d -m 700")));
  assert.equal(calls.at(-1), "incus --project agent-forge config set forge-relay user.forge.relay_recipe=" + RELAY_RECIPE);
  const again = fakeContext({ incus: fake });
  assert.deepEqual(await convergeRelay(again, { plan, nic }), { outcome: "unchanged" });
});

// Boundary: the key's voies d'entrée (rule 1), one test per way it could leak.
test("the key reaches the relay on stdin only: never in an argument, never in the answer or the errors", async () => {
  const fake = setup();
  await convergeRelay(fakeContext({ incus: fake }), { plan, nic });
  const c = fakeContext({ incus: fake });
  await installKey(c, rsa);
  const all = c.calls.map((x) => x.join("\n")).join("\n");
  assert.ok(!all.includes("PRIVATE KEY") && !all.includes(rsa.split("\n")[1]));
  const i = c.calls.findIndex((x) => x.includes("sh") && x.includes(RELAY_KEY));
  assert.ok(i >= 0);
  assert.equal(c.execOptions[i]?.input, rsa);
  assert.match(c.calls[i].join(" "), /umask 077/);
  // No file of the host holds it: the only pushes are files that are not the key.
  assert.ok(!c.calls.some((x) => x.includes("push") && x.some((a) => a.includes("app-key"))));
  assert.equal([...fake.files.values()].some((f) => f.content.includes("PRIVATE KEY")), false);
});

test("the command answers installed:true and prints nothing of the key", async () => {
  const fake = setup();
  await convergeRelay(fakeContext({ incus: fake }), { plan, nic });
  const c = fakeContext({ incus: fake });
  assert.equal(await relayKeyCommand(c, [], { stdin: async () => rsa }), 0);
  assert.deepEqual(c.out_lines.map((l) => JSON.parse(l)), [{ version: 1, installed: true }]);
  assert.ok(![...c.out_lines, ...c.err_lines].join("\n").includes("KEY"));
  const check = fakeContext({ incus: fake, rules: [{ match: "test -s", code: 0 }] });
  assert.equal(await relayKeyCommand(check, ["check"], {}), 0);
  assert.deepEqual(JSON.parse(check.out_lines[0]), { version: 1, installed: true });
  await assert.rejects(relayKeyCommand(c, ["a-key-in-argv"], {}), /on stdin/);
});

test("a file that is not an RSA private key is refused without echoing it, and nothing is sent", async () => {
  for (const bad of ["not a key SECRET-WORDS", ed, "", "x".repeat(40_000)]) {
    assert.throws(() => checkKey(bad), (e: Error) => !e.message.includes("SECRET-WORDS") && !e.message.includes("PRIVATE"));
  }
  const fake = setup();
  await convergeRelay(fakeContext({ incus: fake }), { plan, nic });
  const c = fakeContext({ incus: fake });
  await assert.rejects(installKey(c, ed), /RSA/);
  assert.ok(!c.calls.some((x) => x.includes("sh")));
});

test("a host without forge-proxy refuses: no open-egress fallback, and nothing is written", async () => {
  const fake = setup({ proxy: false });
  const c = fakeContext({ incus: fake });
  await assert.rejects(installKey(c, rsa), /forge-proxy/);
  assert.ok(!c.calls.some((x) => x.includes("sh")));
  const old = setup();
  old.serverVersion = "6.0.0";
  const c2 = fakeContext({ incus: old });
  await assert.rejects(keyPresent(c2), /no open-egress fallback/);
  assert.ok(!c2.calls.some((x) => x.includes("exec")));
});

test("a recipe bump makes the new relay before the old one goes, and carries the key and the App's id across without a file of the host", async () => {
  const fake = setup();
  await convergeRelay(fakeContext({ incus: fake }), { plan, nic });
  fake.files.set(`agent-forge/forge-relay${RELAY_KEY}`, { content: rsa } as never);
  fake.files.set("agent-forge/forge-relay/etc/forge-relay/app-id", { content: "4242" } as never);
  inst(fake).config["user.forge.relay_recipe"] = "0";
  const c = fakeContext({ incus: fake });
  assert.deepEqual(await convergeRelay(c, { plan, nic }), { outcome: "updated" });
  const calls = joined(c);
  const aside = calls.findIndex((x) => x.includes("rename forge-relay forge-relay-previous"));
  const launch = calls.findIndex((x) => x.includes(" launch "));
  const del = calls.findIndex((x) => x.includes("delete forge-relay-previous"));
  const write = c.calls.findIndex((x) => x.includes(RELAY_KEY) && x.includes("sh"));
  const writeId = c.calls.findIndex((x) => x.includes("/etc/forge-relay/app-id") && x.includes("sh"));
  assert.ok(aside >= 0 && launch > aside && write > launch && del > write && del > writeId);
  assert.equal(c.execOptions[write]?.input, rsa);
  assert.equal(c.execOptions[writeId]?.input, "4242");
  assert.ok(calls[launch].includes("-d eth0,ipv4.address=10.77.0.9"));
  assert.equal(fake.instances.get("agent-forge")!.has("forge-relay-previous"), false);
  assert.ok(!c.err_lines.join("").includes("PRIVATE") && !c.out_lines.join("").includes("PRIVATE"));
});

// A machine of states (rule 3), and the key (rule 1): a creation that fails loses nothing.
test("a creation that fails leaves the old relay running with its key and App id, and nothing of the new one", async () => {
  const fake = setup();
  await convergeRelay(fakeContext({ incus: fake }), { plan, nic });
  fake.files.set(`agent-forge/forge-relay${RELAY_KEY}`, { content: rsa } as never);
  fake.files.set("agent-forge/forge-relay/etc/forge-relay/app-id", { content: "4242" } as never);
  inst(fake).config["user.forge.relay_recipe"] = "0";
  // The new one launches, then fails to become ready.
  const c = fakeContext({ incus: fake, rules: [{ match: "systemctl is-system-running --wait", code: 1, stderr: "boom" }] });
  await assert.rejects(convergeRelay(c, { plan, nic }), /back in place/);
  const instances = fake.instances.get("agent-forge")!;
  assert.deepEqual([...instances.keys()].filter((n) => n.startsWith("forge-relay")), ["forge-relay"]);
  assert.equal(inst(fake).status, "Running");
  assert.equal(inst(fake).config["user.forge.relay_recipe"], "0");
  assert.equal(fake.files.get(`agent-forge/forge-relay${RELAY_KEY}`)?.content, rsa);
  assert.equal(fake.files.get("agent-forge/forge-relay/etc/forge-relay/app-id")?.content, "4242");
  assert.ok(!c.err_lines.join("").includes("PRIVATE"));
});

test("a launch that fails (no new instance exists) still brings the old relay back, running, with its key", async () => {
  const fake = setup();
  await convergeRelay(fakeContext({ incus: fake }), { plan, nic });
  fake.files.set(`agent-forge/forge-relay${RELAY_KEY}`, { content: rsa } as never);
  inst(fake).config["user.forge.relay_recipe"] = "0";
  const c = fakeContext({ incus: fake, rules: [{ match: "launch", code: 1, stderr: "Error: image not found" }] });
  await assert.rejects(convergeRelay(c, { plan, nic }), /back in place/);
  assert.deepEqual([...fake.instances.get("agent-forge")!.keys()].filter((n) => n.startsWith("forge-relay")), ["forge-relay"]);
  assert.equal(inst(fake).status, "Running");
  assert.equal(fake.files.get(`agent-forge/forge-relay${RELAY_KEY}`)?.content, rsa);
});

test("a replacement that a crash cut short is settled by the next run: the old relay back, or gone once the new one is finished", async () => {
  const fake = setup();
  await convergeRelay(fakeContext({ incus: fake }), { plan, nic });
  fake.files.set(`agent-forge/forge-relay${RELAY_KEY}`, { content: rsa } as never);
  // Cut after the old one was put aside and the new one half made (no stamp).
  const all = fake.instances.get("agent-forge")!;
  inst(fake).status = "Stopped";
  all.set("forge-relay-previous", { ...inst(fake), name: "forge-relay-previous" });
  fake.files.set(`agent-forge/forge-relay-previous${RELAY_KEY}`, { content: rsa } as never);
  fake.files.delete(`agent-forge/forge-relay${RELAY_KEY}`);
  inst(fake).config = {};
  await convergeRelay(fakeContext({ incus: fake }), { plan, nic });
  assert.equal(all.has("forge-relay-previous"), false);
  assert.equal(fake.files.get(`agent-forge/forge-relay${RELAY_KEY}`)?.content, rsa);
  // The new one was finished: the old one is only removed.
  all.set("forge-relay-previous", { ...inst(fake), name: "forge-relay-previous" });
  await convergeRelay(fakeContext({ incus: fake }), { plan, nic });
  assert.equal(all.has("forge-relay-previous"), false);
  assert.equal(inst(fake).config["user.forge.relay_recipe"], String(RELAY_RECIPE));
});

// Another container never reaches the relay's port: each sender's ACL closes proxy:3129 (rule 1).
test("the open and VM executors' ACLs reject the proxy's relay port, and the strict one does not allow it", () => {
  const inRange = (acl: { egress: Record<string, string>[] }) => acl.egress.filter((r) => r.action === "reject" && !r.protocol);
    const proxy = parseAddress(plan.proxyAddress)!;
  for (const acl of [desiredAcl(), desiredVmAcl("10.77.0.1")]) {
    const covered = inRange(acl).some((r) => r.destination.split(",").some((range) => range.includes("/") && addressIn(proxy, range)));
    assert.ok(covered, JSON.stringify(acl.egress));
  }
  assert.ok(desiredStrictAcl(plan).egress.every((r) => r.destination_port !== "3129"));
});

test("a key that exists but cannot be read is never thrown away by a recreation", async () => {
  const fake = setup();
  await convergeRelay(fakeContext({ incus: fake }), { plan, nic });
  inst(fake).config["user.forge.relay_recipe"] = "0";
  const c = fakeContext({ incus: fake });
  await assert.rejects(convergeRelay(c, { plan, nic }), /could not be read/);
  assert.ok(!joined(c).some((x) => x.includes("delete forge-relay")));
});

test("a PEM with anything around its block is refused", () => {
  assert.throws(() => checkKey(rsa + "trailing"), /PEM/);
  assert.doesNotThrow(() => checkKey(rsa));
});
