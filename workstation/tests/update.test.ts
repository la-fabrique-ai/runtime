import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdUpdate, outsideAreas } from "../src/commands/machine/update.ts";
import { HC_MIN_VERSION } from "../src/services/herdr/hc.ts";
import { inventoryPath, loadHosts, saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule, type FakeContext } from "../../tests/lib/fake-context.ts";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-update-"));
  process.env.FORGE_HOME = home;
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_DATA_HOME;
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

const CHECKOUT = "/src/agent-forge";
const OLD = "1111111111111111111111111111111111111111";
const NEW = "2222222222222222222222222222222222222222";
const NOW = new Date("2026-12-01T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

function host(o: Partial<LaptopHost> = {}): LaptopHost {
  const h: LaptopHost = {
    name: "forge-local", kind: "lima", address: "127.0.0.1", port: 60022, user: "forge", admin: "alice",
    adminKey: "/keys/lima", exposure: "local", done: ["vm", "inventory", "playbook", "ssh", "identity", "claude", "setup", "image"],
    deployed: OLD, playbookAt: daysAgo(3), ...o,
  };
  saveHost(h);
  return h;
}

const ROWS = JSON.stringify({ members: [{ name: "agent-control", present: true }] });
const rules = (head = NEW, ancestor = 1): ExecRule[] => [
  { match: `git -C ${CHECKOUT} rev-parse HEAD`, stdout: `${head}\n` },
  { match: `merge-base --is-ancestor ${OLD} ${head}`, code: ancestor === 0 ? 1 : 0 },
  { match: `merge-base --is-ancestor ${head} ${OLD}`, code: ancestor },
  { match: "hc --version", stdout: `hc ${HC_MIN_VERSION}\n` },
  { match: "'forge-host' 'team' 'status' '--json'", stdout: ROWS },
  { match: "hc machine ls --json", stdout: JSON.stringify({ machines: [] }) },
  // agent-base built from OLD, after the last change to what builds it.
  { match: "'forge-host' 'image' 'commit'", stdout: `${OLD}\n` },
  { match: "log -1 --format=%H -- host/ansible/image.yml", stdout: `${OLD}\n` },
];
const run = (ctx: FakeContext, o: { host?: string } = {}) => cmdUpdate(ctx, { checkout: CHECKOUT, now: () => NOW, ...o });
const attached = (ctx: FakeContext) => ctx.attachCalls.map((a) => a.argv.join(" "));

test("update deploys with the forge-deploy tag only, then runs setup, then converges", async () => {
  host();
  const ctx = fakeContext({ rules: rules() });
  assert.equal(await run(ctx), 0);
  const a = attached(ctx);
  const plays = a.filter((c) => c.startsWith("ansible-playbook"));
  assert.deepEqual(plays, [
    `ansible-playbook -i ${inventoryPath("forge-local")} ${CHECKOUT}/host/ansible/site.yml --tags forge-deploy --skip-tags always`,
  ]);
  const play = a.indexOf(plays[0]);
  const setup = a.findIndex((c) => c.endsWith("'forge-host' 'setup'"));
  const converge = a.findIndex((c) => c.endsWith("'forge-host' 'team' 'converge'"));
  assert.ok(play >= 0 && play < setup && setup < converge, a.join("\n"));
  assert.ok(ctx.out_lines.includes("forge-local: forge 1111111 → 2222222"), ctx.out_lines.join("\n"));
  assert.equal(loadHosts()[0].deployed, NEW);
  assert.ok(!ctx.out_lines.some((l) => l.includes("the whole playbook")), ctx.out_lines.join("\n"));
});

test("a host whose install is not finished is refused before any call", async () => {
  host({ done: ["vm", "inventory"] });
  const ctx = fakeContext({ rules: rules() });
  await assert.rejects(run(ctx), /forge-local's install is not finished: forge install/);
  assert.deepEqual(ctx.calls, []);
});

test("an older checkout asks before going back, and stops on no", async () => {
  host({ deployed: OLD });
  const ctx = fakeContext({ rules: rules(NEW, 0), answers: [2] });
  assert.equal(await run(ctx), 1);
  assert.ok(ctx.err_lines.some((l) => l.startsWith("Deploy an older forge on forge-local?")), ctx.err_lines.join("\n"));
  assert.ok(ctx.out_lines.some((l) => l.includes("2222222") && l.includes("1111111")), ctx.out_lines.join("\n"));
  assert.deepEqual(ctx.attachCalls, []);
});

test("a whole playbook older than 30 days is pointed out; one of 3 days is not", async () => {
  host({ playbookAt: daysAgo(40) });
  const ctx = fakeContext({ rules: rules() });
  assert.equal(await run(ctx), 0);
  assert.ok(ctx.out_lines.includes("the whole playbook last ran 40 days ago: forge install --host forge-local also updates the system"),
    ctx.out_lines.join("\n"));
});

test("a host that does not answer the playbook exits 2", async () => {
  host();
  const ctx = fakeContext({ rules: rules(), attachRules: [{ match: "ansible-playbook", code: 4 }] });
  assert.equal(await run(ctx), 2);
  assert.ok(!attached(ctx).some((c) => c.endsWith("'forge-host' 'setup'")));
});

test("a cloud host is deployed and nothing more", async () => {
  host({ name: "forge-dev", kind: "cloud", done: ["vm", "inventory", "playbook", "ssh", "claude", "relay"] });
  const ctx = fakeContext({ rules: rules() });
  assert.equal(await run(ctx, { host: "forge-dev" }), 0);
  const a = attached(ctx);
  assert.ok(a.some((c) => c.startsWith("ansible-playbook") && c.includes("--tags forge-deploy")), a.join("\n"));
  assert.ok(!a.some((c) => c.includes("'forge-host' 'setup'") || c.includes("converge")), a.join("\n"));
  assert.ok(ctx.out_lines.some((l) => l.includes("cloud host")), ctx.out_lines.join("\n"));
});

test("a host running a commit this checkout does not know asks too, with both versions", async () => {
  host({ deployed: OLD });
  const ctx = fakeContext({ rules: [
    { match: `merge-base --is-ancestor`, code: 128, stderr: "fatal: Not a valid commit name" }, ...rules(NEW),
  ], answers: [2] });
  assert.equal(await run(ctx), 1);
  assert.ok(ctx.out_lines.some((l) => l.includes("2222222") && l.includes("1111111")), ctx.out_lines.join("\n"));
  assert.deepEqual(ctx.attachCalls, []);
});

test("a host that stops answering after the converge exits 2", async () => {
  host();
  let status = 0;
  const ctx = fakeContext({ rules: [
    { match: `git -C ${CHECKOUT} rev-parse HEAD`, stdout: `${NEW}\n` },
    { match: `merge-base --is-ancestor ${OLD} ${NEW}`, code: 0 },
    { match: "hc --version", stdout: `hc ${HC_MIN_VERSION}\n` },
    { match: "hc machine ls --json", stdout: JSON.stringify({ machines: [] }) },
  ] });
  const exec = ctx.exec;
  // The status before the converge answers; the one after does not.
  ctx.exec = async (argv, o) => {
    if (argv.join(" ").includes("'forge-host' 'team' 'status' '--json'")) {
      ctx.calls.push(argv);
      return ++status === 1 ? { code: 0, stdout: ROWS, stderr: "" } : { code: 255, stdout: "", stderr: "ssh: connect to host: Connection refused" };
    }
    return exec(argv, o);
  };
  assert.equal(await run(ctx), 2);
});

// #230 : ce que la release change hors du tag forge-deploy, et l'image.
const diff = (files: string[]): ExecRule => ({ match: "diff --name-status", stdout: files.map((f) => `M\t${f}\n`).join("") });

test("a release that changes a role outside forge-deploy ends on forge install; one that changes forge alone does not", async () => {
  host();
  const outside = fakeContext({ rules: [diff(["cli/lib/x.ts", "ansible/roles/firewall/tasks/main.yml"]), ...rules()] });
  assert.equal(await run(outside), 0);
  assert.ok(outside.calls.some((c) => c.join(" ").includes(`diff --name-status -M ${OLD} ${NEW} -- host/ansible ansible contributor/infra infra`)), outside.calls.map((c) => c.join(" ")).join("\n"));
  assert.match(outside.out_lines.at(-1)!, /ansible\/roles\/firewall[^]*forge install --host forge-local/);

  host();
  const inside = fakeContext({ rules: [diff(["cli/lib/x.ts", "ansible/roles/forge_users/tasks/forge.yml", "ansible/tests/unit.yml"]), ...rules()] });
  assert.equal(await run(inside), 0);
  assert.ok(!inside.out_lines.some((l) => l.includes("forge install")), inside.out_lines.join("\n"));
});

// Plan des sous-projets, tâche 3a.8 : the release that brings forge-host changes the memory watchdog's unit
// and forge_users's defaults, outside the tag; forge update names both roles, goes on, and exits 0.
test("the forge-host release: forge update names the watchdog's and forge_users's roles, then exits 0", async () => {
  host();
  const ctx = fakeContext({ rules: [diff([
    "ansible/roles/forge_memory_watchdog/defaults/main.yml", "ansible/roles/forge_memory_watchdog/files/memory-watchdog.ts",
    "ansible/roles/forge_users/defaults/main.yml", "ansible/roles/forge_users/handlers/main.yml",
    "ansible/roles/forge_users/tasks/forge.yml", "ansible/roles/forge_users/tasks/legacy_entrypoints.yml",
    "ansible/roles/forge_users/templates/forge-api.service.j2", "cli/forge-host.ts",
  ]), ...rules()] });
  assert.equal(await run(ctx), 0);
  assert.equal(ctx.out_lines.at(-1), "this release also changes what forge update does not deploy (ansible/roles/forge_memory_watchdog, ansible/roles/forge_users): forge install --host forge-local deploys it");

  // The legacy entry points are the tag's own (forge.yml imports them): alone, nothing to name.
  host();
  const legacy = fakeContext({ rules: [diff(["ansible/roles/forge_users/tasks/legacy_entrypoints.yml"]), ...rules()] });
  assert.equal(await run(legacy), 0);
  assert.ok(!legacy.out_lines.some((l) => l.includes("forge install")), legacy.out_lines.join("\n"));
});

test("the comparison starts at the whole playbook's last commit, not at the last update", async () => {
  const MID = "3333333333333333333333333333333333333333";
  host({ deployed: MID, playbookDeployed: OLD });
  const ctx = fakeContext({ rules: [{ match: `merge-base --is-ancestor ${MID} ${NEW}`, code: 0 }, ...rules()] });
  assert.equal(await run(ctx), 0);
  assert.ok(ctx.calls.some((c) => c.join(" ").includes(`diff --name-status -M ${OLD} ${NEW}`)), ctx.calls.map((c) => c.join(" ")).join("\n"));
});

test("an image older than what builds it ends on forge install, which rebuilds it", async () => {
  host();
  const ctx = fakeContext({ rules: [
    { match: "log -1 --format=%H -- host/ansible/image.yml", stdout: `${NEW}\n` },
    { match: `merge-base --is-ancestor ${NEW} ${OLD}`, code: 1 },
    ...rules(),
  ] });
  assert.equal(await run(ctx), 0);
  assert.ok(ctx.out_lines.some((l) => /agent-base[^]*forge install --host forge-local/.test(l)), ctx.out_lines.join("\n"));
});

test("a host already at the checkout's commit is said up to date", async () => {
  host({ deployed: NEW });
  const ctx = fakeContext({ rules: rules() });
  assert.equal(await run(ctx), 0);
  assert.ok(ctx.out_lines.includes("forge-local: forge 2222222, already up to date"), ctx.out_lines.join("\n"));
});

test("a whole playbook whose last run is not recorded is said once, not at every update", async () => {
  host({ playbookAt: undefined });
  const first = fakeContext({ rules: rules() });
  assert.equal(await run(first), 0);
  assert.ok(first.out_lines.some((l) => l.includes("is not recorded")), first.out_lines.join("\n"));
  const again = fakeContext({ rules: rules() });
  assert.equal(await run(again), 0);
  assert.ok(!again.out_lines.some((l) => l.includes("is not recorded")), again.out_lines.join("\n"));
});

// Plan des sous-projets, tâche 3b.3 : a file moved without a change (R100) is unchanged for forge update; a
// file moved with a change is named by its new path. The move (step C) adds host/ansible to the roots.
test("forge update skips a file moved unchanged, and names a moved and changed one by its new role", () => {
  const nameStatus = [
    "R100\tansible/roles/base/x.yml\thost/ansible/roles/base/x.yml",
    "R087\tansible/roles/forge_memory_watchdog/defaults/main.yml\thost/ansible/roles/forge_memory_watchdog/defaults/main.yml",
    "R100\tansible/roles/forge_users/tasks/forge.yml\thost/ansible/roles/forge_users/tasks/forge.yml",
    "M\thost/ansible/roles/forge_users/tasks/forge.yml",
  ].join("\n") + "\n";
  assert.deepEqual(outsideAreas(nameStatus, false, ["host/ansible", "ansible"], ["contributor/infra", "infra"]),
    ["host/ansible/roles/forge_memory_watchdog"]);
  // Today's roots: a change under ansible/ keeps today's line.
  assert.deepEqual(outsideAreas("M\tansible/roles/firewall/tasks/main.yml\nM\tansible/roles/forge_users/tasks/forge.yml\n", false),
    ["ansible/roles/firewall"]);
});

