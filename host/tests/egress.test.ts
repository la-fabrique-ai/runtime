import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { ForgeError } from "../../shared/src/system/context.ts";
import { cmdEgress } from "../src/commands/runtime/egress.ts";

const dir = mkdtempSync(join(tmpdir(), "forge-egress-"));
process.env.XDG_CONFIG_HOME = dir;
const PROJECT = "agent-forge";
const NAME = "agent-o-r";
const OPEN_NIC = {
  type: "nic", network: "forgebr0", "security.acls": "forge-egress", "security.acls.default.egress.action": "allow",
};
const STRICT_NIC = {
  ...OPEN_NIC, "security.acls": "forge-egress-strict",
  "security.acls.default.egress.action": "reject", "security.acls.default.ingress.action": "reject",
};

// `mode` is the container's effective eth0: "open" is the old direct rule of a container made before
// every container went behind the proxy, "manual" a hand-made one.
function setup(opts: { mode?: "open" | "strict" | "manual"; status?: "Running" | "Stopped"; version?: string } = {}) {
  const fake = FakeIncus.withRuntime();
  if (opts.version) fake.serverVersion = opts.version;
  fake.networks.set("forgebr0", { name: "forgebr0", description: "", config: {}, type: "bridge", managed: true });
  fake.addProfile(PROJECT, "agent-forge", { devices: { eth0: OPEN_NIC } });
  fake.acls.set("forge-egress-strict", { name: "forge-egress-strict", description: "", config: {}, ingress: [], egress: [] });
  fake.addInstance(PROJECT, "forge-proxy", { config: { "user.forge.proxy_recipe": "1" }, ipv4: "10.77.0.2" });
  const mode = opts.mode ?? "open";
  fake.addInstance(PROJECT, NAME, {
    status: opts.status ?? "Stopped",
    profiles: ["agent-forge"],
    config: { "user.forge.repo": "o/r" },
    devices: mode === "strict" ? { eth0: STRICT_NIC } : mode === "manual" ? { eth0: { ...OPEN_NIC, "security.acls": "mine" } } : {},
    ipv4: "10.77.0.57",
  });
  return { fake, ctx: fakeContext({ incus: fake }) };
}
const cmds = (ctx: { calls: string[][] }) => ctx.calls.map((c) => c.join(" "));
const writes = (ctx: { calls: string[][] }) => cmds(ctx).filter((c) => / config (set|unset|device) /.test(c));

test("without a mode it prints the effective egress, and for a container behind the proxy the allowlist, never creating it", async () => {
  const path = join(dir, "agent-forge", "egress-allowlist");
  const { ctx } = setup({ mode: "strict" });
  assert.equal(await cmdEgress(ctx, "o/r"), 0);
  assert.equal(ctx.out_lines[0], "o/r: strict");
  assert.ok(ctx.out_lines[1].includes(path) && ctx.out_lines[1].includes("not created"), ctx.out_lines[1]);
  assert.equal(existsSync(path), false);
  assert.deepEqual(ctx.err_lines, []);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "example.com\n.example.org\n");
  try {
    const again = setup({ mode: "strict" });
    await cmdEgress(again.ctx, "o/r");
    assert.ok(again.ctx.out_lines[1].includes("2 entries"), again.ctx.out_lines[1]);
  } finally {
    rmSync(path);
  }
});

test("a container still on the old direct rule is reported with the way behind the proxy; a hand-made eth0 is named", async () => {
  const open = setup();
  await cmdEgress(open.ctx, "o/r");
  assert.deepEqual(open.ctx.out_lines, ["o/r: open"]);
  assert.match(open.ctx.err_lines.join("\n"), /forge egress o\/r strict/);
  const manual = setup({ mode: "manual" });
  await cmdEgress(manual.ctx, "o/r");
  assert.equal(manual.ctx.out_lines[0], "o/r: ?");
  assert.match(manual.ctx.err_lines.join("\n"), /neither the proxy rule/);
});

