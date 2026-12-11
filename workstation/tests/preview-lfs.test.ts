// #192: forge preview put its worktree in place with the Git LFS filter on, so a
// clone whose LFS object could not be downloaded stopped the whole preview.
// Real git and git-lfs. Skipped when git-lfs is absent, except under CI where it fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdPreview, previewDir } from "../src/commands/git/preview.ts";
import { saveHost } from "../src/services/host/state.ts";
import { createLayout, git, hybridContext } from "../../tests/lib/git-layout.ts";

const present = spawnSync("git", ["lfs", "version"], { stdio: "ignore" }).status === 0;

test("forge preview of a stack whose LFS object is unreachable still puts it in place", { skip: !present && process.env.CI !== "true" }, async (t) => {
  const saved = { home: process.env.FORGE_HOME, cwd: process.cwd() };
  process.env.FORGE_HOME = mkdtempSync(join(tmpdir(), "forge-preview-"));
  const layout = createLayout("web");
  t.after(() => {
    process.chdir(saved.cwd);
    rmSync(process.env.FORGE_HOME!, { recursive: true, force: true });
    if (saved.home === undefined) delete process.env.FORGE_HOME; else process.env.FORGE_HOME = saved.home;
    layout.cleanup();
  });
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] });

  // The agent's branch holds an LFS file, whose object stays in the container.
  const c = layout.container;
  git(c, "lfs", "install", "--local");
  git(c, "checkout", "-q", "-b", "agent/T-3.1", "main");
  writeFileSync(join(c, ".gitattributes"), "*.bin filter=lfs diff=lfs merge=lfs -text\n");
  writeFileSync(join(c, "data.bin"), "data\n");
  writeFileSync(join(c, "package.json"), JSON.stringify({ scripts: { dev: "vite" }, devDependencies: { vite: "^7" } }));
  git(c, "add", ".");
  git(c, "commit", "-q", "-m", "lfs file");
  git(c, "checkout", "-q", "main");
  // The developer's clone has the LFS filter on, and its LFS server does not answer.
  git(layout.clone, "lfs", "install", "--local");
  git(layout.clone, "config", "lfs.url", "http://127.0.0.1:9/info/lfs");

  const ticket = {
    id: "T-3", title: "Paginate", status: "human-review",
    stacks: [{ repository: "web", base: "origin/main", specDir: null, subtasks: [{ id: "T-3.1", branch: "agent/T-3.1", text: "The API", pr: null }] }],
    fixes: 0, unfinished: [], spec: null, answers: null, lastQa: null,
  };
  const ctx = hybridContext({ answers: [2], rules: [
    { match: "'forge-host' 'team' 'for-repo'", stdout: "web\n" },
    { match: "'forge-host' 'team' 'task-base' 'web'", stdout: "" },
    { match: "'forge-host' 'team' 'ticket' 'T-3'", stdout: JSON.stringify(ticket) },
    { match: "'forge-host' 'team' 'repositories'", stdout: `${JSON.stringify({ version: 1, repositories: [{ name: "web", repo: "acme/widgets", deployKey: false, base: "main" }] })}\n` },
  ] });
  process.chdir(layout.clone);

  // No at the question: nothing of the project runs.
  assert.equal(await cmdPreview(ctx, "T-3"), 1);
  assert.match(readFileSync(join(previewDir(layout.clone, "T-3"), "data.bin"), "utf8"), /^version https:\/\/git-lfs/);
});
