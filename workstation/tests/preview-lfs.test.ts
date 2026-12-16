// #192: a worktree was put in place with the Git LFS filter on, so a clone whose
// LFS object could not be downloaded stopped the whole checkout. forge review
// ({tree}) puts its worktree this way (services/git/worktree.ts).
// Real git and git-lfs. Skipped when git-lfs is absent, except under CI where it fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../shared/src/system/context.ts";
import { placeWorktree } from "../src/services/git/worktree.ts";
import { createLayout, git } from "../../tests/lib/git-layout.ts";

const present = spawnSync("git", ["lfs", "version"], { stdio: "ignore" }).status === 0;

test("a worktree of a stack whose LFS object is unreachable is still put in place", { skip: !present && process.env.CI !== "true" }, async (t) => {
  const layout = createLayout("web");
  const dir = join(mkdtempSync(join(tmpdir(), "forge-worktree-")), "T-3");
  t.after(() => { layout.cleanup(); rmSync(join(dir, ".."), { recursive: true, force: true }); });

  // The agent's branch holds an LFS file, whose object stays in the container.
  const c = layout.container;
  git(c, "lfs", "install", "--local");
  git(c, "checkout", "-q", "-b", "agent/T-3.1", "main");
  writeFileSync(join(c, ".gitattributes"), "*.bin filter=lfs diff=lfs merge=lfs -text\n");
  writeFileSync(join(c, "data.bin"), "data\n");
  git(c, "add", ".");
  git(c, "commit", "-q", "-m", "lfs file");
  const sha = git(c, "rev-parse", "HEAD").trim();
  git(c, "checkout", "-q", "main");
  // The developer's clone has the commit and the LFS filter on, and its LFS server does not answer.
  git(layout.clone, "fetch", "-q", c, "agent/T-3.1");
  git(layout.clone, "lfs", "install", "--local");
  git(layout.clone, "config", "lfs.url", "http://127.0.0.1:9/info/lfs");

  await placeWorktree(createContext(), layout.clone, dir, sha);
  assert.match(readFileSync(join(dir, "data.bin"), "utf8"), /^version https:\/\/git-lfs/);
});
