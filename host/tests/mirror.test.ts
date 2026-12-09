import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, mkdirSync, rmSync, existsSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { checkDeployKey } from "../src/services/project/deploy-key.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import {
  cloneWorkspace, ensureMirror, fetchMirrorLfs, keyEnv, hasOriginDevice, mirrorRepo, pointOriginAtMirror, refreshMirror,
} from "../src/services/git/mirror.ts";

let dir: string;
let mirror: string;
const saved = process.env.FORGE_MIRRORS;

before(() => {
  dir = mkdtempSync(join(tmpdir(), "forge-mirror-"));
  process.env.FORGE_MIRRORS = join(dir, "mirrors");
  mirror = join(dir, "mirrors", "agent-x.git");
});

after(() => {
  if (saved === undefined) delete process.env.FORGE_MIRRORS;
  else process.env.FORGE_MIRRORS = saved;
  rmSync(dir, { recursive: true, force: true });
});

const NOPROMPT = { GIT_TERMINAL_PROMPT: "0" };

test("ensureMirror creates a bare clone over SSH only", async () => {
  rmSync(join(dir, "mirrors"), { recursive: true, force: true });
  const ctx = fakeContext();
  const r = await ensureMirror(ctx, mirror, "o/r");
  assert.equal(r, "created");
  assert.deepEqual(ctx.calls, [[
    "git", "-c", "protocol.allow=never", "-c", "protocol.ssh.allow=always",
    "clone", "--bare", "git@github.com:o/r.git", mirror,
  ]]);
  assert.deepEqual(ctx.execOptions[0]?.env, NOPROMPT);
  assert.ok(existsSync(join(dir, "mirrors")));
});

test("an existing mirror of the same repo is kept", async () => {
  mkdirSync(mirror, { recursive: true });
  const ctx = fakeContext({ rules: [{ match: "--get remote.origin.url", stdout: "git@github.com:O/R.git\n" }] });
  assert.equal(await ensureMirror(ctx, mirror, "o/r"), "kept");
  assert.ok(!ctx.calls.some((c) => c.includes("clone")));
});

test("a mirror of another repo is refused", async () => {
  mkdirSync(mirror, { recursive: true });
  const ctx = fakeContext({ rules: [{ match: "--get remote.origin.url", stdout: "git@github.com:a/b.git\n" }] });
  await assert.rejects(ensureMirror(ctx, mirror, "o/r"), /mirror of a\/b/);
  assert.ok(!ctx.calls.some((c) => c.includes("clone")));
});

test("an invalid repo never reaches git", async () => {
  const ctx = fakeContext();
  await assert.rejects(ensureMirror(ctx, mirror, "o/r;id"), /repo must be/);
  assert.deepEqual(ctx.calls, []);
});

test("a failing clone surfaces git's stderr and names the forwarded agent", async () => {
  rmSync(join(dir, "mirrors"), { recursive: true, force: true });
  const ctx = fakeContext({ rules: [{ match: "clone --bare", code: 128, stderr: "Permission denied (publickey)" }] });
  const err = await ensureMirror(ctx, mirror, "o/r").then(() => null, (e: Error) => e);
  assert.match(err?.message ?? "", /create mirror failed: Permission denied/);
  assert.match(err?.message ?? "", /forge team up/);
});

test("refreshMirror fetches heads and tags with the URL on the command line", async () => {
  const ctx = fakeContext();
  const r = await refreshMirror(ctx, mirror, "o/r");
  assert.equal(r.code, 0);
  assert.deepEqual(ctx.calls, [[
    "git", `--git-dir=${mirror}`, "-c", "protocol.allow=never", "-c", "protocol.ssh.allow=always",
    "fetch", "--prune", "--no-recurse-submodules", "git@github.com:o/r.git",
    "+refs/heads/*:refs/heads/*", "+refs/tags/*:refs/tags/*",
  ]]);
  assert.deepEqual(ctx.execOptions[0]?.env, NOPROMPT);
});

