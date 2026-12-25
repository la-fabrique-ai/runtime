import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { proxyPlan } from "../../shared/src/system/ipv4.ts";
import { egressNames } from "../src/services/incus/objects.ts";
import {
  ENV_KEYS, PROXY_FILES, aptConf, applyStrictSettings, dockerDropIn, egressAfterStart,
  egressBeforeStart, instanceEnv, mavenSettings, profileScript, proxyEnv, requireStrictRuntime, strictLaunchArgs,
} from "../src/services/egress/strict.ts";

// The default config (10.77.0.1/24) applies: no config file in the temp dir.
process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "forge-strict-"));
const plan = proxyPlan("10.77.0.1/24", 0);
const PROJECT = "agent-forge";
const key = (path: string) => `${PROJECT}/web${path}`;

const OPEN_NIC = {
  type: "nic", network: "forgebr0", "security.acls": "forge-egress",
  "security.acls.default.egress.action": "allow", "security.acls.default.ingress.action": "reject",
};
const STRICT_NIC = {
  ...OPEN_NIC, "security.acls": "forge-egress-strict", "security.acls.default.egress.action": "reject",
};

// `nic` is the effective eth0 of web: "open" is the old direct rule of a container made before every
// container went behind the proxy, "manual" a hand-made one, neither.
function setup(opts: {
  proxy?: "none" | "running" | "stopped"; acl?: boolean; nic?: "open" | "strict" | "manual";
} = {}) {
  const fake = FakeIncus.withRuntime();
  fake.addProfile(PROJECT, "agent-forge", { devices: { eth0: OPEN_NIC } });
  const proxy = opts.proxy ?? "running";
  if (proxy !== "none") {
    fake.addInstance(PROJECT, "forge-proxy", {
      status: proxy === "running" ? "Running" : "Stopped", config: { "user.forge.proxy_recipe": "1" },
    });
  }
  if (opts.acl ?? true) {
    fake.acls.set("forge-egress-strict", { name: "forge-egress-strict", description: "", config: {}, ingress: [], egress: [] });
  }
  const nic = opts.nic ?? "open";
  fake.addInstance(PROJECT, "web", {
    profiles: ["agent-forge"],
    config: {},
    devices: nic === "strict" ? { eth0: { ...STRICT_NIC } } : nic === "manual" ? { eth0: { ...OPEN_NIC, "security.acls": "mine" } } : {},
  });
  return { fake, ctx: fakeContext({ incus: fake }) };
}
const cmds = (ctx: { calls: string[][] }) => ctx.calls.map((c) => c.join(" "));
// What a call changes in Incus; the agent's own files go through one `node -e` exec, idempotent.
const writes = (ctx: { calls: string[][] }) =>
  cmds(ctx).filter((c) => / (file push|config set|exec) /.test(c) && !c.includes("test -e") && !c.includes(" node -e "));

test("the proxy environment, both letter cases, Node's switch and the loopback exceptions", () => {
  assert.deepEqual(proxyEnv(plan), {
    HTTP_PROXY: "http://10.77.0.2:3128", HTTPS_PROXY: "http://10.77.0.2:3128", http_proxy: "http://10.77.0.2:3128",
    https_proxy: "http://10.77.0.2:3128", NO_PROXY: "localhost,127.0.0.1,::1", no_proxy: "localhost,127.0.0.1,::1",
    NODE_USE_ENV_PROXY: "1",
  });
  assert.deepEqual(ENV_KEYS, Object.keys(instanceEnv(plan)).map((k) => `environment.${k}`));
});

test("the launch arguments override eth0 three times, then set the environment, and write no marker", () => {
  const a = strictLaunchArgs(plan, egressNames("agent-forge"));
  assert.deepEqual(a.slice(0, 6), ["-d", "eth0,security.acls=forge-egress-strict", "-d", "eth0,security.acls.default.egress.action=reject",
    "-d", "eth0,security.acls.default.ingress.action=reject"]);
  assert.ok(a.includes("environment.HTTPS_PROXY=http://10.77.0.2:3128"));
  assert.equal(a.filter((x) => x === "-c").length, ENV_KEYS.length);
  assert.ok(!a.some((x) => x.startsWith("user.forge.egress")));
});

