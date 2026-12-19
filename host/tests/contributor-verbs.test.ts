// Le parcours du mode contributeur dans le protocole (T-81) : un verbe par étape, chacun annoncé par une capacité ; la clé
// ne traverse que `contributor.key`, sur l'entrée, et ne revient nulle part (règle 1) ; une étape faite n'est pas refaite ;
// un retrait sans « oui » ne fait rien (règle 4). Le GitHub est le faux du service du conteneur relais.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { proxyPlan } from "../../shared/src/system/ipv4.ts";
import { appCreationLink } from "../../shared/src/contributor/app-link.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { desiredRelayProfile } from "../src/services/incus/objects.ts";
import { convergeRelay, RELAY_KEY } from "../src/services/relay/relay.ts";
import { answerLine, type RpcDeps } from "../src/workstation-api/server.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { contributorCheck, contributorSet } from "../src/workstation-api/contributor.ts";

let home: string;
let cfgFile: string;
const plan = proxyPlan("10.77.0.1/24", 0);
const names = { slot: 0, proxyAcl: "forge-proxy", strictAcl: "forge-egress-strict", relayAcl: "forge-relay" };
const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs1", format: "pem" }) as string;
const ed = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }) as string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-contributor-verbs-"));
  mkdirSync(join(home, "agent-forge"), { recursive: true });
  cfgFile = join(home, "agent-forge", "config.json");
  process.env.XDG_CONFIG_HOME = home;
  process.env.FORGE_HOME = home;
  process.env.FORGE_MIRRORS = join(home, "mirrors");
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const k of ["XDG_CONFIG_HOME", "FORGE_HOME", "FORGE_MIRRORS"]) delete process.env[k];
});
const nodePath = () => { const p = join(home, "fake-node"); writeFileSync(p, "node"); return p; };
const writeCfg = (repos: object) => writeFileSync(cfgFile, JSON.stringify({ project: { repositories: repos, executors: { count: 1 } } }));
const flags = () => Object.fromEntries(Object.entries(JSON.parse(readFileSync(cfgFile, "utf8")).project.repositories).map(([n, r]) => [n, (r as { contributor?: boolean }).contributor === true]));

async function relay() {
  const fake = FakeIncus.withRuntime();
  const nic: Record<string, string> = { ...desiredRelayProfile(loadConfig(join(home, "none.json")), names, { lowLevel: true }).devices.eth0, "ipv4.address": plan.relayAddress };
  fake.addProfile("agent-forge", "forge-relay", { devices: { eth0: nic } });
  fake.addInstance("agent-forge", "forge-proxy", { status: "Running", config: { "user.forge.proxy_recipe": "1" } });
  await convergeRelay(fakeContext({ incus: fake }), { plan, nic });
  return fake;
}
const answer = (o: object) => `${JSON.stringify({ version: 1, ready: false, repository: "o/web", branch: "main", refusals: [], ...o })}\n`;
const service = (o: object): ExecRule => ({ match: "relay-ready-main.ts", stdout: answer(o) });
const tickets: ExecRule = { match: "forge-team tickets --json pr-review", stdout: "[]" };
const keyThere: ExecRule = { match: "test -s /etc/forge-relay/app-key.pem", code: 0 };
const noKey: ExecRule = { match: "test -s /etc/forge-relay/app-key.pem", code: 1 };

// Les verbes réels par answerLine ; ceux qui parlent au service du relais prennent le Node du faux.
const deps = (): RpcDeps => ({
  handlers: {
    ...HANDLERS,
    "contributor.check": async (ctx, _p, params) => contributorCheck(ctx, params, { service: { nodePath: nodePath() } }),
    "contributor.set": async (ctx, p, params) => contributorSet(ctx, p, params, { service: { nodePath: nodePath() } }),
  },
  project: () => loadConfig(cfgFile).project, commit: () => null,
});
const rpc = async (ctx: ReturnType<typeof fakeContext>, verb: string, params: object = {}) =>
  JSON.parse(await answerLine(ctx, JSON.stringify({ v: 1, verb, params }), deps()));

const CONTRIBUTOR_VERBS = Object.keys(VERBS).filter((v) => v.startsWith("contributor."));