// Defense in depth: forge started from inside ~/workspaces/<c> must not let
// host git discover the agent's repository there.
test("every host git call on the mirror runs from /, whatever forge's own cwd", async () => {
  rmSync(join(dir, "mirrors"), { recursive: true, force: true });
  const ctx = fakeContext({ rules: [{ match: "--get remote.origin.url", stdout: "git@github.com:o/r.git\n" }] });
  await ensureMirror(ctx, mirror, "o/r");
  mkdirSync(mirror, { recursive: true });
  await mirrorRepo(ctx, mirror);
  await refreshMirror(ctx, mirror, "o/r");
  assert.equal(ctx.calls.length, 3);
  assert.deepEqual(ctx.execOptions.map((o) => o?.cwd), ["/", "/", "/"]);
});

test("refreshMirror rejects an invalid repo before git, as a promise", async () => {
  const ctx = fakeContext();
  await assert.rejects(() => refreshMirror(ctx, mirror, "o/r;id"), /repo must be/);
  const pending = (() => { try { return refreshMirror(ctx, mirror, "o/r;id"); } catch { return null; } })();
  assert.ok(pending instanceof Promise, "refreshMirror threw synchronously");
  await pending.catch(() => {});
  assert.deepEqual(ctx.calls, []);
});

test("mirrorRepo returns null without exec when there is no mirror", async () => {
  const ctx = fakeContext();
  assert.equal(await mirrorRepo(ctx, join(dir, "absent.git")), null);
  assert.deepEqual(ctx.calls, []);
});

test("mirrorRepo returns null when git cannot read the mirror", async () => {
  mkdirSync(mirror, { recursive: true });
  const ctx = fakeContext({ rules: [{ match: "--get remote.origin.url", code: 1 }] });
  assert.equal(await mirrorRepo(ctx, mirror), null);
});

test("an unreadable mirror is refused as a mirror of an unknown repository", async () => {
  mkdirSync(mirror, { recursive: true });
  const ctx = fakeContext({ rules: [{ match: "--get remote.origin.url", code: 128, stderr: "fatal: not a git repository" }] });
  await assert.rejects(ensureMirror(ctx, mirror, "o/r"), /is a mirror of an unknown repository, not o\/r/);
  assert.ok(!ctx.calls.some((c) => c.includes("clone")));
});

test("cloneWorkspace runs in the container as aiuser", async () => {
  const ctx = fakeContext();
  await cloneWorkspace(ctx, "agent-x");
  assert.deepEqual(ctx.calls, [[
    "incus", "--project", "agent-forge", "exec", "agent-x", "--user", "1001", "--group", "1001",
    "--env", "HOME=/home/aiuser", "--", "env", "GIT_LFS_SKIP_SMUDGE=1",
    "git", "clone", "--no-local", "/forge/origin.git", "/workspace",
  ]]);
});

test("pointOriginAtMirror ends with the set-url command", async () => {
  const ctx = fakeContext();
  await pointOriginAtMirror(ctx, "agent-x");
  assert.deepEqual(ctx.calls[0].slice(-8),
    ["--", "git", "-C", "/workspace", "remote", "set-url", "origin", "/forge/origin.git"]);
});

test("hasOriginDevice", async () => {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", "agent-x", { devices: { origin: { type: "disk" }, workspace: { type: "disk" } } });
  fake.addInstance("agent-forge", "agent-y", { devices: { workspace: { type: "disk" } } });
  assert.equal(await hasOriginDevice(fakeContext({ incus: fake }), "agent-x"), true);
  assert.equal(await hasOriginDevice(fakeContext({ incus: fake }), "agent-y"), false);
  assert.equal(await hasOriginDevice(fakeContext({ rules: [{ match: "device list", code: 1 }] }), "agent-x"), false);
});

const BRANCHES: ExecRule = { match: "for-each-ref", stdout: "refs/heads/main\nrefs/heads/other\n" };

