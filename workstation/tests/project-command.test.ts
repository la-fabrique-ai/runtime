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
function fakeHost(project: unknown, opts: { kept?: string[]; publicKeys?: Record<string, string>; readable?: boolean; read?: Record<string, boolean>; known?: Record<string, string> } = {}): { rules: ExecRule[]; host: Host } {
  const host: Host = { written: [], checks: [] };
  const allRead = project === null ? {} : Object.fromEntries(Object.keys((project as { repositories: object }).repositories).map((n) => [n, true]));
  const rules: ExecRule[] = [
    { match: "'project-read'", stdout: `${read(project, opts.kept, {}, { read: opts.read ?? allRead, publicKeys: opts.known ?? {} })}\n` },
    {
      match: "'project-write'",
      stdout: `${JSON.stringify({ version: 1, written: true, publicKeys: opts.publicKeys ?? {} })}\n`,
      respond: (o) => { host.written.push(JSON.parse(o?.input ?? "null")); },
    },
    { match: "'repo-check'", stdout: `${JSON.stringify({ version: 1, repositories: Object.fromEntries(["web", "app", "api"].map((n) => [n,
      { readable: opts.readable ?? true, base: "main", error: opts.readable === false ? "Repository not found." : null }])) })}\n` },

    rpcAnswers("tickets.list", { tickets: [], problems: [] }),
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
  assert.match(text(ctx), /Next: forge team up --host forge-test/);
});

test("an empty repository shows the sentence with the commands; skipped, it is not written", async () => {
  const { rules, host } = fakeHost(null);
  const ctx = fakeContext({
    rules: [...rules, ...IN_CLONE(), { match: "gh auth status", code: 0 }, { match: "gh repo view", stdout: '{"isEmpty":true}\n' }],
    // repository, name, then skip it, and no other repository.
    answers: [null, null, 2, 2],
  });
  assert.equal(await run(ctx), 1);
  assert.match(text(ctx), /o\/web has no commit yet/);
  assert.match(text(ctx), /git push/);
  assert.match(text(ctx), /check again \| skip this repository \| stop/);
  assert.equal(host.written.length, 0);
});

