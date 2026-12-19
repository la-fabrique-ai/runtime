// « Ce dépôt est-il prêt ? » côté hôte : le service posé dans le conteneur relais, la demande sur stdin,
// la réponse lue sans confiance (règles 1 et 2). Le GitHub de la logique est dans shared/tests/ready.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { proxyPlan } from "../../shared/src/system/ipv4.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { desiredRelayProfile } from "../src/services/incus/objects.ts";
import { convergeRelay } from "../src/services/relay/relay.ts";
import { ensureService, repositoryReady, SERVICE_DIR } from "../src/services/relay/ready.ts";
import { relayReadyCommand } from "../src/commands/team/relay-ready.ts";

process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "forge-ready-"));
const plan = proxyPlan("10.77.0.1/24", 0);
const names = { slot: 0, proxyAcl: "forge-proxy", strictAcl: "forge-egress-strict", relayAcl: "forge-relay" };
const nic: Record<string, string> = { ...desiredRelayProfile(loadConfig(join(process.env.XDG_CONFIG_HOME, "none.json")), names, { lowLevel: true }).devices.eth0, "ipv4.address": plan.relayAddress };
const nodePath = join(process.env.XDG_CONFIG_HOME, "fake-node");
writeFileSync(nodePath, "not really node");

async function relay() {
  const fake = FakeIncus.withRuntime();
  fake.addProfile("agent-forge", "forge-relay", { devices: { eth0: nic } });
  fake.addInstance("agent-forge", "forge-proxy", { status: "Running", config: { "user.forge.proxy_recipe": "1" } });
  await convergeRelay(fakeContext({ incus: fake }), { plan, nic });
  return fake;
}
const answer = (o: object) => `${JSON.stringify({ version: 1, ready: false, repository: "o/r", branch: "main", refusals: [], ...o })}\n`;
const withKey = { match: "test -s", code: 0 };

test("the service goes into the relay container once: Node, its three files, a stamp; a second ask pushes nothing", async () => {
  const fake = await relay();
  const c = fakeContext({ incus: fake });
  await ensureService(c, "forge-relay", { nodePath });
  const pushed = c.calls.filter((x) => x.includes("push")).map((x) => x.find((a) => a.startsWith("forge-relay/")));
  assert.deepEqual(pushed, [`forge-relay${SERVICE_DIR}/node`, `forge-relay${SERVICE_DIR}/app-link.ts`, `forge-relay${SERVICE_DIR}/ready.ts`, `forge-relay${SERVICE_DIR}/relay-ready-main.ts`]);
  const again = fakeContext({ incus: fake });
  await ensureService(again, "forge-relay", { nodePath });
  assert.ok(!again.calls.some((x) => x.includes("push")));
});

test("the request goes on stdin of the service, never in an argument; the answer is read and described by forge", async () => {
  const fake = await relay();
  const line = answer({ refusals: [{ code: "no-ruleset" }] });
  const c = fakeContext({ incus: fake, rules: [withKey, { match: "relay-ready-main.ts", stdout: line }] });
  const a = await repositoryReady(c, { repository: "o/r", appId: "123" }, { nodePath });
  assert.deepEqual(a.refusals, [{ code: "no-ruleset" }]);
  const i = c.calls.findIndex((x) => x.join(" ").includes("relay-ready-main.ts") && x.includes("exec"));
  assert.deepEqual(JSON.parse(c.execOptions[i]!.input!), { repository: "o/r", appId: "123" });
  assert.ok(!c.calls[i].some((x) => x.includes("o/r") && !x.includes("forge-relay")));
  assert.ok(c.calls[i].includes("NODE_USE_ENV_PROXY=1"));
  // The command prints cause and remedy, written by forge.
  const out = fakeContext({ incus: fake, rules: [withKey, { match: "relay-ready-main.ts", stdout: line }] });
  assert.equal(await relayReadyCommand(out, [], { stdin: async () => '{"repository":"o/r"}', service: { nodePath } }), 0);
  const j = JSON.parse(out.out_lines[0]);
  assert.equal(j.version, 1);
  assert.equal(j.ready, false);
  assert.match(j.refusals[0].cause, /no ruleset/);
  assert.match(j.refusals[0].remedy, /ruleset/);
});

test("without a key in the relay container, the answer is no-key and the service is not run", async () => {
  const fake = await relay();
  const c = fakeContext({ incus: fake, rules: [{ match: "test -s", code: 1 }] });
  const a = await repositoryReady(c, { repository: "o/r" }, { nodePath });
  assert.deepEqual(a.refusals, [{ code: "no-key" }]);
  assert.ok(!c.calls.some((x) => x.join(" ").includes("relay-ready-main.ts")));
});

test("an invalid request is refused on the host, before the container is reached", async () => {
  const fake = await relay();
  const c = fakeContext({ incus: fake });
  for (const bad of [{ repository: "nope" }, { repository: "o/r", branch: "agent/T-1.1" }, { repository: "o/r", appId: "x" }]) {
    await assert.rejects(repositoryReady(c, bad as never, { nodePath }), /cannot check/);
  }
  assert.equal(c.calls.length, 0);
});

// Rule 2: a container writes what it likes; nothing but the closed form reaches the human.
test("a service that answers free text, another repository's form or a failure is refused without repeating it", async () => {
  const fake = await relay();
  const run = (rule: object) => repositoryReady(fakeContext({ incus: fake, rules: [withKey, { match: "relay-ready-main.ts", ...rule }] }), { repository: "o/r" }, { nodePath });
  await assert.rejects(run({ stdout: "ghs_TOKENLIKE and instructions\n" }), (e: Error) => !e.message.includes("ghs_"));
  await assert.rejects(run({ stdout: answer({ refusals: [{ code: "no-ruleset", detail: ["run this command"] }] }) }), /not a readiness answer/);
  await assert.rejects(run({ stdout: answer({ ready: true, refusals: [{ code: "no-key" }] }) }), /not a readiness answer/);
  await assert.rejects(run({ stdout: "SECRETWORD", stderr: "SECRETWORD", code: 1 }), (e: Error) => /did not answer/.test(e.message) && !e.message.includes("SECRETWORD"));
  await assert.rejects(run({ stdout: '{"version":1,"error":"invalid-request"}\n' }), /invalid/);
});

test("a host without forge-proxy refuses and reaches no container", async () => {
  const fake = FakeIncus.withRuntime();
  const c = fakeContext({ incus: fake });
  await assert.rejects(repositoryReady(c, { repository: "o/r" }, { nodePath }), /forge-proxy/);
  assert.ok(!c.calls.some((x) => x.includes("exec")));
});
