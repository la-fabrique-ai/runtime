// The check before a container's rule changes (raison 1 : la sonde n'ouvre aucune sortie directe ; raison 2 : la ligne
// que la sonde écrit est lue par l'hôte, fermée).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { needsFor, probeReach, readProbe } from "../src/services/egress/passage-reach.ts";
import { proxyPlan } from "../../shared/src/system/ipv4.ts";

let home: string;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir().length <= 16 ? tmpdir() : "/tmp", "fpr-")));
  mkdirSync(join(home, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(home, ".config", "agent-forge", "claude-token"), "tok-test\n");
  delete process.env.XDG_CONFIG_HOME;
  process.env.FORGE_HOME = home;
});
afterEach(() => { rmSync(home, { recursive: true, force: true }); delete process.env.FORGE_HOME; });

const NEEDS = [{ host: "api.anthropic.com", port: 443 }];

test("a probe line is read closed: a refusal by the proxy, a missing name and garbage are failures", () => {
  const line = (v: unknown) => `${JSON.stringify(v)}\n`;
  assert.deepEqual(readProbe(line({ proxy: { ok: true }, results: [{ target: "api.anthropic.com:443", ok: true }] }), NEEDS), { ok: true });
  const refused = readProbe(line({ proxy: { ok: true }, results: [{ target: "api.anthropic.com:443", ok: false, what: "refused by the proxy (403)" }] }), NEEDS);
  assert.deepEqual(refused, { ok: false, failures: [{ name: "api.anthropic.com", what: "refused by the proxy (403)" }] });
  assert.equal(readProbe(line({ proxy: { ok: true }, results: [] }), NEEDS).ok, false);
  assert.equal(readProbe(line({ proxy: { ok: false, what: "down" }, results: [] }), NEEDS).ok, false);
  assert.equal(readProbe("not json", NEEDS).ok, false);
  assert.equal(readProbe(line({ proxy: { ok: true } }), NEEDS).ok, false);
});

test("the probe is launched on the proxy-and-DHCP rule only, carries no credential, and is removed", async () => {
  const fake = FakeIncus.withRuntime({ commit: "X", proxy: true });
  const answer = JSON.stringify({ proxy: { ok: true }, results: [{ target: "api.anthropic.com:443", ok: true }] });
  const ctx = fakeContext({ incus: fake, rules: [{ match: "forge-probe -- node -e", stdout: `${answer}\n` }] });
  assert.deepEqual(await probeReach(ctx, proxyPlan("10.77.0.1/24", 0), NEEDS), { ok: true });
  const launch = ctx.calls.map((c) => c.join(" ")).find((c) => c.includes("launch agent-base forge-probe"))!;
  assert.match(launch, /eth0,security\.acls=forge-egress-strict/);
  assert.match(launch, /eth0,security\.acls\.default\.egress\.action=reject/);
  assert.doesNotMatch(launch, /forge-egress(?!-strict)/);
  assert.doesNotMatch(launch, /token|credential|device add/);
  assert.equal(fake.instances.get("agent-forge")!.has("forge-probe"), false);
});

test("what each kind needs: the provider for a tool, the Studio for the orchestrator, nothing for the preview", () => {
  const p = parseConfig("/c.json", {
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { studio: { origin: "https://studio.example.com", backlog: "PLAN", epic: "PLAN-2", repository: "web", credential: "~/studio-token" } } },
  }).project!;
  const hosts = (k: Parameters<typeof needsFor>[0]) => needsFor(k, p).needs.map((n) => n.host);
  assert.ok(hosts("executor").includes("api.anthropic.com"));
  assert.ok(!hosts("executor").includes("studio.example.com"));
  assert.deepEqual(hosts("orchestrator"), ["studio.example.com"]);
  assert.deepEqual(hosts("preview"), []);
});