test("an executor of 1 GiB is refused and asked again", async () => {
  const { rules, host } = fakeHost(null);
  const ctx = fakeContext({
    rules: [...rules, ...IN_CLONE(), ...GH_NONE],
    answers: [null, null, 1, 1, 2, 1, 2, "1", "3", 3, 1],
  });
  assert.equal(await run(ctx), 0);
  assert.match(text(ctx), /an executor needs at least 2 GiB/);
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

test("a repository the host cannot read is said, with what to check, and the guide does not go on to the team", async () => {
  const { rules } = fakeHost(null, { readable: false });
  const ctx = fakeContext({ rules: [...rules, ...IN_CLONE(), ...GH_NONE], answers: [null, null, 1, 1, 2, 1, 1, 3, 1] });
  assert.equal(await run(ctx), 1);
  assert.match(text(ctx), /cannot read o\/web: Repository not found/);
  assert.doesNotMatch(text(ctx), /Next: forge team up/);
});

const EXISTING = {
  repositories: { web: { repo: "o/web", deployKey: true, base: null } },
  executors: { count: 2, memory: "4GiB" }, control: { memory: "2GiB" },
};

test("an existing project shows the kept keys as kept; a change of size sends the rest back unchanged", async () => {
  const { rules, host } = fakeHost(EXISTING, { kept: ["tickets.adapter"] });
  const ctx = fakeContext({
    rules: [...rules, ...IN_CLONE()],
    // change the size, the first line, keep it, write, then nothing.
    answers: [2, 1, 1, 1, 8],
  });
  assert.equal(await run(ctx), 0);
  assert.match(text(ctx), /tickets\.adapter[^\n]*kept|kept[^\n]*tickets\.adapter/);
  assert.equal(host.written.length, 1);
  const w = host.written[0] as typeof EXISTING;
  assert.deepEqual(w.repositories, EXISTING.repositories);
  assert.deepEqual(w.executors, { count: 1, memory: "4GiB" });
  assert.deepEqual(w.control, { memory: "2GiB" });
});

test("--json prints the host's line and asks nothing", async () => {
  const { rules } = fakeHost(EXISTING);
  const ctx = fakeContext({ rules });
  assert.equal(await run(ctx, { json: true }), 0);
  assert.equal(JSON.parse(ctx.out_lines.at(-1)!).version, 1);
  assert.equal(ctx.err_lines.filter((l) => l.endsWith("> ") || l.includes("> [")).length, 0);
  // The project read is remembered for forge hosts (#240, lot 2).
  assert.deepEqual(loadHosts()[0]!.project, { repositories: Object.keys(EXISTING.repositories) });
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
  const ctx = fakeContext({ rules: [...unread.rules, ...IN_CLONE()], answers: [8] });
  assert.equal(await run(ctx), 1);
  const checks = ctx.calls.filter((c) => c.join(" ").includes("'repo-check'"));
  assert.equal(checks.length, 1);
  assert.ok(checks[0].join(" ").includes("'app'"));
  assert.match(text(ctx), /cannot read o\/app/);
  assert.doesNotMatch(text(ctx), /Next: forge team up/);

  // Remove it: the project is written without it, and the guide ends well.
  const again = fakeHost(two, { read: { web: true, app: false }, readable: false });
  const ctx2 = fakeContext({ rules: [...again.rules, ...IN_CLONE()], answers: [6, 2, 1, 8] });
  assert.equal(await run(ctx2), 0);
  assert.deepEqual(Object.keys((again.host.written[0] as typeof two).repositories), ["web"]);
});

test("a deploy key the host still cannot read shows its public half again", async () => {
  const withKey = { ...EXISTING, repositories: { web: { repo: "o/web", deployKey: true, base: null } } };
  const h = fakeHost(withKey, { read: { web: false }, readable: false, known: { web: "ssh-ed25519 AAAAPUB forge-deploy-web" } });
  const ctx = fakeContext({ rules: [...h.rules, ...IN_CLONE()], answers: [8] });
  assert.equal(await run(ctx), 1);
  assert.match(text(ctx), /ssh-ed25519 AAAAPUB forge-deploy-web/);
  assert.match(text(ctx), /settings\/keys\/new/);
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

test("a deploy key to create is shown with its command before the write", async () => {
  const { rules } = fakeHost(null, { publicKeys: { web: "ssh-ed25519 AAAAPUB forge-deploy-web" } });
  const ctx = fakeContext({ rules: [...rules, ...IN_CLONE(), ...GH_NONE], answers: [null, null, 1, 2, 2, 1, 1, 3, 2] });
  assert.equal(await run(ctx), 1);
  assert.match(text(ctx), /ssh-keygen -t ed25519 -N "" -C forge-deploy-web/);
});

test("switching a repository that has a deploy key to a deploy key keeps it", async () => {
  const withKey = { ...EXISTING, repositories: { web: { repo: "o/web", deployKey: true, base: null } } };
  const h = fakeHost(withKey);
  const ctx = fakeContext({ rules: [...h.rules, ...IN_CLONE()], answers: [3, 2, 1, 8] });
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
    answers: [6, 2, 8],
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
    answers: [6, 2, 2, 8],
  });
  assert.equal(await run(ctx), 0);
  assert.equal(h.host.written.length, 0);
  assert.match(text(ctx), /could not read the tickets/);
  // A yes removes it.
  const y = fakeHost(TWO);
  const c2 = fakeContext({
    rules: [rpcRefuses("tickets.list", "control-unreachable", "agent-control is not running"), ...y.rules, ...IN_CLONE()],
    answers: [6, 2, 1, 1, 8],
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

// Point 7 et décision 4 : « change the size » dit qu'une limite plus basse peut
// tuer une mission, et, sur une VM de cette machine, qu'elle peut grandir.
test("change the size warns about a lower limit, and on a local VM a refusal says the VM can grow", async () => {
  const lima: LaptopHost = { ...HOST, name: "forge-local", kind: "lima", address: "127.0.0.1", port: 60022 };
  saveHost(lima);
  const h = fakeHost(EXISTING);
  h.rules[0] = { match: "'project-read'", stdout: `${read(EXISTING, [], {}, { read: { web: true }, host: { memoryBytes: 3 * GIB, cpus: 2, reserveBytes: 2 * GIB } })}\n` };
  const ctx = fakeContext({ rules: [...h.rules, ...IN_CLONE()], answers: [2, 8] });
  assert.equal(await cmdProject(ctx, { host: "forge-local", cwd: clone, tty: true }), 0);
  assert.match(text(ctx), /can kill a mission under way/);
  assert.match(text(ctx), /limactl edit[^\n]*forge-local/);
  assert.equal(h.host.written.length, 0);
});

// Recette #236.

test("another number of executors that does not fit at the offered size is offered at the size that fits, 2 GiB at least", async () => {
  // 7 GiB, 640 MiB for the system, 2 for the control: one executor of 4 GiB, or two of 2.
  const ctx = fakeContext({ answers: [2, "2", 1] });
  const line = await askSize(ctx, { memoryBytes: 7 * GIB, cpus: 4, local: false }, 640 * 2 ** 20);
  assert.deepEqual([line?.executors, line?.executorBytes], [2, 2 * GIB]);
  assert.match(text(ctx), /Each executor gets 2 GiB/);
  // Three would need less than 2 GiB each: refused.
  const three = fakeContext({ answers: [2, "3", null] });
  assert.equal(await askSize(three, { memoryBytes: 7 * GIB, cpus: 4, local: false }, 640 * 2 ** 20), null);
  assert.match(text(three), /3 executors of 4 GiB do not fit/);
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

// #235.
test("after a repository is removed, the summary no longer lists its kept keys, and says what stays on the host", async () => {
  const two = { ...EXISTING, repositories: { ...EXISTING.repositories, app: { repo: "o/app", deployKey: false, base: null } } };
  const h = fakeHost(two, { kept: ["repositories.app.specDir", "tickets.adapter"] });
  const ctx = fakeContext({ rules: [...h.rules, ...IN_CLONE()], answers: [6, 2, 1, 7] });
  assert.equal(await run(ctx), 0);
  const last = ctx.out_lines.join("\n").split("Project on forge-test:").at(-1)!;
  assert.doesNotMatch(last, /repositories\.app\.specDir/);
  assert.match(last, /tickets\.adapter/);
  assert.match(text(ctx), /app leaves the project only[^]*mirrors[^]*\/workspace\/app[^]*converge/);
});
