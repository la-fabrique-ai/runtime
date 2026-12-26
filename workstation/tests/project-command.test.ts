// forge project, le guide qui déclare un projet depuis la machine de l'humain
// (spec first-install, §6.3, étape 5). Un faux hôte (les lignes de forge team
// project-read, project-write et repo-check) et des réponses préparées.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule, type FakeContext } from "../../tests/lib/fake-context.ts";
import { rpcAnswers, rpcRefuses } from "../../tests/lib/fake-rpc.ts";
import { cmdProject } from "../src/commands/project/project.ts";
import { HostUnreachable } from "../src/services/host/remote.ts";
import { loadHosts, saveHost, type LaptopHost } from "../src/services/host/state.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let dir: string;
let clone: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  dir = mkdtempSync(join(tmpdir(), "forge-project-cmd-"));
  process.env.FORGE_HOME = join(dir, "home");
  mkdirSync(process.env.FORGE_HOME);
  clone = join(dir, "web");
  saveHost(HOST);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(dir, { recursive: true, force: true });
});

const HOST: LaptopHost = {
  name: "forge-test", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};
const GIB = 2 ** 30;
const HOST_FIGURES = { memoryBytes: 16 * GIB, cpus: 4, reserveBytes: 640 * 2 ** 20 };
const read = (project: unknown, kept: string[] = [], bases: Record<string, string | null> = {}, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ version: 1, project, kept, host: HOST_FIGURES, bases, read: {}, publicKeys: {}, ...extra });

// The current directory is a clone of o/web.
const IN_CLONE = (): ExecRule[] => [
  { match: "git rev-parse --show-toplevel", stdout: `${clone}\n` },
  { match: "git config --get remote.origin.url", stdout: "git@github.com:o/web.git\n" },
  { match: "git worktree list --porcelain", code: 1 },
];
const GH_READY: ExecRule[] = [{ match: "gh auth status", code: 0 }, { match: "gh repo view", stdout: '{"isEmpty":false}\n' }];
const GH_NONE: ExecRule[] = [{ match: "gh auth status", code: 1 }];

type Host = { written: unknown[]; checks: string[][] };
function fakeHost(project: unknown, opts: { vm?: boolean; kept?: string[]; publicKeys?: Record<string, string>; readable?: boolean; read?: Record<string, boolean>; known?: Record<string, string> } = {}): { rules: ExecRule[]; host: Host } {
  const host: Host = { written: [], checks: [] };
  const allRead = project === null ? {} : Object.fromEntries(Object.keys((project as { repositories: object }).repositories).map((n) => [n, true]));
  const rules: ExecRule[] = [
    { match: "'project-read'", stdout: `${read(project, opts.kept, {}, { read: opts.read ?? allRead, publicKeys: opts.known ?? {}, ...(opts.vm === undefined ? {} : { vm: opts.vm }) })}\n` },
    {
      match: "'project-write'",
      stdout: `${JSON.stringify({ version: 1, written: true, publicKeys: opts.publicKeys ?? {} })}\n`,
      respond: (o) => { host.written.push(JSON.parse(o?.input ?? "null")); },
    },
    { match: "'repo-check'", stdout: `${JSON.stringify({ version: 1, repositories: Object.fromEntries(["web", "app", "api"].map((n) => [n,
      { readable: opts.readable ?? true, base: "main", error: opts.readable === false ? "Repository not found." : null }])) })}\n` },

    rpcAnswers("tickets.list", { tickets: [], problems: [] }),
    // The executors and what they hold, as forge team status --json --quick says them.
    { match: "'status'", stdout: `${JSON.stringify({ members: [
      { name: "agent-executor-1", kind: "executor", present: true, vm: true, mission: null },
      { name: "agent-executor-2", kind: "executor", present: true, vm: true, mission: { subtask: "T-1.2" } },
    ] })}\n` },
  ];
  return { rules, host };
}
const run = (ctx: FakeContext, extra: Partial<Parameters<typeof cmdProject>[1]> = {}) =>
  cmdProject(ctx, { cwd: clone, tty: true, ...extra });
const text = (ctx: FakeContext) => [...ctx.out_lines, ...ctx.err_lines].join("\n");