test("every step of the journey is a verb, and each is announced by a capability of its own name", async () => {
  assert.deepEqual(CONTRIBUTOR_VERBS.sort(), ["contributor.check", "contributor.key", "contributor.link", "contributor.remove", "contributor.set", "contributor.state"]);
  const caps = await declaredCapabilities();
  for (const v of CONTRIBUTOR_VERBS) assert.ok(caps.includes(v), v);
  // Les gestes sont des écritures (une session ne les sert pas) ; les lectures n'écrivent rien sur l'hôte.
  for (const v of ["contributor.key", "contributor.set", "contributor.remove"] as const) assert.equal(VERBS[v].kind, "write");
});

test("link: the pre-filled creation link of the shared builder; a malformed organisation or host name is usage", async () => {
  writeCfg({ web: { repo: "o/web" } });
  const c = fakeContext();
  const a = await rpc(c, "contributor.link", { organisation: "my-company", hostName: "forge-box" });
  assert.deepEqual(a.data, { name: "forge-forge-box", link: appCreationLink({ organisation: "my-company", hostName: "forge-box" }) });
  assert.equal((await rpc(c, "contributor.link", { organisation: "-bad", hostName: "box" })).error.code, "usage");
  assert.equal((await rpc(c, "contributor.link", { organisation: "ok", hostName: "bad host" })).error.code, "usage");
});

// Règle 1 : une voie d'entrée de la clé, un test par voie où elle pourrait fuir.
test("key: it reaches the relay on stdin only, and appears in no argument, no answer, no host file", async () => {
  writeCfg({ web: { repo: "o/web" } });
  const fake = await relay();
  const c = fakeContext({ incus: fake });
  const a = await rpc(c, "contributor.key", { key: rsa });
  assert.deepEqual(a, { v: 1, ok: true, data: { installed: true } });
  assert.ok(!JSON.stringify(a).includes("PRIVATE"));
  const i = c.calls.findIndex((x) => x.includes("sh") && x.includes(RELAY_KEY));
  assert.equal(c.execOptions[i]?.input, rsa);
  const body = rsa.split("\n")[1]!;
  assert.ok(!c.calls.some((x) => x.some((arg) => arg.includes("PRIVATE KEY") || arg.includes(body))));
  assert.equal([...fake.files.values()].some((f) => f.content.includes("PRIVATE KEY")), false);
  assert.ok(!readFileSync(cfgFile, "utf8").includes("PRIVATE"));
});

test("key: a key that is refused, or a request that is malformed, answers without repeating what was sent", async () => {
  writeCfg({ web: { repo: "o/web" } });
  const c = fakeContext({ incus: await relay() });
  const wrongType = await rpc(c, "contributor.key", { key: ed });
  assert.equal(wrongType.error.code, "refused");
  const tooBig = await rpc(c, "contributor.key", { key: `${rsa}${"A".repeat(20_000)}` });
  assert.equal(tooBig.error.code, "usage");
  const notString = await rpc(c, "contributor.key", { key: 12345 });
  assert.equal(notString.error.code, "usage");
  // Une seconde clé dans la demande est refusée (paramètres stricts), sans reprendre la valeur.
  const extra = await rpc(c, "contributor.key", { key: rsa, other: rsa });
  assert.equal(extra.error.code, "usage");
  for (const a of [wrongType, tooBig, notString, extra]) assert.ok(!JSON.stringify(a).includes(rsa.split("\n")[1]!) && !JSON.stringify(a).includes("PRIVATE"), JSON.stringify(a));
  assert.ok(!c.calls.some((x) => x.includes(RELAY_KEY) && x.includes("sh")));
});

test("key: a write that fails inside the relay answers refused without the key, even if the failing command echoed it", async () => {
  writeCfg({ web: { repo: "o/web" } });
  const c = fakeContext({ incus: await relay(), rules: [{ match: "umask 077", code: 1, stderr: `cat: ${rsa}` }] });
  const a = await rpc(c, "contributor.key", { key: rsa });
  assert.equal(a.ok, false);
  assert.ok(!JSON.stringify(a).includes("PRIVATE") && !JSON.stringify(a).includes(rsa.split("\n")[1]!), JSON.stringify(a));
});

