// T-210.2: what the Hosts page reads of this machine's side of each host (`hosts.state`), and the lag of a host's commit (git-read.ts, the engine's only git).
// Rule 7 (the lag counted for several callers: ancestor, unknown, different), rule 1 (a text a host or a file wrote comes out cleaned and bounded; no path outside the home folder;
// a Lima VM is asked only when the screen says the host does not answer), rule 2 (the last reading is a file the engine writes in one gesture and reads again).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { behindCount, originDistance } from "../console/engine/git-read.ts";
import { readHostsState } from "../console/engine/hosts-state.ts";
import { runtime } from "./console-fixture.ts";

const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8" }).trim();

/** A clone of forge with c1 ← c2 ← c3 on main (HEAD), and `side`, a commit of another line that main does not hold. */
function clone(t: TestContext) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "hosts-state-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(dir, "init", "-q", "-b", "main");
  const commit = (name: string) => { writeFileSync(join(dir, name), name); git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", name); return git(dir, "rev-parse", "HEAD"); };
  const c1 = commit("a"), c2 = commit("b");
  git(dir, "checkout", "-q", "-b", "other", c1);
  const side = commit("side");
  git(dir, "checkout", "-q", "main");
  const c3 = commit("c");
  return { dir, c1, c2, c3, side };
}

test("the lag counts the commits between the host's commit and the tip, and says no number when the commit is unknown or on another line", async (t) => {
  const c = clone(t);
  assert.deepEqual(await behindCount(c.dir, c.c3), { state: "behind", count: 0 });
  assert.deepEqual(await behindCount(c.dir, c.c2), { state: "behind", count: 1 });
  assert.deepEqual(await behindCount(c.dir, c.c1), { state: "behind", count: 2 });
  assert.deepEqual(await behindCount(c.dir, c.side), { state: "different" });
  assert.deepEqual(await behindCount(c.dir, "f".repeat(40)), { state: "unknown" });
  // What `hello` says is checked: nothing that is not a commit id reaches git.
  for (const hostile of ["--output=/tmp/x", "HEAD", "main", "-h", c.c2 + " --all", ""]) assert.deepEqual(await behindCount(c.dir, hostile), { state: "unknown" });
});

test("a folder that is no clone gives no lag and no distance", async (t) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "hosts-state-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(await behindCount(dir, "a".repeat(40)), { state: "unknown" });
  assert.equal(await originDistance(dir), null);
});

test("the distance to origin/main is the last fetch's, never a fetch: none without that reference", async (t) => {
  const c = clone(t);
  assert.equal(await originDistance(c.dir), null);
  git(c.dir, "update-ref", "refs/remotes/origin/main", c.c1);
  assert.deepEqual(await originDistance(c.dir), { ahead: 2, behind: 0 });
  git(c.dir, "update-ref", "refs/remotes/origin/main", c.side);
  assert.deepEqual(await originDistance(c.dir), { ahead: 2, behind: 1 });
});

/** The inventory of the test with more fields on its first host. */
function inventory(r: ReturnType<typeof runtime>, more: object): void {
  const path = r.path("config", "agent-forge", "hosts.json");
  const [first] = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify([{ ...first, ...more }]));
}
const hello = { protocol: 1, commit: "a".repeat(40), commitDate: "2026-12-20T10:00:00Z", verbs: [], capabilities: [] };

test("a host that answered leaves its last reading; it stays when the host no longer answers, in one file only the owner reads", async (t) => {
  const r = runtime(t);
  r.put("hello", hello);
  const listed = await r.action("projects.list", {});
  assert.equal(listed.data[0].forge.hostCommit, "a".repeat(40));
  const file = r.path("hosts-read", "forge-dev.json");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(r.path("hosts-read")), ["forge-dev.json"]); // no neighbouring file left
  r.put("hello", { v: 1, ok: false, error: { code: "unreachable", message: "ssh failed" } });
  r.put("status", { v: 1, ok: false, error: { code: "unreachable", message: "ssh failed" } });
  const silent = await r.action("projects.list", {});
  assert.equal(silent.data[0].connection, "unreachable");
  const { data } = await r.action("hosts.state", { unreachable: ["forge-dev"] });
  assert.equal(data.hosts[0].lastRead.commit, "a".repeat(40));
  assert.match(data.hosts[0].lastRead.version, /^aaaaaaa/);
  assert.match(data.hosts[0].lastRead.at, /^\d{4}-\d\d-\d\dT/);
});