test("a first run with one repository, the default size and a briefs folder in the clone writes the project and records the clone and the folder", async () => {
  const { rules, host } = fakeHost(null);
  const ctx = fakeContext({
    rules: [...rules, ...IN_CLONE(), ...GH_READY],
    // repository (the clone's, offered), its name, this clone, refreshed from this machine,
    // no other repository, the first size line, keep its size, a folder of the clone,
    // docs/briefs, its set name, write.
    answers: [null, null, 1, 1, 2, 1, 1, 1, null, null, 1],
  });
  assert.equal(await run(ctx), 0);
  assert.equal(host.written.length, 1);
  assert.deepEqual(host.written[0], {
    repositories: { web: { repo: "o/web", deployKey: false, base: null } },
    executors: { count: 1, memory: "4GiB" }, control: { memory: "2GiB" },
  });
  const saved = loadHosts()[0]!;
  assert.equal(saved.clones?.web, clone);
  assert.deepEqual(saved.briefs, { folder: join(clone, "docs", "briefs"), set: "briefs" });
  // Its repositories, for forge hosts, which never connects (#240, lot 2).
  assert.deepEqual(saved.project, { repositories: ["web"] });
  // The host reads the repository with the forwarded agent, once the project is written.
  const check = ctx.calls.find((c) => c.join(" ").includes("repo-check"))!;
  assert.ok(check.includes("-A"), check.join(" "));
});

// Raison 2 (T-18.2) : ce que l'hôte dit attendre se montre avant d'écrire, sans refuser ; un hôte qui ne connaît pas le verbe n'en montre rien.
test("what the host says would wait for memory is shown before the write, and an older host shows nothing", async () => {
  const answers = [null, null, 1, 1, 2, 1, 1, 1, null, null, 1];
  const waiting = fakeHost(null);
  const ctx = fakeContext({
    rules: [{ match: "'project-waits'", stdout: `${JSON.stringify({ version: 1, waits: ["WAITING: agent-executor-2's creation needs 8.0 GiB and 4.0 GiB of memory are missing."] })}\n` },
      ...waiting.rules, ...IN_CLONE(), ...GH_READY],
    answers,
  });
  assert.equal(await run(ctx), 0);
  assert.match(text(ctx), /WAITING: agent-executor-2/);
  assert.equal(waiting.host.written.length, 1);
  const older = fakeHost(null);
  const ctx2 = fakeContext({ rules: [{ match: "'project-waits'", code: 1, stderr: "unknown subcommand" }, ...older.rules, ...IN_CLONE(), ...GH_READY], answers });
  assert.equal(await run(ctx2), 0);
  assert.doesNotMatch(text(ctx2), /WAITING/);
  assert.equal(older.host.written.length, 1);
});

// Règle 5 : un dépôt ajouté sans clé de déploiement, gh connecté : le clone vient d'être enregistré, le niveau 2
// le voit (la lecture de l'hôte relit hosts.json) et l'agent n'est pas transmis.
test("a repository added without a deploy key, with gh connected, is pushed from this machine and the agent is not forwarded", async () => {
  const { rules } = fakeHost(null);
  const line = (o: object) => `${JSON.stringify({ version: 1, ...o })}\n`;
  const ctx = fakeContext({
    rules: [
      { match: "'forge-host' 'team' 'repositories'", stdout: line({ repositories: [{ name: "web", repo: "o/web", deployKey: false }] }) },
      { match: "'team' 'receive'", stdout: line({ repository: "web" }) },
      { match: "--get-url ssh://", stdout: "ssh://forge-test/web\n" },
      { match: "ls-remote", stdout: "ref: refs/heads/main\tHEAD\nabc\tHEAD\n" },
      { match: "gh --version", stdout: "gh 2\n" },
      ...rules, ...IN_CLONE(), ...GH_READY,
    ],
    answers: [null, null, 1, 1, 2, 1, 1, 1, null, null, 1],
  });
  assert.equal(await run(ctx), 0);
  const calls = ctx.calls.map((c) => c.join(" "));
  assert.ok(calls.some((c) => c.includes("push") && c.includes("ssh://forge-test/web")), calls.join("\n"));
  assert.deepEqual(calls.filter((c) => c.includes("repo-check") && / -A /.test(c)), []);
});

