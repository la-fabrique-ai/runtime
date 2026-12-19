// Le réglage « mode contributeur » d'un dépôt (design 4.8) : seul `forge team contributor` le pose, et
// seulement quand « prêt ? » (règle 1 : chaque refus laisse la config intacte) ; retirer efface la clé
// (règle 4) ; project-write ne le pose jamais (règle 1). Le GitHub est le faux du service du conteneur relais.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { proxyPlan } from "../../shared/src/system/ipv4.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { desiredRelayProfile } from "../src/services/incus/objects.ts";
import { convergeRelay, RELAY_KEY } from "../src/services/relay/relay.ts";
import { REFUSAL_CODES } from "../../shared/src/contributor/ready.ts";
import { cmdTeam } from "../src/commands/team/index.ts";
import { contributorCommand } from "../src/commands/team/contributor.ts";

let home: string;
let cfgFile: string;
const plan = proxyPlan("10.77.0.1/24", 0);
const names = { slot: 0, proxyAcl: "forge-proxy", strictAcl: "forge-egress-strict", relayAcl: "forge-relay" };
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-contributor-"));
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
const project = () => JSON.parse(readFileSync(cfgFile, "utf8")).project.repositories;

async function relay() {
  const fake = FakeIncus.withRuntime();
  const nic: Record<string, string> = { ...desiredRelayProfile(loadConfig(join(home, "none.json")), names, { lowLevel: true }).devices.eth0, "ipv4.address": plan.relayAddress };
  fake.addProfile("agent-forge", "forge-relay", { devices: { eth0: nic } });
  fake.addInstance("agent-forge", "forge-proxy", { status: "Running", config: { "user.forge.proxy_recipe": "1" } });
  await convergeRelay(fakeContext({ incus: fake }), { plan, nic });
  return fake;
}
const answer = (o: object) => `${JSON.stringify({ version: 1, ready: false, repository: "o/web", branch: "main", refusals: [], ...o })}\n`;
const tickets = (list: object[]): ExecRule => ({ match: "forge-team tickets --json pr-review", stdout: JSON.stringify(list) });
const keyThere: ExecRule = { match: "test -s", code: 0 };
const service = (o: object): ExecRule => ({ match: "relay-ready-main.ts", stdout: answer(o) });
const request = (r: object) => ({ stdin: async () => JSON.stringify(r), service: { nodePath: nodePath() } });

test("on: ready and no ticket in pr-review sets the flag, and asks the service about the repository and its declared base", async () => {
  writeCfg({ web: { repo: "o/web", base: "develop" }, api: { repo: "o/api" } });
  const c = fakeContext({ incus: await relay(), rules: [tickets([]), keyThere, service({ ready: true, branch: "develop" })] });
  assert.equal(await contributorCommand(c, [], request({ action: "on", repository: "web", appId: "42" })), 0);
  assert.deepEqual(JSON.parse(c.out_lines[0]), { version: 1, changed: true, contributor: true, repository: "web", ready: true });
  assert.equal(project().web.contributor, true);
  assert.equal(project().api.contributor, undefined);
  const i = c.calls.findIndex((x) => x.join(" ").includes("relay-ready-main.ts") && x.includes("exec"));
  assert.deepEqual(JSON.parse(c.execOptions[i]!.input!), { repository: "o/web", branch: "develop", appId: "42" });
});

// Règle 1 : le contrôle de « prêt ? » dure ; si le dépôt ou sa base change pendant ce temps, le drapeau n'est pas posé.
for (const [what, change] of [
  ["its base", { web: { repo: "o/web", base: "other" } }],
  ["its repository", { web: { repo: "o/else", base: "develop" } }],
  ["its presence", { api: { repo: "o/api" } }],
] as const) {
  test(`on: if ${what} changes while the check runs, the flag is not set`, async () => {
    writeCfg({ web: { repo: "o/web", base: "develop" } });
    const ready: ExecRule = { ...service({ ready: true, branch: "develop" }), respond: () => writeCfg(change) };
    const c = fakeContext({ incus: await relay(), rules: [tickets([]), keyThere, ready] });
    await assert.rejects(contributorCommand(c, [], request({ action: "on", repository: "web" })), /changed in the project/);
    assert.ok(Object.values(project()).every((r) => (r as { contributor?: boolean }).contributor === undefined));
  });
}

// Règle 1 : chaque refus de « prêt ? » laisse le dépôt en livraison par l'humain, avec sa cause et son remède.
for (const code of REFUSAL_CODES) {
  test(`on refused when the check says ${code}: the file is unchanged, the refusal has a cause and a remedy`, async () => {
    writeCfg({ web: { repo: "o/web" } });
    const before = readFileSync(cfgFile, "utf8");
    const c = fakeContext({ incus: await relay(), rules: [tickets([]), keyThere, service({ refusals: [{ code }] })] });
    assert.equal(await contributorCommand(c, [], request({ action: "on", repository: "web" })), 0);
    const r = JSON.parse(c.out_lines[0]);
    assert.equal(r.changed, false);
    assert.equal(r.contributor, false);
    assert.ok(r.refusals[0].cause.length > 0 && r.refusals[0].remedy.length > 0);
    assert.equal(readFileSync(cfgFile, "utf8"), before);
  });
}

