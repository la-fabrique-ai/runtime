// Layer 2: real git. What the origin mirror of a level-2 repository (pushed by the human's machine) accepts:
// only branches and tags of the remote repository, never `agent/*`, never another reference, no hook of the
// mirror runs, and an object that would write a config or a hook through a path is refused (fsck).
// The push goes through `git push --receive-pack`, as the human's machine does, with receivePackArgv.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../../shared/src/system/context.ts";
import { dropAgentRefs, ensureEmptyMirror, receivePackArgv } from "../../src/services/git/mirror.ts";
import { pushWasAccepted } from "../../src/commands/team/receive.ts";

let root: string;
let work: string;
let mirror: string;
const git = (args: string[], cwd: string) =>
  execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
    { cwd, encoding: "utf8" }).trim();
// The refs of the mirror, by name.
const refs = () => git(["--git-dir", mirror, "for-each-ref", "--format=%(refname)"], root).split("\n").filter(Boolean);
// git adds the path of the repository to the command: the argv given here stops before it.
// One push of `src` to `dst`, the way the human's machine runs it; the result is git's exit code and its words.
function push(src: string, dst: string): { ok: boolean; out: string } {
  const r = spawnSync("git", ["push", `--receive-pack=${receivePackArgv(mirror).slice(0, -1).join(" ")}`, mirror, `${src}:${dst}`],
    { cwd: work, encoding: "utf8" });
  return { ok: r.status === 0, out: r.stdout + r.stderr };
}

before(async () => {
  root = mkdtempSync(join(tmpdir(), "forge-receive-"));
  process.env.FORGE_MIRRORS = join(root, "mirrors");
  work = join(root, "work");
  mkdirSync(work);
  git(["init", "-q", "-b", "main", "."], work);
  git(["commit", "-q", "--allow-empty", "-m", "base"], work);
  mirror = join(root, "mirrors", "repo-web.git");
  await ensureEmptyMirror(createContext(), mirror, "acme/web");
  // Hooks planted in the mirror: none may run.
  mkdirSync(join(mirror, "hooks"), { recursive: true });
  for (const h of ["pre-receive", "update", "post-receive", "reference-transaction", "post-update"]) {
    const f = join(mirror, "hooks", h);
    writeFileSync(f, `#!/bin/sh\ntouch '${join(root, "hook-ran")}'\n`);
    chmodSync(f, 0o755);
  }
});
after(() => {
  rmSync(root, { recursive: true, force: true });
  delete process.env.FORGE_MIRRORS;
});

test("an empty mirror knows the origin it will be read from", () => {
  assert.equal(git(["--git-dir", mirror, "config", "--get", "remote.origin.url"], root), "git@github.com:acme/web.git");
});

test("branches and tags arrive, a tag and a deleted branch go; no hook of the mirror runs", () => {
  assert.ok(push("HEAD", "refs/heads/main").ok);
  assert.ok(push("HEAD", "refs/heads/feat/x").ok);
  git(["tag", "v1"], work);
  assert.ok(push("refs/tags/v1", "refs/tags/v1").ok);
  assert.deepEqual(refs().sort(), ["refs/heads/feat/x", "refs/heads/main", "refs/tags/v1"]);
  assert.ok(push("", "refs/heads/feat/x").ok);
  assert.deepEqual(refs().sort(), ["refs/heads/main", "refs/tags/v1"]);
  assert.ok(!existsSync(join(root, "hook-ran")));
});

test("an agent branch is refused", () => {
  assert.equal(push("HEAD", "refs/heads/agent/T-1.1").ok, false);
  assert.ok(!refs().some((r) => r.startsWith("refs/heads/agent/")));
});

test("a reference outside the branches and tags of the remote is refused (one way in each)", () => {
  for (const ref of ["refs/notes/commits", "refs/changes/1", "refs/remotes/origin/main", "refs/stash", "refs/pull/1/head", "refs/heads-x/y"]) {
    assert.equal(push("HEAD", ref).ok, false, ref);
  }
  assert.deepEqual(refs().sort(), ["refs/heads/main", "refs/tags/v1"]);
});

