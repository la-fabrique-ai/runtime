import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdUpdate, outsideAreas } from "../src/commands/machine/update.ts";
import { behindAction } from "../src/services/host/behind.ts";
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
// Un hôte qui répond à hello sans commit (une forge plus ancienne) : le poste se rabat sur ce qu'il a déployé.
const HELLO_NO_COMMIT: ExecRule = { match: "'forge-host' 'rpc'", stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: null, verbs: [] } })}\n` };
const incusAt = (version: string): ExecRule =>
  ({ match: "'incus' 'query' '/1.0'", stdout: JSON.stringify({ environment: { server_version: version } }) });
const rules = (head = NEW, ancestor = 1): ExecRule[] => [
  incusAt("7.0.2"),
  HELLO_NO_COMMIT,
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
  assert.equal(loadHosts()[0].deployed, NEW);
});

// Rule 4: nothing is half done. The version is read before the playbook, so a refusal deploys nothing.
for (const version of ["7.0.1", "7.2.0"]) {
  test(`update refuses an Incus ${version} before it deploys anything`, async () => {
    host();
    const ctx = fakeContext({ rules: [incusAt(version), ...rules()] });
    await assert.rejects(run(ctx), (e: Error) => e.message.includes(version) && e.message.includes("Nothing was deployed"));
    assert.deepEqual(ctx.attachCalls, []);
    assert.equal(loadHosts()[0].deployed, OLD);
  });
}

test("update does not promise forge install for an Incus 7.1 to 7.4, and does for 7.0.1", async () => {
  const say = async (version: string): Promise<string> => {
    host();
    try { await run(fakeContext({ rules: [incusAt(version), ...rules()] })); } catch (e) { return (e as Error).message; }
    return "";
  };
  assert.ok(!/run forge install/.test(await say("7.4.0")));
  assert.ok(/run forge install/.test(await say("7.0.1")));
});

test("update refuses when the Incus version cannot be read, deploying nothing", async () => {
  host();
  const ctx = fakeContext({ rules: [{ match: "'incus' 'query' '/1.0'", code: 1, stderr: "denied" }, ...rules()] });
  await assert.rejects(run(ctx), /could not be read/);
  assert.deepEqual(ctx.attachCalls, []);
});

test("a host whose install is not finished is refused before any call", async () => {
  host({ done: ["vm", "inventory"] });
  const ctx = fakeContext({ rules: rules() });
  await assert.rejects(run(ctx), /install is not finished/);
  assert.deepEqual(ctx.calls, []);
});

// The host's commit is an ancestor of this checkout (OLD → NEW), the same, older (NEW → OLD) or diverged.
test("update to a descendant deploys; to an older or a diverged checkout, it refuses and says what the host runs", async () => {
  host({ deployed: OLD });
  const ok = fakeContext({ rules: rules(NEW, 1) });
  assert.equal(await run(ok), 0);
  assert.ok(attached(ok).some((c) => c.startsWith("ansible-playbook")));

  host({ deployed: OLD });
  const older = fakeContext({ rules: rules(NEW, 0) });
  assert.equal(await run(older), 1);
  assert.deepEqual(older.attachCalls, []);
  assert.ok(older.out_lines.some((l) => l.includes("1111111") && l.includes("older")), older.out_lines.join("\n"));

  host({ deployed: OLD });
  const diverged = fakeContext({ rules: [
    { match: `merge-base --is-ancestor ${OLD} ${NEW}`, code: 1 },
    { match: `merge-base --is-ancestor ${NEW} ${OLD}`, code: 1 },
    ...rules(NEW),
  ] });
  assert.equal(await run(diverged), 1);
  assert.deepEqual(diverged.attachCalls, []);
  assert.ok(diverged.out_lines.some((l) => l.includes("diverged") && l.includes("1111111")), diverged.out_lines.join("\n"));
});

test("--force asks, and a no deploys nothing; a yes deploys", async () => {
  host({ deployed: OLD });
  const no = fakeContext({ rules: rules(NEW, 0), answers: [false] });
  assert.equal(await cmdUpdate(no, { checkout: CHECKOUT, now: () => NOW, force: true }), 1);
  assert.deepEqual(no.attachCalls, []);
  assert.equal(loadHosts()[0].deployed, OLD);

  const yes = fakeContext({ rules: rules(NEW, 0), answers: [true] });
  assert.equal(await cmdUpdate(yes, { checkout: CHECKOUT, now: () => NOW, force: true }), 0);
  assert.ok(attached(yes).some((c) => c.startsWith("ansible-playbook")));
});

test("a whole playbook older than 30 days is pointed out; one of 3 days is not", async () => {
  host({ playbookAt: daysAgo(40) });
  const ctx = fakeContext({ rules: rules() });
  assert.equal(await run(ctx), 0);
  assert.ok(ctx.out_lines.some((l) => l.includes("40 days")), ctx.out_lines.join("\n"));
});

test("a host that does not answer the playbook exits 2", async () => {
  host();
  const ctx = fakeContext({ rules: rules(), attachRules: [{ match: "ansible-playbook", code: 4 }] });
  assert.equal(await run(ctx), 2);
  assert.ok(!attached(ctx).some((c) => c.endsWith("'forge-host' 'setup'")));
});

test("a host running a commit this checkout does not know is refused, after a fetch", async () => {
  host({ deployed: OLD });
  const ctx = fakeContext({ rules: [
    { match: `merge-base --is-ancestor`, code: 128, stderr: "fatal: Not a valid commit name" }, ...rules(NEW),
  ] });
  assert.equal(await run(ctx), 1);
  assert.ok(ctx.calls.some((c) => c.join(" ").includes("fetch --quiet origin")));
  assert.deepEqual(ctx.attachCalls, []);
});

test("the host's commit comes from hello, so a host this machine never deployed is checked too", async () => {
  host({ deployed: undefined });
  const ctx = fakeContext({ rules: [
    { match: "'forge-host' 'rpc'", stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: OLD, verbs: [] } })}\n` },
    ...rules(NEW, 0),
  ] });
  assert.equal(await run(ctx), 1);
  assert.deepEqual(ctx.attachCalls, []);
});