// The kind is asked only of a host that says vm: true (#347); the first run above, from a host that does not say it, asks nothing.
test("a host that can start VMs is asked the kind: VMs write the kind, the disk and the packages", async () => {
  const { rules, host } = fakeHost(null, { vm: true });
  const ctx = fakeContext({
    rules: [...rules, ...IN_CLONE(), ...GH_READY],
    // as the first run above, then VMs, a disk of 50GiB, 9 CPUs (more than the host's 4: refused), the proposal, two packages (one refused first), then the briefs and write.
    answers: [null, null, 1, 1, 2, 1, 1, 2, "50GiB", "9", null, 1, "docker.io Bad_Name", 1, "docker.io git", 3, 1, null, null, 1],
  });
  assert.equal(await run(ctx), 0);
  assert.deepEqual((host.written[0] as { executors: unknown }).executors,
    { count: 1, memory: "4GiB", kind: "vm", cpu: null, disk: "50GiB", packages: ["docker.io", "git"] });
});

// Cas nominal (règle 5) : le disque d'une VM se tape en chiffre seul, comme la mémoire, et s'écrit en GiB.
test("a bare number for the disk of a VM is accepted and written in GiB", async () => {
  const { rules, host } = fakeHost(null, { vm: true });
  const ctx = fakeContext({
    rules: [...rules, ...IN_CLONE(), ...GH_READY],
    answers: [null, null, 1, 1, 2, 1, 1, 2, "80", null, 1, 1, null, null, 1],
  });
  assert.equal(await run(ctx), 0);
  assert.equal((host.written[0] as { executors: { disk: string } }).executors.disk, "80GiB");
});

// Contrat (raison 2) : le disque du profil est celui que l'hôte dit ; sans lui, aucun chiffre.
test("the question of the VM disk shows the host's profile disk, and no figure when the host says none", async () => {
  for (const [rootDisk, want, absent] of [["80GiB", "[80, the profile's]", "50"], [undefined, "[the profile's]", "50"]] as const) {
    const { rules } = fakeHost(null, { vm: true });
    const withDisk = rules.map((r) => r.match === "'project-read'" && rootDisk !== undefined
      ? { ...r, stdout: r.stdout!.replace('"host":{', `"host":{"rootDisk":"${rootDisk}",`) } : r);
    const ctx = fakeContext({ rules: [...withDisk, ...IN_CLONE(), ...GH_READY], answers: [null, null, 1, 1, 2, 1, 1, 2, null, null, 1, 1, null, null, 1] });
    assert.equal(await run(ctx), 0);
    const line = ctx.err_lines.find((l) => l.startsWith("Disk of each VM"))!;
    assert.ok(line.includes(want), line);
    assert.ok(!line.includes(absent), line);
  }
});

test("a host that says vm: false is not asked the kind, and nothing of it is written", async () => {
  const { rules, host } = fakeHost(null, { vm: false });
  const ctx = fakeContext({ rules: [...rules, ...IN_CLONE(), ...GH_READY], answers: [null, null, 1, 1, 2, 1, 1, 1, null, null, 1] });
  assert.equal(await run(ctx), 0);
  assert.deepEqual((host.written[0] as { executors: unknown }).executors, { count: 1, memory: "4GiB" });
});

test("an empty repository, skipped, is not written", async () => {
  const { rules, host } = fakeHost(null);
  const ctx = fakeContext({
    rules: [...rules, ...IN_CLONE(), { match: "gh auth status", code: 0 }, { match: "gh repo view", stdout: '{"isEmpty":true}\n' }],
    // repository, name, then skip it, and no other repository.
    answers: [null, null, 2, 2],
  });
  assert.equal(await run(ctx), 1);
  assert.equal(host.written.length, 0);
});

test("an executor of 1 GiB is refused and asked again", async () => {
  const { rules, host } = fakeHost(null);
  const ctx = fakeContext({
    rules: [...rules, ...IN_CLONE(), ...GH_NONE],
    answers: [null, null, 1, 1, 2, 1, 2, "1", "3", 3, 1],
  });
  assert.equal(await run(ctx), 0);
  assert.deepEqual((host.written[0] as { executors: unknown }).executors, { count: 1, memory: "3GiB" });
});