test("an object that names a path of the git directory (a config, a hook) is refused by fsck", () => {
  // A commit whose tree holds .git/config, built without a working tree.
  const sh = (args: string[], input?: string) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
    { cwd: work, encoding: "utf8", input }).trim();
  const blob = sh(["hash-object", "-w", "--stdin"], "[core]\nhooksPath=x\n");
  const inner = sh(["mktree"], `100644 blob ${blob}\tconfig\n`);
  const tree = sh(["mktree"], `040000 tree ${inner}\t.git\n`);
  git(["update-ref", "refs/heads/evil", sh(["commit-tree", tree, "-m", "evil"])], work);
  assert.equal(push("refs/heads/evil", "refs/heads/evil").ok, false);
  assert.ok(!refs().includes("refs/heads/evil"));
});

// `receive-pack` exits 0 whatever it refused: what the push got is in the report it sends, read from the packet trace.
function pushTraced(src: string, dst: string): { accepted: boolean; status: number | null } {
  const trace = join(root, `trace-${Math.random().toString(36).slice(2)}`);
  const r = spawnSync("git", ["push", `--receive-pack=env GIT_TRACE_PACKET=${trace} ${receivePackArgv(mirror).slice(0, -1).join(" ")}`, mirror, `${src}:${dst}`],
    { cwd: work, encoding: "utf8" });
  return { accepted: pushWasAccepted(trace), status: r.status };
}

test("a push counts when a reference was accepted or the mirror was already up to date, not when all were refused", () => {
  const accepted = pushTraced("HEAD", "refs/heads/traced");
  assert.deepEqual(accepted, { accepted: true, status: 0 });
  // Nothing to send: the mirror already has it.
  assert.equal(pushTraced("HEAD", "refs/heads/traced").accepted, true);
  // A hidden reference: refused, yet the server exits 0.
  const hidden = pushTraced("HEAD", "refs/pull/1/head");
  assert.equal(hidden.accepted, false);
  assert.notEqual(hidden.status, 0);
  // Mixed: one accepted is enough.
  assert.equal(pushTraced("HEAD", "refs/heads/traced2").accepted, true);
});

test("a trace bigger than the bound is not read: the push does not count (fails closed)", () => {
  const trace = join(root, "trace-huge");
  writeFileSync(trace, "packet: receive-pack> ok refs/heads/x\n");
  truncateSync(trace, 65 * 1024 * 1024); // sparse: costs no disk
  assert.equal(pushWasAccepted(trace), false);
});

test("a branch named exactly agent is refused too, as the machine of the human leaves it out", () => {
  assert.equal(push("HEAD", "refs/heads/agent").ok, false);
  assert.ok(!refs().includes("refs/heads/agent"));
});

test("a mirror that was read by the host (level 3) loses its old agent references when it passes to level 2", async () => {
  const old = git(["rev-parse", "HEAD"], work);
  for (const ref of ["refs/heads/agent/T-1.1", "refs/heads/agent/T-1.2"]) git(["--git-dir", mirror, "fetch", "-q", work, `${old}:${ref}`], root);
  assert.ok(refs().some((r) => r.startsWith("refs/heads/agent/")));
  await dropAgentRefs(createContext(), mirror);
  assert.ok(!refs().some((r) => r.startsWith("refs/heads/agent")), refs().join("\n"));
  assert.ok(refs().includes("refs/heads/main"), "the branches of the remote stay");
});

test("dropping the agent references runs no hook of the mirror, even when its configuration no longer cuts them", async () => {
  const old = git(["rev-parse", "HEAD"], work);
  git(["--git-dir", mirror, "fetch", "-q", work, `${old}:refs/heads/agent/T-9.1`], root);
  // The mirror's own hooksPath is lifted, and a reference-transaction hook is planted in its hooks directory.
  git(["--git-dir", mirror, "config", "--unset", "core.hooksPath"], root);
  const marker = join(root, "hook-ran");
  mkdirSync(join(mirror, "hooks"), { recursive: true });
  const hook = join(mirror, "hooks", "reference-transaction");
  writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\n`);
  chmodSync(hook, 0o755);
  try {
    await dropAgentRefs(createContext(), mirror);
    assert.ok(!refs().some((r) => r.startsWith("refs/heads/agent")), refs().join("\n"));
    assert.ok(!existsSync(marker), "a hook of the mirror ran");
  } finally {
    rmSync(hook, { force: true });
    git(["--git-dir", mirror, "config", "core.hooksPath", "/dev/null"], root);
  }
});