test("a running container is refused: stop it first", async () => {
  const { ctx } = setup({ status: "Running" });
  await assert.rejects(() => cmdEgress(ctx, "o/r", "strict"), /is running/);
  assert.deepEqual(writes(ctx), []);
});

test("→ strict on a stopped old container: the override first, then the environment, and no marker", async () => {
  const { fake, ctx } = setup();
  assert.equal(await cmdEgress(ctx, "o/r", "strict"), 0);
  const w = writes(ctx);
  assert.equal(w.length, 2);
  assert.equal(w[0], `incus --project agent-forge config device override ${NAME} eth0 security.acls=forge-egress-strict ` +
    "security.acls.default.egress.action=reject security.acls.default.ingress.action=reject");
  assert.ok(w[1].startsWith(`incus --project agent-forge config set ${NAME} environment.HTTP_PROXY=http://10.77.0.2:3128`));
  const inst = fake.instances.get(PROJECT)!.get(NAME)!;
  assert.equal(inst.config["environment.NODE_USE_ENV_PROXY"], "1");
  assert.equal(inst.devices.eth0["security.acls"], "forge-egress-strict");
  assert.equal(inst.config["user.forge.egress"], undefined);
});

test("→ strict with a local eth0 already there uses device set", async () => {
  // A local eth0 that still has the open ACL (e.g. left by a half-done switch).
  const again = setup();
  again.fake.instances.get(PROJECT)!.get(NAME)!.devices.eth0 = { ...OPEN_NIC };
  await cmdEgress(again.ctx, "o/r", "strict");
  const w = writes(again.ctx);
  assert.ok(w[0].includes(`config device set ${NAME} eth0`), w[0]);
});

test("→ strict checks the gate, the ACL and the proxy first", async () => {
  const gate = setup({ version: "7.0.1" });
  await assert.rejects(() => cmdEgress(gate.ctx, "o/r", "strict"), ForgeError);
  assert.deepEqual(writes(gate.ctx), []);
  const noAcl = setup();
  noAcl.fake.acls.delete("forge-egress-strict");
  await assert.rejects(() => cmdEgress(noAcl.ctx, "o/r", "strict"), /ACL forge-egress-strict/);
  assert.deepEqual(writes(noAcl.ctx), []);
});

test("a hand-made eth0 override is refused, not overwritten", async () => {
  const { ctx } = setup({ mode: "manual" });
  await assert.rejects(() => cmdEgress(ctx, "o/r", "strict"), /eth0/);
  assert.deepEqual(writes(ctx), []);
});

test("asking for the current rule changes nothing", async () => {
  const { ctx } = setup({ mode: "strict" });
  assert.equal(await cmdEgress(ctx, "o/r", "strict"), 0);
  assert.deepEqual(writes(ctx), []);
});

// The way back to a direct rule: it does not exist, whatever is typed.
test("open and any unknown mode change nothing", async () => {
  for (const word of ["open", "loose"]) {
    const { ctx } = setup({ mode: "strict" });
    await assert.rejects(() => cmdEgress(ctx, "o/r", word), ForgeError);
    assert.deepEqual(writes(ctx), []);
  }
});

const LOG = [
  "1760745600.123 10.77.0.57 api.anthropic.com 443 TCP_TUNNEL/200 3901",
  "garbage",
  "1760745660.000 10.77.0.99 example.org 443 TCP_DENIED/403 3870",
].join("\n");

test("log maps addresses to container names and filters by repo", async () => {
  const c = fakeContext({ incus: setup({ status: "Running" }).fake, rules: [{ match: "tail -c 3145728 /var/log/squid/access.log", stdout: LOG }] });
  assert.equal(await cmdEgress(c, "log"), 0);
  assert.match(c.out_lines[1], /\sagent-o-r\s+allowed\s/);
  assert.match(c.out_lines[2], /\s10\.77\.0\.99\s+denied\s/);
  assert.equal(c.out_lines.length, 3);

  const f = fakeContext({ incus: setup({ status: "Running" }).fake, rules: [{ match: "tail -c 3145728 /var/log/squid/access.log", stdout: LOG }] });
  await cmdEgress(f, "log", "o/r");
  assert.equal(f.out_lines.length, 2);
  assert.ok(f.out_lines[1].includes("agent-o-r"));
});