test("a deploy key: its public half and the keys page are shown, and check calls repo-check without the agent", async () => {
  const { rules, host } = fakeHost(null, { publicKeys: { web: "ssh-ed25519 AAAAPUB forge-deploy-web" } });
  const ctx = fakeContext({
    rules: [...rules, ...IN_CLONE(), ...GH_NONE],
    // ..., a deploy key, no other repository, size, keep, briefs later, write, then check.
    answers: [null, null, 1, 2, 2, 1, 1, 3, 1, 1],
  });
  assert.equal(await run(ctx), 0);
  assert.equal((host.written[0] as { repositories: { web: { deployKey: unknown } } }).repositories.web.deployKey, "create");
  const t = text(ctx);
  assert.match(t, /ssh-ed25519 AAAAPUB forge-deploy-web/);
  assert.match(t, /https:\/\/github\.com\/o\/web\/settings\/keys\/new/);
  assert.match(t, /read-only/);
  const check = ctx.calls.find((c) => c.join(" ").includes("repo-check"))!;
  assert.ok(!check.includes("-A"), check.join(" "));
});

test("a repository the host cannot read: the guide does not go on to the team", async () => {
  const { rules } = fakeHost(null, { readable: false });
  const ctx = fakeContext({ rules: [...rules, ...IN_CLONE(), ...GH_NONE], answers: [null, null, 1, 1, 2, 1, 1, 3, 1] });
  assert.equal(await run(ctx), 1);
});

const EXISTING = {
  repositories: { web: { repo: "o/web", deployKey: true, base: null } },
  executors: { count: 2, memory: "4GiB" }, control: { memory: "2GiB" },
};

test("an existing project: a change of size sends the rest back unchanged, the control's size kept", async () => {
  const { rules, host } = fakeHost({ ...EXISTING, control: { memory: "3GiB" } }, { kept: ["tickets.adapter"] });
  const ctx = fakeContext({
    rules: [...rules, ...IN_CLONE()],
    // change the size, the executors, the first line, keep it, write, then nothing.
    answers: [2, 1, 1, 1, 1, 10],
  });
  assert.equal(await run(ctx), 0);
  assert.equal(host.written.length, 1);
  const w = host.written[0] as typeof EXISTING;
  assert.deepEqual(w.repositories, EXISTING.repositories);
  assert.deepEqual(w.executors, { count: 1, memory: "4GiB" });
  assert.deepEqual(w.control, { memory: "3GiB" });
});

const VM_PROJECT = { ...EXISTING, executors: { ...EXISTING.executors, kind: "vm", disk: "50GiB", packages: ["git"] } };

test("an existing VM project: a change of size keeps the kind, the disk and the packages", async () => {
  const { rules, host } = fakeHost(VM_PROJECT, { vm: true });
  // change the size, the executors, the first line, keep it, write, then nothing (the kind's item shifts it to 9).
  const ctx = fakeContext({ rules: [...rules, ...IN_CLONE()], answers: [2, 1, 1, 1, 1, 10] });
  assert.equal(await run(ctx), 0);
  // the count changed (2 to 1): the CPUs are not asked again.
  assert.deepEqual((host.written[0] as typeof VM_PROJECT).executors, { ...VM_PROJECT.executors, count: 1 });
});

test("an existing project changed to VMs writes the kind, the disk and the packages", async () => {
  const { rules, host } = fakeHost(EXISTING, { vm: true });
  // the kind, VMs, the profile's disk, the proposed CPUs, no package, write, then nothing.
  const ctx = fakeContext({ rules: [...rules, ...IN_CLONE()], answers: [8, 2, null, null, null, 1, 10] });
  assert.equal(await run(ctx), 0);
  assert.deepEqual((host.written[0] as typeof EXISTING).executors, { ...EXISTING.executors, kind: "vm", cpu: null, disk: null, packages: [] });
});