test("applyStrictSettings writes the keys and the four files, then restarts the Docker user daemon", async () => {
  const { fake, ctx } = setup();
  await applyStrictSettings(ctx, "web", plan);
  const inst = fake.instances.get(PROJECT)!.get("web")!;
  for (const [k, v] of Object.entries(instanceEnv(plan))) assert.equal(inst.config[`environment.${k}`], v);
  assert.equal(cmds(ctx).filter((c) => c.includes("config set web")).length, 1);
  const env = proxyEnv(plan);
  assert.deepEqual(fake.files.get(key(PROXY_FILES.profile)), { content: profileScript(instanceEnv(plan)), uid: "0", gid: "0", mode: "644" });
  assert.deepEqual(fake.files.get(key(PROXY_FILES.apt)), { content: aptConf(plan), uid: "0", gid: "0", mode: "644" });
  assert.deepEqual(fake.files.get(key(PROXY_FILES.docker)), { content: dockerDropIn(env), uid: "0", gid: "0", mode: "644" });
  assert.deepEqual(fake.files.get(key(PROXY_FILES.maven)), { content: mavenSettings(plan), uid: "0", gid: "0", mode: "644" });
  assert.ok(cmds(ctx).some((c) => c.includes("systemctl --user daemon-reload && systemctl --user restart docker")));
});

test("the Docker drop-in is a system-wide user drop-in under /etc, not in aiuser's home", () => {
  assert.equal(PROXY_FILES.docker, "/etc/systemd/user/docker.service.d/agent-forge-proxy.conf");
});

// The files of the agent's own home (Docker's client file, Gradle, the browser tool) are written by the
// agent, through one node call as aiuser; root never writes under /home/aiuser.
test("after provisioning, forge never writes as root through a path under /home/aiuser", async () => {
  const { ctx } = setup();
  // Twice: the first run writes, the second only reads back.
  await applyStrictSettings(ctx, "web", plan);
  await applyStrictSettings(ctx, "web", proxyPlan("10.77.0.1/24", 1));
  const pushes = ctx.calls.filter((c) => c.includes("file") && c.includes("push"));
  assert.equal(pushes.length, 8);
  for (const argv of pushes) {
    const dest = argv[argv.indexOf("push") + 2];
    assert.ok(dest.startsWith("web/etc/"), dest);
    assert.equal(argv[argv.indexOf("--uid") + 1], "0");
    assert.equal(argv[argv.indexOf("--gid") + 1], "0");
  }
  const agent = ctx.calls.filter((c) => c.includes("node") && c.includes("-e"));
  assert.equal(agent.length, 2);
  for (const argv of agent) {
    assert.equal(argv[argv.indexOf("--user") + 1], "1001");
    assert.equal(argv[argv.indexOf("--group") + 1], "1001");
  }
  for (const c of cmds(ctx).filter((c) => !c.includes(" node -e "))) assert.ok(!c.includes("/home/aiuser"), c);
});

test("a failing Docker restart is a warning, not an error", async () => {
  const { fake } = setup();
  const ctx = fakeContext({ incus: fake, rules: [{ match: "restart docker", code: 1, stderr: "no unit" }] });
  await applyStrictSettings(ctx, "web", plan);
  assert.ok(ctx.err_lines.some((l) => /^WARNING: .*Docker/.test(l)));
});

test("a failing write of the agent's own files is a warning, not an error", async () => {
  const { fake } = setup();
  const ctx = fakeContext({ incus: fake, rules: [{ match: " node -e ", code: 1, stderr: "docker: not a JSON object" }] });
  await applyStrictSettings(ctx, "web", plan);
  assert.ok(ctx.err_lines.some((l) => /^WARNING: .*not a JSON object/.test(l)));
});

test("a second applyStrictSettings writes nothing and does not restart Docker", async () => {
  const { ctx } = setup();
  await applyStrictSettings(ctx, "web", plan);
  const before = ctx.calls.length;
  await applyStrictSettings(ctx, "web", plan);
  assert.deepEqual(writes({ calls: ctx.calls.slice(before) }), []);
  assert.ok(!cmds({ calls: ctx.calls.slice(before) }).some((c) => c.includes("restart docker")));
});

test("a new proxy address rewrites every file and key", async () => {
  const { fake, ctx } = setup();
  await applyStrictSettings(ctx, "web", plan);
  const other = proxyPlan("10.77.0.1/24", 1);
  const before = ctx.calls.length;
  await applyStrictSettings(ctx, "web", other);
  const after = { calls: ctx.calls.slice(before) };
  assert.equal(cmds(after).filter((c) => c.includes("file push")).length, 4);
  assert.equal(cmds(after).filter((c) => c.includes("config set web")).length, 1);
  assert.equal(fake.instances.get(PROJECT)!.get("web")!.config["environment.HTTPS_PROXY"], `http://${other.proxyAddress}:3128`);
  assert.equal(fake.files.get(key(PROXY_FILES.apt))!.content, aptConf(other));
  assert.ok(cmds(after).some((c) => c.includes("restart docker")));
});