// Incus 7.0.2 ne liste plus le bail d'un container arrêté : forge retient
// lui-même l'adresse d'un container au démarrage (user.forge.ipv4).
test("log names a stopped container through the address forge recorded at its start", async () => {
  const { fake } = setup({ status: "Stopped" });
  const c = fakeContext({ incus: fake, rules: [{ match: "tail -c 3145728 /var/log/squid/access.log", stdout: LOG }] });
  await cmdEgress(c, "log", "o/r");
  assert.equal(c.out_lines.length, 1, "no lease and nothing recorded: the line is not this container's");
  fake.instances.get(PROJECT)!.get(NAME)!.config["user.forge.ipv4"] = "10.77.0.57";
  const named = fakeContext({ incus: fake, rules: [{ match: "tail -c 3145728 /var/log/squid/access.log", stdout: LOG }] });
  await cmdEgress(named, "log", "o/r");
  assert.equal(named.out_lines.length, 2);
  assert.match(named.out_lines[1], /\sagent-o-r\s+allowed\s/);
});

test("log: an instance's current address wins over a lease naming another host", async () => {
  const { fake } = setup({ status: "Running" });
  const leases = JSON.stringify([{ hostname: "someone-else", address: "10.77.0.57" }, { hostname: "gone", address: "10.77.0.99" }]);
  const c = fakeContext({ incus: fake, rules: [{ match: "tail -c 3145728 /var/log/squid/access.log", stdout: LOG }, { match: "list-leases", stdout: leases }] });
  await cmdEgress(c, "log");
  assert.match(c.out_lines[1], /\sagent-o-r\s/);
  assert.match(c.out_lines[2], /\sgone\s+denied\s/);
});

test("log: a lease without a real hostname (dnsmasq's \"*\") leaves the address as is", async () => {
  const leases = JSON.stringify([{ hostname: "*", address: "10.77.0.99" }, { hostname: "", address: "10.77.0.57" }]);
  const c = fakeContext({ incus: setup({ status: "Stopped" }).fake,
    rules: [{ match: "tail -c 3145728 /var/log/squid/access.log", stdout: LOG }, { match: "list-leases", stdout: leases }] });
  await cmdEgress(c, "log");
  assert.match(c.out_lines[1], /\s10\.77\.0\.57\s+allowed\s/);
  assert.match(c.out_lines[2], /\s10\.77\.0\.99\s+denied\s/);
});

test("log: a failed lease listing is not fatal", async () => {
  const c = fakeContext({ incus: setup({ status: "Running" }).fake,
    rules: [{ match: "tail -c 3145728 /var/log/squid/access.log", stdout: LOG }, { match: "list-leases", code: 1, stderr: "boom" }] });
  assert.equal(await cmdEgress(c, "log"), 0);
  assert.match(c.out_lines[1], /\sagent-o-r\s/);
});

test("log strips control characters (C0, DEL, C1) from every field it prints", async () => {
  const evil = "1760745600.1 10.77.0.57 ev\x1b[2J\x1b]0;pwned\x07il\x7f\u009b31m.example 443 TCP_DENIED/403 10";
  const c = fakeContext({ incus: setup().fake, rules: [{ match: "tail -c 3145728 /var/log/squid/access.log", stdout: evil }] });
  await cmdEgress(c, "log");
  assert.equal(c.out_lines.length, 2);
  assert.ok(!/[\x00-\x1f\x7f-\x9f]/.test(c.out_lines.join("")), JSON.stringify(c.out_lines));
  assert.match(c.out_lines[1], /\sev\[2J\]0;pwnedil31m\.example\s+443\s+10$/);
});

test("log without a proxy names forge setup", async () => {
  const c = fakeContext({ incus: setup().fake, rules: [{ match: "tail -c 3145728 /var/log/squid/access.log", code: 1, stderr: "Instance not found" }] });
  await assert.rejects(() => cmdEgress(c, "log"), /is not reachable/);
});