// Design 4.8 : un ticket de ce dépôt livré par l'humain finit par son chemin ; les autres dépôts ne le retiennent pas.
test("on refused while a ticket of that repository is in pr-review; another repository's ticket does not hold it", async () => {
  writeCfg({ web: { repo: "o/web" }, api: { repo: "o/api" } });
  const before = readFileSync(cfgFile, "utf8");
  const held = fakeContext({ incus: await relay(), rules: [tickets([{ id: "T-7", stack: { repository: "web" } }, { id: "T-8", stack: { repository: "api" } }]), keyThere, service({ ready: true })] });
  await contributorCommand(held, [], request({ action: "on", repository: "web" }));
  assert.deepEqual(JSON.parse(held.out_lines[0]).blocked, ["T-7"]);
  assert.equal(readFileSync(cfgFile, "utf8"), before);
  assert.ok(!held.calls.some((x) => x.join(" ").includes("relay-ready-main.ts")));
  const free = fakeContext({ incus: await relay(), rules: [tickets([{ id: "T-8", stack: { repository: "api" } }]), keyThere, service({ ready: true })] });
  await contributorCommand(free, [], request({ action: "on", repository: "web" }));
  assert.equal(project().web.contributor, true);
});

test("on refused when the control container cannot say what is in pr-review", async () => {
  writeCfg({ web: { repo: "o/web" } });
  const c = fakeContext({ incus: await relay(), rules: [{ match: "forge-team tickets --json pr-review", code: 1 }] });
  await assert.rejects(contributorCommand(c, [], request({ action: "on", repository: "web" })), /cannot read the tickets/);
  assert.equal(project().web.contributor, undefined);
});

test("a request for a repository the project lacks, or a malformed one, changes nothing", async () => {
  writeCfg({ web: { repo: "o/web" } });
  const c = fakeContext({ incus: await relay() });
  await assert.rejects(contributorCommand(c, [], request({ action: "on", repository: "nope" })), /not a repository/);
  await assert.rejects(contributorCommand(c, [], request({ action: "on", repository: 3 })), /action/);
  await assert.rejects(contributorCommand(c, [], request({ action: "pwn" })), /action/);
  await assert.rejects(contributorCommand(c, ["web"], request({ action: "off", repository: "web" })), /stdin/);
});

test("off puts the repository back to delivery by the human and leaves the key; the other repositories keep their mode", async () => {
  writeCfg({ web: { repo: "o/web", contributor: true }, api: { repo: "o/api", contributor: true } });
  const c = fakeContext({ incus: await relay() });
  await contributorCommand(c, [], request({ action: "off", repository: "web" }));
  assert.equal(project().web.contributor, undefined);
  assert.equal(project().api.contributor, true);
  assert.ok(!c.calls.some((x) => x.includes("rm")));
});

// Règle 4 côté hôte : retirer efface la clé et remet chaque dépôt, le drapeau d'abord (sans clé, plus de mode).
test("remove erases the key and the App id from the relay container and puts every repository back", async () => {
  writeCfg({ web: { repo: "o/web", contributor: true }, api: { repo: "o/api" } });
  const c = fakeContext({ incus: await relay(), rules: [{ match: "test -e", code: 1 }] });
  await contributorCommand(c, [], request({ action: "remove" }));
  assert.deepEqual(JSON.parse(c.out_lines[0]), { version: 1, removed: true, repositories: ["web"] });
  assert.equal(project().web.contributor, undefined);
  const rm = c.calls.map((x) => x.join(" ")).find((x) => x.includes(" rm -f "))!;
  assert.ok(rm.includes(RELAY_KEY) && rm.includes("app-id"));
  assert.ok(!c.out_lines.join("\n").includes("PRIVATE"));
});

test("remove that cannot erase the key says so, and the repositories are already back to delivery by the human", async () => {
  writeCfg({ web: { repo: "o/web", contributor: true } });
  const c = fakeContext({ incus: await relay(), rules: [{ match: "test -e", code: 0 }] });
  await assert.rejects(contributorCommand(c, [], request({ action: "remove" })), /still in the relay container/);
  assert.equal(project().web.contributor, undefined);
});

// Règle 1 : le guide du poste (project-write) ne peut pas poser le mode ; il le garde pour le même dépôt GitHub.
test("project-write never sets contributor; it keeps it for the same GitHub repository and drops it when the repository changes", async () => {
  writeCfg({ web: { repo: "o/web", contributor: true } });
  const write = (repo: object) => cmdTeam(fakeContext({ rules: [{ match: "systemctl show -p MemoryMin", stdout: "1\n" }] }), ["project-write"],
    { stdin: async () => JSON.stringify({ repositories: { web: repo, api: { ...repo, repo: "o/api2", contributor: true } }, executors: { count: 1, memory: null }, control: { memory: null } }) });
  await write({ repo: "o/web", deployKey: false, base: null, contributor: true });
  assert.equal(project().web.contributor, true);
  assert.equal(project().api.contributor, undefined);
  await write({ repo: "o/other", deployKey: false, base: null });
  assert.equal(project().web.contributor, undefined);
  // Une autre base n'a pas été vue par « prêt ? » : le mode tombe aussi.
  writeCfg({ web: { repo: "o/web", contributor: true } });
  await write({ repo: "o/web", deployKey: false, base: "develop" });
  assert.equal(project().web.contributor, undefined);
});

test("project-read says which repositories are in contributor mode, and forge team status names them", async () => {
  writeCfg({ web: { repo: "o/web", contributor: true }, api: { repo: "o/api" } });
  const c = fakeContext({ rules: [{ match: "systemctl show -p MemoryMin", stdout: "1\n" }] });
  await cmdTeam(c, ["project-read"]);
  const r = JSON.parse(c.out_lines.at(-1)!);
  assert.equal(r.project.repositories.web.contributor, true);
  assert.ok(!r.kept.some((k: string) => k.includes("contributor")));
});