test("requireStrictRuntime names forge setup when the ACL or the proxy is missing", async () => {
  const ok = setup();
  assert.deepEqual(await requireStrictRuntime(ok.ctx), plan);
  await assert.rejects(() => requireStrictRuntime(setup({ acl: false }).ctx), /ACL forge-egress-strict/);
  await assert.rejects(() => requireStrictRuntime(setup({ proxy: "none" }).ctx), /forge-proxy does not exist/);
  const unfinished = setup();
  delete unfinished.fake.instances.get(PROJECT)!.get("forge-proxy")!.config["user.forge.proxy_recipe"];
  await assert.rejects(() => requireStrictRuntime(unfinished.ctx), /forge-proxy does not exist/);
  const old = setup();
  old.fake.serverVersion = "7.0.1";
  await assert.rejects(() => requireStrictRuntime(old.ctx), /7\.0\.2/);
});

test("before start: a container behind the proxy checks the gate and starts a stopped proxy; the others do nothing", async () => {
  const { fake, ctx } = setup({ nic: "strict", proxy: "stopped" });
  assert.equal(await egressBeforeStart(ctx, "web"), "strict");
  assert.equal(fake.instances.get(PROJECT)!.get("forge-proxy")!.status, "Running");
  const old = setup({ nic: "strict" });
  old.fake.serverVersion = "7.0.1";
  await assert.rejects(() => egressBeforeStart(old.ctx, "web"), /7\.0\.2/);
  // The old direct rule and a hand-made eth0 are read from the NIC, never from a label; neither starts the proxy.
  for (const [nic, mode] of [["open", "open"], ["manual", null]] as const) {
    const other = setup({ nic, proxy: "stopped" });
    assert.equal(await egressBeforeStart(other.ctx, "web"), mode);
    assert.deepEqual(writes(other.ctx), []);
    assert.equal(other.fake.instances.get(PROJECT)!.get("forge-proxy")!.status, "Stopped");
  }
});

test("before start: a marker on the instance changes nothing, the NIC decides", async () => {
  const strictMarkedOpen = setup({ nic: "strict" });
  strictMarkedOpen.fake.instances.get(PROJECT)!.get("web")!.config["user.forge.egress"] = "open";
  assert.equal(await egressBeforeStart(strictMarkedOpen.ctx, "web"), "strict");
  const openMarkedStrict = setup({ nic: "open" });
  openMarkedStrict.fake.instances.get(PROJECT)!.get("web")!.config["user.forge.egress"] = "strict";
  assert.equal(await egressBeforeStart(openMarkedStrict.ctx, "web"), "open");
});

test("before start: a list that fails refuses the start, naming the container", async () => {
  const { fake } = setup({ nic: "strict" });
  const ctx = fakeContext({ incus: fake, rules: [{ match: "list -f json", code: 1, stderr: "boom" }] });
  await assert.rejects(() => egressBeforeStart(ctx, "web"), /refusing to start web/);
  assert.deepEqual(writes(ctx), []);
});

test("before start: a missing proxy is a warning naming forge setup, not an error", async () => {
  const { ctx } = setup({ nic: "strict", proxy: "none" });
  assert.equal(await egressBeforeStart(ctx, "web"), "strict");
  assert.ok(ctx.err_lines.some((l) => /forge setup/.test(l)));
});

test("after start: strict applies the settings, a second call writes nothing, and a container on the old rule gets none", async () => {
  const { fake, ctx } = setup();
  await egressAfterStart(ctx, "web", "strict");
  assert.ok(fake.files.has(key(PROXY_FILES.apt)));
  const before = ctx.calls.length;
  await egressAfterStart(ctx, "web", "strict");
  assert.deepEqual(writes({ calls: ctx.calls.slice(before) }), []);
  const old = setup();
  await egressAfterStart(old.ctx, "web", "open");
  await egressAfterStart(old.ctx, "web", null);
  assert.deepEqual(writes(old.ctx), []);
  assert.ok(!cmds(old.ctx).some((c) => / rm /.test(c)), "nothing is removed: there is no way back to a direct rule");
});

// Ce que `forge egress log` lit pour nommer le container une fois arrêté.
test("after start: the container's address is recorded in user.forge.ipv4, once", async () => {
  const { fake, ctx } = setup();
  fake.instances.get(PROJECT)!.get("web")!.status = "Running";
  fake.instances.get(PROJECT)!.get("web")!.ipv4 = "10.77.0.57";
  await egressAfterStart(ctx, "web", "strict");
  assert.equal(fake.instances.get(PROJECT)!.get("web")!.config["user.forge.ipv4"], "10.77.0.57");
  const before = ctx.calls.length;
  await egressAfterStart(ctx, "web", "strict");
  assert.deepEqual(writes({ calls: ctx.calls.slice(before) }), []);
});