// #333: the control container's size is set in « change the size » too; one under 2 GiB is asked again.
test("an existing project: change the size sets the control container's, the executors unchanged", async () => {
  const { rules, host } = fakeHost(EXISTING);
  const ctx = fakeContext({
    rules: [...rules, ...IN_CLONE()],
    // change the size, the control container, 1 (refused), 3, write, then nothing.
    answers: [2, 2, "1", "3", 1, 10],
  });
  assert.equal(await run(ctx), 0);
  assert.equal(host.written.length, 1);
  const w = host.written[0] as typeof EXISTING;
  assert.deepEqual(w.executors, EXISTING.executors);
  assert.deepEqual(w.control, { memory: "3GiB" });
});

test("--json prints the host's line and asks nothing", async () => {
  const { rules } = fakeHost(EXISTING);
  const ctx = fakeContext({ rules: [rpcAnswers("project.read", { project: EXISTING, vm: false, host: { memoryBytes: 1, cpus: 1, reserveBytes: 0 }, bases: {}, read: {}, studio: null }), ...rules] });
  assert.equal(await run(ctx, { json: true }), 0);
  assert.equal(JSON.parse(ctx.out_lines.at(-1)!).ok, true);
  assert.equal(ctx.err_lines.filter((l) => l.endsWith("> ") || l.includes("> [")).length, 0);
  // The project read is remembered for forge hosts (#240, lot 2).
  assert.deepEqual(loadHosts()[0]!.project, { repositories: Object.keys(EXISTING.repositories) });
});

test("--json of a host without the verb prints the answer line and exits 1", async () => {
  const ctx = fakeContext({ rules: [rpcRefuses("project.read", "unknown-verb", "this forge does not know the verb project.read")] });
  await assert.rejects(run(ctx, { json: true }), (e: { code?: number }) => e.code === 1);
  assert.equal(JSON.parse(ctx.out_lines.at(-1)!).error.code, "host-outdated");
});

test("without a terminal nothing is asked", async () => {
  const { rules, host } = fakeHost(null);
  const ctx = fakeContext({ rules: [...rules, ...IN_CLONE()], tty: false });
  assert.equal(await run(ctx, { tty: false }), 1);
  assert.equal(ctx.err_lines.filter((l) => l.endsWith("> ") || l.includes("> [")).length, 0);
  assert.equal(host.written.length, 0);
});

test("a host that does not answer is HostUnreachable (exit 2)", async () => {
  const ctx = fakeContext({ rules: [{ match: "'project-read'", code: 255, stderr: "ssh: connect to host: Connection refused" }] });
  await assert.rejects(run(ctx), HostUnreachable);
});

test("a reply that names a repository forge would refuse is refused before it is used", async () => {
  const bad = { ...EXISTING, repositories: { "../x": { repo: "o/web", deployKey: false, base: null } } };
  const { rules } = fakeHost(bad);
  const ctx = fakeContext({ rules, answers: [8] });
  await assert.rejects(run(ctx), /not a forge project/);
});

// Relecture finale : un dépôt que l'hôte n'a pas encore lu est vérifié de
// nouveau, se retire, et retient forge init avant l'équipe.
test("a repository the host has not read is checked again; still unreadable, the guide ends on 1 and can remove it", async () => {
  const two = { ...EXISTING, repositories: { ...EXISTING.repositories, app: { repo: "o/app", deployKey: false, base: null } } };
  const unread = fakeHost(two, { read: { web: true, app: false }, readable: false });
  const ctx = fakeContext({ rules: [...unread.rules, ...IN_CLONE()], answers: [10] });
  assert.equal(await run(ctx), 1);
  const checks = ctx.calls.filter((c) => c.join(" ").includes("'repo-check'"));
  assert.equal(checks.length, 1);
  assert.ok(checks[0].join(" ").includes("'app'"));

  // Remove it: the project is written without it, and the guide ends well.
  const again = fakeHost(two, { read: { web: true, app: false }, readable: false });
  const ctx2 = fakeContext({ rules: [...again.rules, ...IN_CLONE()], answers: [6, 2, 1, 10] });
  assert.equal(await run(ctx2), 0);
  assert.deepEqual(Object.keys((again.host.written[0] as typeof two).repositories), ["web"]);
});

test("a deploy key the host still cannot read shows its public half again", async () => {
  const withKey = { ...EXISTING, repositories: { web: { repo: "o/web", deployKey: true, base: null } } };
  const h = fakeHost(withKey, { read: { web: false }, readable: false, known: { web: "ssh-ed25519 AAAAPUB forge-deploy-web" } });
  const ctx = fakeContext({ rules: [...h.rules, ...IN_CLONE()], answers: [10] });
  assert.equal(await run(ctx), 1);
  assert.match(text(ctx), /ssh-ed25519 AAAAPUB forge-deploy-web/);
});