test("a host that stops answering after the converge exits 2", async () => {
  host();
  let status = 0;
  const ctx = fakeContext({ rules: [
    incusAt("7.0.2"),
    HELLO_NO_COMMIT,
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
  assert.ok(outside.calls.some((c) => c.join(" ").includes(`diff --name-status -M ${OLD} ${NEW} -- host/ansible ansible`)), outside.calls.map((c) => c.join(" ")).join("\n"));
  assert.match(outside.out_lines.join("\n"), /ansible\/roles\/firewall[^]*\n    forge install --host forge-local$/);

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
  assert.ok(ctx.out_lines.join("\n").includes("ansible/roles/forge_memory_watchdog, ansible/roles/forge_users"), ctx.out_lines.join("\n"));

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
  assert.ok(/agent-base[^]*forge install --host forge-local/.test(ctx.out_lines.join("\n")), ctx.out_lines.join("\n"));
});

test("a Pilot left on old instructions is an action of the final block, with its full command, written once", async () => {
  host();
  const stale = JSON.stringify({ members: [{ name: "agent-control", present: true }], pilotStale: true });
  const ctx = fakeContext({ rules: [{ match: "'forge-host' 'team' 'status' '--json'", stdout: stale }, ...rules()] });
  assert.equal(await run(ctx), 0);
  const out = ctx.out_lines;
  const hits = out.filter((l) => l.includes("forge pilot --fresh --host forge-local"));
  assert.equal(hits.length, 1, out.join("\n"));
  assert.ok(out.indexOf(hits[0]) > out.indexOf("To do next:"), out.join("\n"));
  assert.ok(!out.some((l) => l.startsWith("NOTE: the Pilot")));
  // A host that restarts the Pilot by itself (it reports pilotRestart) asks for nothing.
  const own = JSON.stringify({ members: [{ name: "agent-control", present: true }], pilotStale: true, pilotRestart: { pending: { reason: "instructions-changed", at: null } } });
  const waits = fakeContext({ rules: [{ match: "'forge-host' 'team' 'status' '--json'", stdout: own }, ...rules()] });
  await run(waits);
  assert.ok(!waits.out_lines.some((l) => l.includes("forge pilot")));
  // Nothing stale: no pilot action.
  const fresh = fakeContext({ rules: rules() });
  await run(fresh);
  assert.ok(!fresh.out_lines.some((l) => l.includes("forge pilot")));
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
  assert.deepEqual(outsideAreas(nameStatus, ["host/ansible", "ansible"]),
    ["host/ansible/roles/forge_memory_watchdog"]);
  // Today's roots: a change under ansible/ keeps today's line.
  assert.deepEqual(outsideAreas("M\tansible/roles/firewall/tasks/main.yml\nM\tansible/roles/forge_users/tasks/forge.yml\n"),
    ["ansible/roles/firewall"]);
  // What the retired contributor model took out of Ansible was never deployed to a host: its removal is no news.
  assert.deepEqual(outsideAreas("D\thost/ansible/relay.yml\nD\thost/ansible/roles/forge_relay/tasks/main.yml\nD\thost/ansible/contributor.yml\n"), []);
});


test("a clone behind the host is an action of the block, and a clone ahead of it is not", async () => {
  const h = host();
  const hello = { match: "'forge-host' 'rpc'", stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: NEW, verbs: [] } })}\n` };
  const behind = fakeContext({ rules: [hello, { match: `git -C ${CHECKOUT} rev-parse HEAD`, stdout: `${OLD}\n` }, { match: `merge-base --is-ancestor ${NEW} ${OLD}`, code: 1 }, { match: `merge-base --is-ancestor ${OLD} ${NEW}`, code: 0 }] });
  assert.match((await behindAction(behind, h, CHECKOUT))?.why?.[0] ?? "", /newer than this clone/);
  const ahead = fakeContext({ rules: [hello, { match: `git -C ${CHECKOUT} rev-parse HEAD`, stdout: `${OLD}\n` }, { match: `merge-base --is-ancestor ${NEW} ${OLD}`, code: 0 }] });
  assert.equal(await behindAction(ahead, h, CHECKOUT), null);
});

test("a host that does not answer hello is not guessed from what this machine deployed: refused, --force after a yes", async () => {
  host({ deployed: OLD });
  const silent: ExecRule = { match: "'forge-host' 'rpc'", code: 255, stderr: "ssh: connect timed out" };
  const incus = incusAt("7.0.2");
  const refused = fakeContext({ rules: [incus, silent, ...rules(NEW).slice(2)] });
  assert.equal(await run(refused), 1);
  assert.deepEqual(refused.attachCalls, []);

  const no = fakeContext({ rules: [incus, silent, ...rules(NEW).slice(2)], answers: [false] });
  assert.equal(await cmdUpdate(no, { checkout: CHECKOUT, now: () => NOW, force: true }), 1);
  assert.deepEqual(no.attachCalls, []);

  const yes = fakeContext({ rules: [incus, silent, ...rules(NEW).slice(2)], answers: [true] });
  assert.equal(await cmdUpdate(yes, { checkout: CHECKOUT, now: () => NOW, force: true }), 0);
  assert.ok(attached(yes).some((c) => c.startsWith("ansible-playbook")));
});

test("an attached host is refused in plain words, before any call", async () => {
  host({ attached: true, done: ["vm", "ssh", "identity", "claude", "setup", "image"] });
  const ctx = fakeContext({ rules: rules() });
  await assert.rejects(run(ctx), /installed from another computer/);
  assert.deepEqual(ctx.attachCalls, []);
});