test("a host never read has no last reading and no lag; a reading file is kept to its closed fields, cleaned and bounded", async (t) => {
  const r = runtime(t);
  assert.deepEqual((await r.action("hosts.state", {})).data.hosts[0].lastRead, null);
  assert.equal((await r.action("hosts.state", {})).data.hosts[0].lag, null);
  mkdirSync(r.path("hosts-read"));
  writeFileSync(r.path("hosts-read", "forge-dev.json"), JSON.stringify({ v: 1, at: "2026-12-27T10:00:00Z", version: "\u001b[31m" + "x".repeat(500), commit: "--all",
    project: { repositories: ["web", "../etc", "<b>", ...Array.from({ length: 40 }, (_, i) => `r${i}`)], executors: -3, mode: "root" }, extra: "/etc/passwd" }));
  const read = (await r.action("hosts.state", {})).data.hosts[0].lastRead;
  assert.equal(read.commit, null);
  assert.ok(read.version.length <= 60 && !read.version.includes("\u001b"));
  assert.equal(read.project.repositories[0], "web");
  assert.ok(read.project.repositories.length <= 20 && read.project.repositories.every((n: string) => /^[a-z0-9]/.test(n) && !n.includes("/")));
  assert.deepEqual([read.project.executors, read.project.mode], [null, null]);
  assert.equal("extra" in read, false);
});

test("the project summary joins the reading when the project is read", async (t) => {
  const r = runtime(t);
  r.put("hello", { ...hello, verbs: ["project.read"] });
  await r.action("projects.list", {});
  r.put("project.read", { project: { repositories: { web: { repo: "acme/web", deployKey: true, base: null, contributor: false } }, executors: { count: 3, memory: "4GiB", kind: "vm", disk: "40GiB", packages: [] }, control: { memory: "2GiB" } },
    vm: true, host: { memoryBytes: 8_589_934_592, cpus: 4, reserveBytes: 1, rootDisk: "50GiB" }, bases: { web: "main" }, read: { web: true }, studio: null });
  const size = await r.action("host.size", {});
  assert.equal(size.error, undefined);
  const read = (await r.action("hosts.state", {})).data.hosts[0].lastRead;
  assert.equal(read.commit, "a".repeat(40)); // the version read before is kept
  assert.deepEqual(read.project, { repositories: ["web"], executors: 3, mode: "supervised" });
});

test("a reading of a host this machine forgot goes away", async (t) => {
  const r = runtime(t);
  mkdirSync(r.path("hosts-read"));
  writeFileSync(r.path("hosts-read", "forge-gone.json"), JSON.stringify({ v: 1, at: "2026-12-27T10:00:00Z" }));
  await r.action("hosts.state", {});
  assert.equal(existsSync(r.path("hosts-read", "forge-gone.json")), false);
});

test("what forge update left is read again and cleaned; an attached host says unknown, and so does one with no file", async (t) => {
  const r = runtime(t);
  const dir = r.path("config", "agent-forge", "hosts", "forge-dev");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "last-update.json"), JSON.stringify({
    v: 1, at: "2026-12-26T10:00:00Z", from: "1234567", to: "--evil",
    redo: [{ todo: "x\u001b[2Jy", command: "forge install --host forge-dev", why: Array.from({ length: 30 }, () => "r"), canWait: true }],
    left: [{ name: "e\u0007x", reason: "z".repeat(900) }], output: Array.from({ length: 1000 }, (_, i) => `line ${i} ` + "y".repeat(500)),
  }));
  const update = (await r.action("hosts.state", {})).data.hosts[0].update;
  assert.equal(update.state, "read");
  assert.equal(update.from, "1234567");
  assert.equal(update.to, undefined);
  assert.ok(update.redo[0].why.length <= 10 && !update.redo[0].todo.includes("\u001b"));
  assert.ok(update.left[0].reason.length <= 300 && !update.left[0].name.includes("\u0007"));
  assert.ok(update.output.length <= 200 && update.output.every((l: string) => l.length <= 200));
  assert.equal(update.output.at(-1)!.startsWith("line 999"), true);
  inventory(r, { attached: true });
  assert.deepEqual((await r.action("hosts.state", {})).data.hosts[0].update, { state: "unknown" });
  rmSync(join(dir, "last-update.json"));
  inventory(r, { attached: false });
  assert.deepEqual((await r.action("hosts.state", {})).data.hosts[0].update, { state: "unknown" });
});

test("the inventory's facts are given, and a briefs folder outside the home folder gives no path at all", async (t) => {
  const r = runtime(t);
  inventory(r, { kind: "lima", deployed: "abcdef0123456789", playbookAt: "2026-12-20T09:30:00Z", briefs: { folder: r.path("briefs"), set: "notes" }, project: { repositories: ["web"] }, attached: true });
  const card = (await r.action("hosts.state", {})).data.hosts[0];
  assert.deepEqual([card.kind, card.attached, card.deployed, card.repositories, card.briefs], ["lima", true, "abcdef0", ["web"], { folder: "~/briefs", set: "notes" }]);
  inventory(r, { briefs: { folder: "/etc/secret-place", set: "notes" } });
  assert.deepEqual((await r.action("hosts.state", {})).data.hosts[0].briefs, { folder: null, set: "notes" });
  inventory(r, { briefs: { folder: r.path("..", "elsewhere"), set: "notes" } });
  assert.equal((await r.action("hosts.state", {})).data.hosts[0].briefs.folder, null);
});