test("the clones and the briefs folder are recorded as soon as the project is written, before the deploy-key wait", async () => {
  const { rules } = fakeHost(null, { publicKeys: { web: "ssh-ed25519 AAAAPUB forge-deploy-web" } });
  // The host stops answering at the key's check.
  const ctx = fakeContext({ rules: [{ match: "'repo-check'", code: 255 }, ...rules, ...IN_CLONE(), ...GH_NONE], answers: [null, null, 1, 2, 2, 1, 1, 1, null, null, 1, 1] });
  await assert.rejects(run(ctx), HostUnreachable);
  const saved = loadHosts()[0]!;
  assert.equal(saved.clones?.web, clone);
  assert.equal(saved.briefs?.set, "briefs");
});

test("switching a repository that has a deploy key to a deploy key keeps it", async () => {
  const withKey = { ...EXISTING, repositories: { web: { repo: "o/web", deployKey: true, base: null } } };
  const h = fakeHost(withKey);
  const ctx = fakeContext({ rules: [...h.rules, ...IN_CLONE()], answers: [3, 2, 1, 10] });
  assert.equal(await run(ctx), 0);
  assert.equal((h.host.written[0] as typeof withKey).repositories.web.deployKey, true);
});

// Relecture du mainteneur (#234).
import { askSize } from "../src/commands/project/project.ts";

const TWO = { ...EXISTING, repositories: { ...EXISTING.repositories, app: { repo: "o/app", deployKey: false, base: null } } };
const ticketsReply = (tickets: unknown[]) => rpcAnswers("tickets.list", { tickets, problems: [] });
const ticket = (id: string, repositories: string[]) => ({
  id, title: "t", status: "dev", priority: 0, waiting: 0, held: false, lastQa: null, prs: [],
  subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 }, repositories,
});

// Point 2 : retirer un dépôt qui a des tickets en cours est refusé, en les nommant.
test("removing a repository with unfinished tickets names them and writes nothing", async () => {
  const h = fakeHost(TWO);
  const ctx = fakeContext({
    rules: [ticketsReply([ticket("T-3", ["app"]), ticket("T-4", ["web"])]), ...h.rules, ...IN_CLONE()],
    answers: [6, 2, 10],
  });
  assert.equal(await run(ctx), 0);
  assert.equal(h.host.written.length, 0);
  assert.match(text(ctx), /app has tickets under way: T-3/);
  assert.doesNotMatch(text(ctx), /T-4/);
});

test("removing a repository whose tickets cannot be read asks first; a no writes nothing", async () => {
  const h = fakeHost(TWO);
  const ctx = fakeContext({
    rules: [rpcRefuses("tickets.list", "control-unreachable", "agent-control is not running"), ...h.rules, ...IN_CLONE()],
    answers: [6, 2, 2, 10],
  });
  assert.equal(await run(ctx), 0);
  assert.equal(h.host.written.length, 0);
  // A yes removes it.
  const y = fakeHost(TWO);
  const c2 = fakeContext({
    rules: [rpcRefuses("tickets.list", "control-unreachable", "agent-control is not running"), ...y.rules, ...IN_CLONE()],
    answers: [6, 2, 1, 1, 10],
  });
  assert.equal(await run(c2), 0);
  assert.deepEqual(Object.keys((y.host.written[0] as typeof TWO).repositories), ["web"]);
});

// Point 4 : une taille déjà choisie (par forge init) n'est pas reconfirmée.
test("a size already chosen is taken as it is, nothing asked", async () => {
  const line = { executors: 1, executorBytes: 4 * GIB, controlBytes: 2 * GIB, vmBytes: 8 * GIB, vmCpus: 4 };
  const ctx = fakeContext({ answers: [] });
  assert.deepEqual(await askSize(ctx, { memoryBytes: 8 * GIB, cpus: 4, local: false }, 640 * 2 ** 20, line), line);
  assert.equal(ctx.err_lines.filter((l) => l.includes("> [")).length, 0, ctx.err_lines.join("\n"));
});