test("state: without a relay it says so (no failure); with the relay it says what the host already holds", async () => {
  writeCfg({ web: { repo: "o/web", base: "develop", contributor: true }, api: { repo: "o/api" } });
  const none = await rpc(fakeContext({ incus: FakeIncus.withRuntime() }), "contributor.state");
  assert.equal(none.ok, true);
  assert.equal(none.data.relay, false);
  assert.ok(none.data.problem.length > 0);
  assert.deepEqual(none.data.repositories, { web: { repo: "o/web", base: "develop", contributor: true }, api: { repo: "o/api", base: null, contributor: false } });
  const fake = await relay();
  const before = await rpc(fakeContext({ incus: fake, rules: [noKey, { match: "test -s /etc/forge-relay/app-id", code: 1 }] }), "contributor.state");
  assert.deepEqual([before.data.relay, before.data.key, before.data.appId], [true, false, false]);
  const after = await rpc(fakeContext({ incus: fake, rules: [keyThere, { match: "test -s /etc/forge-relay/app-id", code: 0 }] }), "contributor.state");
  assert.deepEqual([after.data.relay, after.data.key, after.data.appId], [true, true, true]);
  assert.ok(!JSON.stringify(after).includes("PRIVATE"));
  assert.equal(VERBS["contributor.state"].result.safeParse(after.data).success, true);
});

test("check: the refusals with their cause and remedy; a repository that is not owner/name is usage", async () => {
  writeCfg({ web: { repo: "o/web" } });
  const c = fakeContext({ incus: await relay(), rules: [keyThere, service({ refusals: [{ code: "no-app-id" }] })] });
  const a = await rpc(c, "contributor.check", { repository: "o/web", appId: "42" });
  assert.equal(a.data.ready, false);
  assert.ok(a.data.refusals[0].cause.length > 0 && a.data.refusals[0].remedy.length > 0);
  assert.equal(VERBS["contributor.check"].result.safeParse(a.data).success, true);
  assert.equal((await rpc(c, "contributor.check", { repository: "web" })).error.code, "usage");
});

test("set: on after a ready check sets the flag; asked again it does nothing more (no new check); off puts it back", async () => {
  writeCfg({ web: { repo: "o/web" }, api: { repo: "o/api" } });
  const fake = await relay();
  const first = fakeContext({ incus: fake, rules: [tickets, keyThere, service({ ready: true })] });
  assert.deepEqual((await rpc(first, "contributor.set", { repository: "web", action: "on", appId: "42" })).data,
    { version: 1, changed: true, contributor: true, repository: "web", ready: true });
  assert.deepEqual(flags(), { web: true, api: false });
  const again = fakeContext({ incus: fake, rules: [tickets, keyThere, service({ ready: true })] });
  const second = await rpc(again, "contributor.set", { repository: "web", action: "on" });
  assert.equal(second.data.changed, false);
  assert.equal(second.data.contributor, true);
  assert.ok(!again.calls.some((x) => x.join(" ").includes("relay-ready-main.ts") || x.join(" ").includes("forge-team")));
  assert.equal((await rpc(fakeContext({ incus: fake }), "contributor.set", { repository: "web", action: "off" })).data.contributor, false);
  assert.deepEqual(flags(), { web: false, api: false });
});

test("set: a refusal of the check leaves the file as it was; a repository the project lacks is not-found", async () => {
  writeCfg({ web: { repo: "o/web" } });
  const before = readFileSync(cfgFile, "utf8");
  const c = fakeContext({ incus: await relay(), rules: [tickets, keyThere, service({ refusals: [{ code: "no-key" }] })] });
  const a = await rpc(c, "contributor.set", { repository: "web", action: "on" });
  assert.equal(a.data.contributor, false);
  assert.equal(a.data.refusals.length, 1);
  assert.equal(readFileSync(cfgFile, "utf8"), before);
  assert.equal((await rpc(c, "contributor.set", { repository: "nope", action: "on" })).error.code, "not-found");
});

// Règle 4 : un retrait que personne n'a confirmé ne fait rien.
test("remove: without confirm: true nothing is erased and no flag changes; with it the key goes and the repositories come back", async () => {
  writeCfg({ web: { repo: "o/web", contributor: true } });
  const fake = await relay();
  for (const params of [{}, { confirm: false }, { confirm: "yes" }]) {
    const c = fakeContext({ incus: fake });
    assert.equal((await rpc(c, "contributor.remove", params)).error.code, "usage", JSON.stringify(params));
    assert.ok(!c.calls.some((x) => x.includes("rm")));
    assert.deepEqual(flags(), { web: true });
  }
  const c = fakeContext({ incus: fake, rules: [{ match: "test -e", code: 1 }] });
  const a = await rpc(c, "contributor.remove", { confirm: true });
  assert.deepEqual(a.data, { version: 1, removed: true, repositories: ["web"] });
  assert.deepEqual(flags(), { web: false });
  assert.ok(c.calls.some((x) => x.join(" ").includes(" rm -f ") && x.join(" ").includes(RELAY_KEY)));
});