/** A `limactl` that records its calls and answers the status given. */
function lima(r: ReturnType<typeof runtime>, status: string, code = 0): void {
  writeFileSync(r.path("bin", "limactl"), `#!/bin/sh\necho "$@" >> "${r.path("lima-calls")}"\necho '{"name":"forge-local","status":"${status}"}'\nexit ${code}\n`);
  chmodSync(r.path("bin", "limactl"), 0o700);
}
const limaCalls = (r: ReturnType<typeof runtime>): string[] => (existsSync(r.path("lima-calls")) ? readFileSync(r.path("lima-calls"), "utf8").trim().split("\n") : []);

test("Lima is asked once, and only for a Lima host the screen says does not answer", async (t) => {
  const r = runtime(t, "forge-local");
  inventory(r, { kind: "lima" });
  lima(r, "Stopped");
  assert.equal((await r.action("hosts.state", {})).data.hosts[0].vm, undefined);
  assert.deepEqual(limaCalls(r), []);
  assert.equal((await r.action("hosts.state", { unreachable: ["forge-local"] })).data.hosts[0].vm, "stopped");
  assert.deepEqual(limaCalls(r), ["list --json forge-local"]);
  lima(r, "Running");
  assert.equal((await r.action("hosts.state", { unreachable: ["forge-local"] })).data.hosts[0].vm, "running");
});

test("no Lima, a failing Lima or an unknown word is « unknown », and a remote host is never asked of Lima", async (t) => {
  const r = runtime(t, "forge-local");
  inventory(r, { kind: "lima" });
  assert.equal((await r.action("hosts.state", { unreachable: ["forge-local"] })).data.hosts[0].vm, "unknown");
  lima(r, "Broken");
  assert.equal((await r.action("hosts.state", { unreachable: ["forge-local"] })).data.hosts[0].vm, "unknown");
  lima(r, "Stopped", 1);
  assert.equal((await r.action("hosts.state", { unreachable: ["forge-local"] })).data.hosts[0].vm, "unknown");
  const remote = runtime(t);
  lima(remote, "Stopped");
  assert.equal((await remote.action("hosts.state", { unreachable: ["forge-dev"] })).data.hosts[0].vm, undefined);
  assert.deepEqual(limaCalls(remote), []);
});

test("a list of unreachable hosts that is not a list of host aliases is refused", async (t) => {
  const r = runtime(t);
  for (const bad of ["forge-dev", ["../x"], [1], Array.from({ length: 60 }, () => "forge-a")]) assert.equal((await r.action("hosts.state", { unreachable: bad })).error.code, "failed");
});

test("this machine: its folder as ~/…, its version, the last fetch's distance to origin/main, the dependencies, and an unknown screen version that is not guessed", async (t) => {
  const r = runtime(t);
  const c = clone(t);
  git(c.dir, "update-ref", "refs/remotes/origin/main", c.c2);
  // The checkout lies inside the (test) home folder: shown as ~/…; its lockfile and pnpm's copy decide the dependencies.
  const inside = r.path("forge");
  execFileSync("cp", ["-r", c.dir, inside]);
  const state = () => r.together(() => readHostsState(r.path(), [], inside));
  let s = (await state()).station;
  assert.deepEqual([s.folder, s.origin, s.dependencies, s.screen], ["~/forge", { state: "ahead", count: 1 }, "missing", null]);
  assert.match(s.version, /^[0-9a-f]{7} \(\d{4}-\d\d-\d\d\)$/);
  writeFileSync(join(inside, "pnpm-lock.yaml"), "lock: 1\n");
  mkdirSync(join(inside, "node_modules", ".pnpm"), { recursive: true });
  writeFileSync(join(inside, "node_modules", ".pnpm", "lock.yaml"), "lock: 1\n");
  assert.equal((await state()).station.dependencies, "installed");
  writeFileSync(join(inside, "pnpm-lock.yaml"), "lock: 2\n");
  assert.equal((await state()).station.dependencies, "outdated");
  rmSync(join(inside, "node_modules", ".pnpm", "lock.yaml"));
  assert.equal((await state()).station.dependencies, "unknown");
  // Outside the home folder: no path is given.
  s = (await r.together(() => readHostsState(r.path(), [], c.dir))).station;
  assert.equal(s.folder, null);
});

test("the engine writes the argv of the terminal gestures: an attached host has none, and « Ajouter un hôte » names no host (T-210.3)", async (t) => {
  const r = runtime(t);
  const own = (await r.action("hosts.state", {})).data;
  assert.equal(own.hosts[0].commands.update[1], "update");
  assert.deepEqual(own.hosts[0].commands.remove.slice(1), ["remove", "--host", own.hosts[0].host]);
  assert.deepEqual(own.commands.attach.slice(1), ["attach"]);
  assert.deepEqual(own.commands.install.slice(1), ["install"]);
  inventory(r, { attached: true });
  assert.deepEqual((await r.action("hosts.state", {})).data.hosts[0].commands, {});
});