// Recette #236.

test("another number of executors that does not fit at the offered size is offered at the size that fits, 2 GiB at least", async () => {
  // 7 GiB, 640 MiB for the system, 2 for the control: one executor of 4 GiB, or two of 2.
  const ctx = fakeContext({ answers: [2, "2", 1] });
  const line = await askSize(ctx, { memoryBytes: 7 * GIB, cpus: 4, local: false }, 640 * 2 ** 20);
  assert.deepEqual([line?.executors, line?.executorBytes], [2, 2 * GIB]);
  // Three would need less than 2 GiB each: refused.
  const three = fakeContext({ answers: [2, "3", null] });
  assert.equal(await askSize(three, { memoryBytes: 7 * GIB, cpus: 4, local: false }, 640 * 2 ** 20), null);
});

test("clone it into a folder offers a folder next to the current clone, never inside it", async () => {
  const { rules } = fakeHost(null);
  const ctx = fakeContext({ rules: [...rules, ...IN_CLONE(), ...GH_READY], answers: ["o/api", null, 2, null] });
  await run(ctx);
  assert.ok(ctx.err_lines.some((l) => l.startsWith(`Clone o/api into [${join(dir, "api")}]`)), ctx.err_lines.join("\n"));
});

// La relecture de la #234, point 3 : une seule connexion transmise pour tous
// les dépôts rafraîchis depuis la machine.
test("two repositories refreshed from this machine are checked by one forwarded connection", async () => {
  const two = { ...EXISTING, repositories: { web: { repo: "o/web", deployKey: false, base: null }, app: { repo: "o/app", deployKey: false, base: null } } };
  const h = fakeHost(two, { read: { web: false, app: false } });
  const ctx = fakeContext({ rules: [...h.rules, ...IN_CLONE()], answers: [7] });
  assert.equal(await run(ctx), 0);
  const checks = ctx.calls.filter((c) => c.join(" ").includes("'repo-check'"));
  assert.equal(checks.length, 1, checks.map((c) => c.join(" ")).join("\n"));
  assert.ok(checks[0].includes("-A") && checks[0].join(" ").includes("'repo-check' 'web' 'app'"), checks[0].join(" "));
});


test("an existing VM project changed to containers keeps its CPUs, drops the disk and the packages", async () => {
  const vm = { ...VM_PROJECT, executors: { ...VM_PROJECT.executors, cpu: 2 } };
  const { rules, host } = fakeHost(vm, { vm: true });
  // the kind, containers, write, then nothing.
  const ctx = fakeContext({ rules: [...rules, ...IN_CLONE()], answers: [8, 1, 1, 11] });
  assert.equal(await run(ctx), 0);
  assert.deepEqual((host.written[0] as typeof vm).executors, { ...EXISTING.executors, kind: "container", cpu: 2, disk: null, packages: [] });
});

// Bugs that happened (rule 6): the packages hid under the kind, the kind's question opened on « containers »,
// and the packages question replaced the list. A setting is now changed alone, from the value in place.
test("the kind's question opens on the kind in place, and keeping it asks and writes nothing", async () => {
  const { rules, host } = fakeHost(VM_PROJECT, { vm: true });
  // the kind, VMs (the one in place), then nothing.
  const ctx = fakeContext({ rules: [...rules, ...IN_CLONE()], answers: [8, 2, 14] });
  assert.equal(await run(ctx), 0);
  assert.ok(ctx.err_lines.some((l) => l.startsWith("The executors are>") && l.endsWith("(opens on 2)")), ctx.err_lines.join("\n"));
  assert.equal(host.written.length, 0);
});

test("adding a package keeps the others, and changes neither the kind, the disk nor the CPUs", async () => {
  const vm = { ...VM_PROJECT, executors: { ...VM_PROJECT.executors, cpu: 2 } };
  const { rules, host } = fakeHost(vm, { vm: true });
  // the packages entry, add, one name, done, write, not now, then nothing.
  const ctx = fakeContext({ rules: [...rules, ...IN_CLONE()], answers: [11, 1, "vim", 3, 1, 2, 14] });
  assert.equal(await run(ctx), 0);
  assert.deepEqual((host.written[0] as typeof vm).executors, { ...vm.executors, packages: ["git", "vim"] });
  assert.equal(ctx.err_lines.filter((l) => l.startsWith("Root disk") || l.startsWith("CPUs")).length, 0);
});