test("fetchMirrorLfs fetches HEAD, then the tip of every branch, with the URL and the endpoint given", async () => {
  const ctx = fakeContext({ rules: [BRANCHES] });
  const r = await fetchMirrorLfs(ctx, mirror, "o/r");
  const lfs = ["-c", "protocol.allow=never", "-c", "protocol.ssh.allow=always", "-c", "lfs.url=git@github.com:o/r.git"];
  assert.deepEqual(ctx.calls, [
    ["git", `--git-dir=${mirror}`, ...lfs, "lfs", "fetch", "git@github.com:o/r.git", "HEAD"],
    ["git", `--git-dir=${mirror}`, "for-each-ref", "--format=%(refname)", "refs/heads"],
    ["git", `--git-dir=${mirror}`, ...lfs, "lfs", "fetch", "git@github.com:o/r.git", "refs/heads/main", "refs/heads/other"],
  ]);
  assert.ok(!ctx.calls.flat().some((a) => a === "--all" || a.includes("refs/tags")));
  assert.equal(r.code, 0);
  assert.equal(r.warning, undefined);
});

test("fetchMirrorLfs: a failure on HEAD is the result and nothing else runs; one on the branches is a warning", async () => {
  const head = fakeContext({ rules: [{ match: "fetch git@github.com:o/r.git HEAD", code: 2, stderr: "denied\n" }, BRANCHES] });
  const failed = await fetchMirrorLfs(head, mirror, "o/r");
  assert.equal(failed.code, 2);
  assert.equal(head.calls.length, 1);
  const others = fakeContext({ rules: [{ match: "refs/heads/main refs/heads/other", code: 2, stderr: "missing object\n" }, BRANCHES] });
  const warned = await fetchMirrorLfs(others, mirror, "o/r");
  assert.equal(warned.code, 0);
  assert.match(warned.warning ?? "", /every branch of o\/r: missing object/);
});

test("fetchMirrorLfs uses the remote's own LFS endpoint when it has one", async () => {
  const ctx = fakeContext();
  const remote = { url: (r: string) => `https://h/${r}.git`, lfsUrl: (r: string) => `https://h/${r}.git/info/lfs`, protocol: [] };
  await fetchMirrorLfs(ctx, mirror, "o/r", remote);
  assert.deepEqual(ctx.calls[0].slice(-6), ["-c", "lfs.url=https://h/o/r.git/info/lfs", "lfs", "fetch", "https://h/o/r.git", "HEAD"]);
});

test("fetchMirrorLfs rejects an invalid repo without running anything", async () => {
  const ctx = fakeContext();
  await assert.rejects(fetchMirrorLfs(ctx, mirror, "not a repo"));
  assert.deepEqual(ctx.calls, []);
});

test("cloneWorkspace with lfs reads the objects from the mirror, the settings given to the clone itself", async () => {
  const ctx = fakeContext();
  await cloneWorkspace(ctx, "agent-x", true);
  assert.deepEqual(ctx.calls.map((c) => c.slice(c.indexOf("--") + 1)), [[
    "git", "clone", "-c", "lfs.url=file:///forge/origin.git", "-c", "lfs.standalonetransferagent=lfs-standalone-file",
    "-c", "lfs.skipdownloaderrors=true", "--no-local", "/forge/origin.git", "/workspace",
  ]]);
  assert.ok(!ctx.calls.some((c) => c.includes("GIT_LFS_SKIP_SMUDGE=1")));
});

test("pointOriginAtMirror with lfs pins the workspace too, without it only re-aims origin", async () => {
  const ctx = fakeContext();
  await pointOriginAtMirror(ctx, "agent-x", true);
  assert.equal(ctx.calls.length, 4);
  const plain = fakeContext();
  await pointOriginAtMirror(plain, "agent-x");
  assert.equal(plain.calls.length, 1);
});

