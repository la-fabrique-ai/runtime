// T-206.2: real git folders in a temporary home, for the tests of the folder picker and of the choice of a clone (`folders.list`, `clone.choose`). One home per test; `HOME` is set for the test
// (the engine reads it at each gesture) and given back. A `git` first on the engine's PATH records the arguments it was started with, then runs the real one.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { runtime } from "./console-fixture.ts";

const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
export const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

export const READ = { project: { repositories: { web: { repo: "acme/widgets", deployKey: false, base: null, contributor: false } }, executors: { count: 1, memory: "4GiB", kind: "vm", disk: "40GiB", packages: [] }, control: { memory: "2GiB" } },
  vm: true, host: { memoryBytes: 8_589_934_592, cpus: 4, reserveBytes: 1 }, bases: { web: "main" }, read: { web: true }, studio: null };

export function pickerSetup(t: TestContext) {
  const r = runtime(t);
  r.put("project.read", READ);
  const root = realpathSync(mkdtempSync(join(tmpdir(), "picker-")));
  const home = join(root, "home"), outside = join(root, "outside"), markers = join(root, "markers");
  for (const d of [home, outside, markers]) mkdirSync(d);
  const saved = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { if (saved === undefined) delete process.env.HOME; else process.env.HOME = saved; });
  // The recorder: every git the engine starts is written to `git-calls` (its arguments, after the options in front), then the real git runs.
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const log = join(root, "git-calls");
  writeFileSync(r.path("bin", "git"), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(log)}\nexec ${JSON.stringify(real)} "$@"\n`);
  chmodSync(r.path("bin", "git"), 0o755);
  /** A folder that is a git repository with this origin (null: none); `at` is relative to the home, or absolute. */
  const repo = (at: string, origin: string | null): string => {
    const dir = at.startsWith("/") ? at : join(home, at);
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q", "-b", "main");
    git(dir, "commit", "-q", "--allow-empty", "-m", "init");
    if (origin !== null) git(dir, "remote", "add", "origin", origin);
    return dir;
  };
  const worktree = (main: string, at: string): string => { const dir = join(home, at); git(main, "worktree", "add", "-q", dir, "-b", `w-${at}`); return dir; };
  const link = (name: string, target: string): void => symlinkSync(target, join(home, name));
  // The engine's own read of its commit (`-C <repo> rev-parse`) is not the picker's: it is left out.
  const gitCalls = (): string[] => { try { return readFileSync(log, "utf8").trim().split("\n").filter((l) => l !== "" && !l.startsWith("-C ")); } catch { return []; } };
  const gitConfig = (dir: string, key: string, value: string): void => { git(dir, "config", key, value); };
  const ranMarkers = (): string[] => readdirSync(markers);
  const hosts = r.path("config", "agent-forge", "hosts.json");
  return { r, root, home, outside, markers, repo, worktree, link, gitCalls, gitConfig, ranMarkers, hosts };
}