test("removing a package takes only the one picked", async () => {
  const vm = { ...VM_PROJECT, executors: { ...VM_PROJECT.executors, packages: ["git", "vim", "curl"] } };
  const { rules, host } = fakeHost(vm, { vm: true });
  // the packages entry, remove, the second one, done, write, then nothing.
  const ctx = fakeContext({ rules: [...rules, ...IN_CLONE()], answers: [11, 2, 2, 3, 1, 2, 14] });
  assert.equal(await run(ctx), 0);
  assert.deepEqual((host.written[0] as typeof vm).executors.packages, ["git", "curl"]);
});

// Bug that happened (rule 6): accepting the proposed CPUs wrote executors.cpu as a wanted value.
test("accepting the CPUs proposed leaves them automatic, a typed number writes them, auto puts them back", async () => {
  const run1 = async (vm: typeof VM_PROJECT, answers: (string | number | null)[]) => {
    const { rules, host } = fakeHost(vm, { vm: true });
    assert.equal(await run(fakeContext({ rules: [...rules, ...IN_CLONE()], answers })), 0);
    return host.written;
  };
  const auto = { ...VM_PROJECT, executors: { ...VM_PROJECT.executors, cpu: null } };
  // the CPUs entry, Enter: nothing changed, nothing written; then nothing.
  assert.equal((await run1(auto, [9, null, 14])).length, 0);
  // the CPUs entry, 2: written.
  assert.equal(((await run1(auto, [9, "2", 1, 2, 14]))[0] as typeof auto).executors.cpu, 2);
  // a written value: Enter keeps it, auto puts it back to automatic.
  const set = { ...VM_PROJECT, executors: { ...VM_PROJECT.executors, cpu: 2 } };
  assert.equal((await run1(set, [9, null, 14])).length, 0);
  assert.equal(((await run1(set, [9, "auto", 1, 2, 14]))[0] as typeof set).executors.cpu, null);
});

// What the guide applies after writing is what the change asks, and only that (forge team apply on the host, which
// itself never touches an executor that holds a mission: vm-executor.test.ts).
test("a package added is applied now as an install only; a memory change as a restart only; a no applies nothing", async () => {
  const applied = async (vm: typeof VM_PROJECT, answers: (string | number | null)[]) => {
    const { rules } = fakeHost(vm, { vm: true });
    const ctx = fakeContext({ rules: [...rules, ...IN_CLONE()], answers });
    assert.equal(await run(ctx), 0);
    return ctx.attachCalls.map((c) => c.argv.join(" ")).filter((c) => c.includes("'apply'") || c.includes("'converge'"));
  };
  const one = await applied(VM_PROJECT, [11, 1, "vim", 3, 1, 1, 14]);
  assert.equal(one.length, 1);
  assert.ok(one[0].endsWith("'apply' 'install'"), one[0]);
  assert.deepEqual(await applied(VM_PROJECT, [11, 1, "vim", 3, 1, 2, 14]), []);
  // The root disk: a restart, no install.
  const disk = await applied(VM_PROJECT, [10, "80GiB", 1, 1, 14]);
  assert.ok(disk.length === 1 && disk[0].endsWith("'apply' 'restart'"), disk.join("\n"));
});

// Rule 4: a change that is a whole converge (here the size) offers forge team up at the end; a no runs nothing.
test("a size change offers forge team up at the end, and a no neither applies nor converges", async () => {
  const { rules } = fakeHost(VM_PROJECT, { vm: true });
  const ctx = fakeContext({ rules: [...rules, ...IN_CLONE()], answers: [2, 1, 1, 1, 1, 14, 2] });
  assert.equal(await run(ctx), 0);
  assert.ok(ctx.err_lines.some((l) => l.includes("forge team up")) || ctx.out_lines.some((l) => l.includes("forge team up")), text(ctx));
  assert.deepEqual(ctx.attachCalls.filter((c) => /'apply'|'converge'/.test(c.argv.join(" "))), []);
});