// Décision 51 : avec une clé de déploiement, le fetch n'utilise qu'elle, jamais l'agent.
test("with a deploy key, the fetch uses that key alone and no agent, for the LFS fetch too", async () => {
  const ctx = fakeContext({ rules: [{ match: "for-each-ref", stdout: "" }] });
  await refreshMirror(ctx, mirror, "o/r", undefined, "/keys/web key");
  await fetchMirrorLfs(ctx, mirror, "o/r", undefined, "/keys/web key");
  const ssh = `ssh -F /dev/null -i '/keys/web key' -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=${process.env.FORGE_HOME ?? homedir()}/.ssh/known_hosts' -o ConnectTimeout=30 -o ServerAliveInterval=15 -o ServerAliveCountMax=4`;
  for (const o of ctx.execOptions.filter((_, i) => ctx.calls[i].includes("fetch"))) {
    assert.equal(o?.env?.GIT_SSH_COMMAND, ssh);
    assert.deepEqual(o?.unsetEnv, ["SSH_AUTH_SOCK"]);
  }
  assert.equal(ctx.calls.filter((c) => c.includes("fetch")).length, 2);
  // Sans clé : l'agent transmis, comme avant.
  const plain = fakeContext();
  await refreshMirror(plain, mirror, "o/r");
  assert.deepEqual(plain.execOptions[0]?.env, NOPROMPT);
  assert.equal(plain.execOptions[0]?.unsetEnv, undefined);
  // Sans la config ssh de l'utilisateur forge (ses IdentityFile), avec ses known_hosts (GitHub, posé par le playbook).
  assert.deepEqual(keyEnv("/k", "/home/f"), {
    env: { GIT_SSH_COMMAND: "ssh -F /dev/null -i '/k' -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=/home/f/.ssh/known_hosts' -o ConnectTimeout=30 -o ServerAliveInterval=15 -o ServerAliveCountMax=4" },
    unsetEnv: ["SSH_AUTH_SOCK"],
  });
});

test("checkDeployKey wants a file of the forge user, mode 600, never a link; the error names the path, not the content", () => {
  const key = join(dir, "web-deploy");
  writeFileSync(key, "SECRET-KEY-MATERIAL\n", { mode: 0o600 });
  chmodSync(key, 0o600);
  checkDeployKey(key);
  chmodSync(key, 0o644);
  assert.throws(() => checkDeployKey(key), (e: Error) => e.message.includes(key) && /mode 644/.test(e.message) && !e.message.includes("SECRET"));
  chmodSync(key, 0o600);
  const link = join(dir, "web-link");
  symlinkSync(key, link);
  assert.throws(() => checkDeployKey(link), (e: Error) => e.message.includes(link) && /symbolic link/.test(e.message));
  assert.throws(() => checkDeployKey(join(dir, "absent")), /absent.*(no such file|does not exist)/);
});

test("ensureMirror clones with the deploy key alone when it has one", async () => {
  rmSync(join(dir, "mirrors"), { recursive: true, force: true });
  const ctx = fakeContext();
  await ensureMirror(ctx, mirror, "o/r", undefined, "/keys/web");
  const i = ctx.calls.findIndex((c) => c.includes("clone"));
  assert.match(ctx.execOptions[i]?.env?.GIT_SSH_COMMAND ?? "", /^ssh -F \/dev\/null -i '\/keys\/web' /);
  assert.deepEqual(ctx.execOptions[i]?.unsetEnv, ["SSH_AUTH_SOCK"]);
});

// Suites de la PR 222, 1 : un délai sur les fetch, que l'appelant passe.
test("refreshMirror and fetchMirrorLfs take a time limit", async () => {
  const ctx = fakeContext({ rules: [{ match: "for-each-ref", stdout: "refs/heads/main\n" }] });
  await refreshMirror(ctx, mirror, "o/r", undefined, "/k", 120_000);
  await fetchMirrorLfs(ctx, mirror, "o/r", undefined, "/k", 75_000);
  const limits = ctx.calls.map((c, i) => [c.includes("lfs") ? "lfs" : c.includes("fetch") ? "fetch" : "other", ctx.execOptions[i]?.timeoutMs]);
  assert.deepEqual(limits.filter(([k]) => k !== "other"), [["fetch", 120_000], ["lfs", 75_000], ["lfs", 75_000]]);
});
