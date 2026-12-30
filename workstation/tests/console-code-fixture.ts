// T-180.2: a REAL git setup for the tests of the engine's code reading (rule: real repositories in a temporary folder, one per test file): a "team mirror"
// (a bare repository the agents' branches were pushed to), and the maintainer's clone of it, which only knows the `main` branch and the team remote.
// `arm` plants, in the clone, every way git can be made to run a command from a repository (hooks, a clean/smudge filter, a text conversion, an external diff
// driver, a file-system monitor, a pager, attributes in the tree): each writes its own marker file; a test proves a reading never made one.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CodeDeps, TeamAnswer } from "../console/engine/code-read.ts";
import type { TicketWhole } from "../console/engine/forge.ts";

export const HOST = "forge-test";
export const TEAM = "t";
const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
export const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

export type Files = Record<string, string | Buffer>;
export type Fixture = {
  dir: string; work: string; mirror: string; clone: string; markers: string;
  /** Commit on a branch of the working repository (created from `from`), then push it to the mirror. */
  branch(name: string, from: string, files: Files, remove?: string[]): string;
  deps: CodeDeps;
  /** T-238.1: what the fake host side answers (a test changes it), and what was asked of it. */
  host: { open: boolean; team: TeamAnswer; asked: string[] };
  /** The marker files that exist (the names of the traps that ran). */
  ran(): string[];
};

export function makeFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), "code-read-"));
  const work = join(dir, "work"), mirror = join(dir, "mirror.git"), clone = join(dir, "clone"), markers = join(dir, "markers");
  mkdirSync(work); mkdirSync(markers);
  git(work, "init", "-q", "-b", "main");
  git(mirror.replace(/\/mirror\.git$/, ""), "init", "-q", "--bare", mirror);
  const write = (files: Files) => { for (const [p, c] of Object.entries(files)) { mkdirSync(join(work, p, ".."), { recursive: true }); writeFileSync(join(work, p), c); } };
  writeFileSync(join(work, "README.md"), "# readme\n");
  writeFileSync(join(work, "old.txt"), "one\ntwo\nthree\nfour\nfive\n");
  writeFileSync(join(work, ".gitattributes"), "* filter=trap diff=trap\n");
  git(work, "add", "-A"); git(work, "commit", "-q", "-m", "init");
  git(work, "push", "-q", mirror, "main");
  const host: Fixture["host"] = { open: true, team: { team: "runtime" }, asked: [] };
  const fixture: Fixture = {
    dir, work, mirror, clone, markers, host,
    branch(name, from, files, remove = []) {
      git(work, "checkout", "-q", "-B", name, from);
      write(files);
      for (const r of remove) rmSync(join(work, r));
      git(work, "add", "-A"); git(work, "commit", "-q", "-m", `work on ${name}`, "--allow-empty");
      git(work, "push", "-q", "-f", mirror, name);
      return git(work, "rev-parse", "HEAD").trim();
    },
    deps: {
      clonePath: (host, repository) => (host === HOST && repository === "runtime" ? clone : undefined),
      connected: async () => host.open,
      teamOf: async (_h, ownerRepo) => { host.asked.push(ownerRepo); return host.team; },
      fetchOptions: { address: () => mirror, uploadPack: "git-upload-pack", protocols: ["file"] },
    },
    ran: () => readdirSync(markers),
  };
  return fixture;
}

/** The maintainer's clone: only `main`, with the team remote the way `forge fetch` writes it. Call after the branches are pushed. */
export function makeClone(f: Fixture, withRemote = true): void {
  git(f.dir, "clone", "-q", "--single-branch", "--branch", "main", f.mirror, f.clone);
  if (withRemote) git(f.clone, "remote", "add", `forge-${TEAM}`, `${HOST}:team-${TEAM}`);
}

/** Plants every command a repository can make git run; each touches its own marker. Returns the environment variable to set for the external-diff one. */
export function arm(f: Fixture): void {
  const touch = (name: string) => `touch ${join(f.markers, name)}`;
  const set = (k: string, v: string) => git(f.clone, "config", k, v);
  set("filter.trap.clean", `${touch("filter-clean")}; cat`);
  set("filter.trap.smudge", `${touch("filter-smudge")}; cat`);
  set("diff.trap.textconv", `${touch("textconv")}; cat`);
  set("diff.trap.command", `${touch("diff-driver")}; true`);
  set("diff.external", `${touch("diff-external")}; true`);
  set("core.fsmonitor", `${touch("fsmonitor")}; true`);
  set("core.pager", `${touch("pager")}; cat`);
  set("core.sshCommand", `${touch("ssh")}; false`);
  set("credential.helper", `!${touch("credential")}; true`);
  set("uploadpack.packObjectsHook", `${touch("pack-objects-hook")}; exec`);
  const hooks = join(f.dir, "hooks");
  mkdirSync(hooks, { recursive: true });
  for (const name of ["reference-transaction", "post-checkout", "post-merge", "pre-auto-gc", "post-rewrite", "post-index-change"]) {
    for (const where of [hooks, join(f.clone, ".git", "hooks")]) {
      writeFileSync(join(where, name), `#!/bin/sh\n${touch(`hook-${name}`)}\n`);
      chmodSync(join(where, name), 0o755);
    }
  }
  set("core.hooksPath", hooks);
  // The tree of the clone carries the attributes that select the traps for every file.
  writeFileSync(join(f.clone, ".gitattributes"), "* filter=trap diff=trap\n");
}

/** Proves the traps are live: plain git, run by the test itself, makes them write their markers (which are then erased). */
export function proveArmed(f: Fixture, a: string, b: string): string[] {
  git(f.clone, "diff", a, b);
  git(f.clone, "status", "--porcelain");
  writeFileSync(join(f.clone, "probe.txt"), "x\n");
  git(f.clone, "add", "probe.txt"); git(f.clone, "rm", "-q", "--cached", "probe.txt");
  writeFileSync(join(f.clone, "probe.txt"), "");
  const seen = f.ran();
  for (const m of seen) execFileSync("rm", ["-f", join(f.markers, m)]);
  execFileSync("rm", ["-f", join(f.clone, "probe.txt")]);
  return seen;
}

/** The ticket as the host gives it: `base` is a branch name (`ticket.read`, host/src/workstation-api/reads.ts), `startsFrom` its `{ticket, branch}` or null. */
export function ticketOf(subtasks: { id: string; branch: string | null; status?: string; kind?: string }[], tour: string | null = null, over: { base?: string; startsFrom?: { ticket: string; branch: string } | null } = {}): TicketWhole {
  return {
    ticket: { id: "T-1", repositories: [{ name: "runtime", base: over.base ?? "main" }] }, startsFrom: over.startsFrom ?? null,
    tour: tour === null ? null : { commit: tour, complete: true, sensitivity: null, subtasks: {}, steps: [] },
    subtasks: subtasks.map((s, i) => ({ id: s.id, repository: "runtime", position: i + 1, rank: i + 1, status: s.status ?? "done", branch: s.branch, kind: s.kind ?? "implementation" })),
  } as unknown as TicketWhole;
}

/** Everything of the clone but .git, as a path -> content map (the working tree the reading must not change). */
export function tree(root: string, rel = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
    if (e.name === ".git" && rel === "") continue;
    const p = join(rel, e.name);
    if (e.isDirectory()) Object.assign(out, tree(root, p)); else if (existsSync(join(root, p))) out[p] = readFileSync(join(root, p)).toString("latin1");
  }
  return out;
}
