// T-180.2 — CRITICAL FILE (workstation/README.md): the one place where the console's engine runs `git` in the maintainer's clone.
// What an agent's branch holds is hostile data. So here, and nowhere else in the engine:
//  - git is started with an argument LIST (`spawn`, `shell: false`): no shell reads a ref, a path or an address;
//  - its environment is built from nothing (never inherited): no GIT_* variable of the maintainer (GIT_EXTERNAL_DIFF, GIT_CONFIG_PARAMETERS, GIT_SSH_COMMAND,
//    GIT_DIR…), no pager; the user's and the system's git configuration are switched off (GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM);
//  - what the clone's own `.git/config` or attributes could make git run is turned off on the command line, which wins over every file: hooks
//    (`core.hooksPath=/dev/null`), the file-system monitor (`core.fsmonitor=false`), the pager, an external diff and a text conversion (`--no-ext-diff`,
//    `--no-textconv`, `diff.external=`), the attributes file, the automatic gc and maintenance, every transport but ssh and https; a clean/smudge filter
//    only acts between the working tree and the index, and nothing here touches either (a diff from commit to commit);
//  - a ref is a FULL name `refs/remotes/<remote>/…` of a fixed shape, resolved by git to a commit id, and git is then given the id (hexadecimal: it cannot be
//    an option, and a tag cannot take its place); a path comes after `--`, taken literally (`--literal-pathspecs`), and never starts with a dash;
//  - T-206.2, the folder picker (`folderOrigin`): a folder of the maintainer's own machine is NOT a clone and is not trusted. It is looked at with `lstat` (is there a `.git` in it, itself, not above it),
//    then two reads of git with fixed arguments (`rev-parse --show-toplevel`, `config --get remote.origin.url`), bounded in time and in output, under the same options and environment as every call here.
//  - T-210.2, the lag of a host (`behindCount`, `originDistance`): reads of this machine's forge clone only (no network, no fetch), by commit ids that pass `SHA`: is the commit the host said in `hello` an object of the clone,
//    an ancestor of its tip, and how many commits lie between; and how far the clone is from `refs/remotes/origin/main` as the last fetch left it.
//  - T-238.1, the team source (`declareTeamRemote`): the ONE write of the engine in a clone's configuration, the same keys `forge fetch` writes for `forge-<team>` and nothing else, after the team name and the host alias passed their rules; it never changes an address that is there.
//  - the fetch writes only review references (`refs/remotes/…`), from addresses this machine already knows, with no tag, no prune, no submodule, no FETCH_HEAD.
import { spawn } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";

export const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
/** A full remote-tracking ref of the fixed shape, never an option, never a range, never `..`. */
export const REVIEW_REF = /^refs\/remotes\/[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._/-]*$/;
/** The task name a branch must have: `agent/<sub-task id>` exactly, as forge gives it (T-<n>.<n>). */
export const SUBTASK_BRANCH = /^agent\/(T-[1-9][0-9]{0,8}\.[1-9][0-9]{0,8})$/;
const BASE_BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;

export const refIsSafe = (ref: string): boolean => REVIEW_REF.test(ref) && !ref.includes("..") && !ref.includes("//") && !ref.endsWith("/") && !ref.endsWith(".lock");
export const baseIsSafe = (b: string): boolean => BASE_BRANCH.test(b) && b !== "HEAD" && !b.includes("..") && !b.includes("//") && !b.endsWith("/") && !b.endsWith(".lock");
/** The review ref of a sub-task's branch on a team remote; null unless the branch is exactly `agent/<id>` of that sub-task. */
export function teamRef(remote: string, subtask: string, branch: string | null): string | null {
  if (branch === null || SUBTASK_BRANCH.exec(branch)?.[1] !== subtask) return null;
  const ref = `refs/remotes/${remote}/${branch}`;
  return refIsSafe(ref) ? ref : null;
}
/** A path read from git (an agent's file name) that may go after `--`: not empty, no dash first, no control character, bounded. */
export const pathIsSafe = (p: string): boolean => p !== "" && p.length <= 500 && !p.startsWith("-") && !/[\u0000-\u001f\u007f-\u009f]/u.test(p);

/** The bounds of the reading (reported to the screen in the reply, and said in docs/console.md). */
export const LIMITS = {
  /** Files rendered per request (a step of the stack). */
  files: 60,
  /** Lines rendered per request, all files together. */
  lines: 6_000,
  /** Lines (added + removed) of one file above which it is named and not rendered. */
  fileLines: 2_000,
  /** Bytes of git's output kept per call: above, the call is a refusal named « over-limit », never a cut. */
  bytes: 8 * 1024 * 1024,
  readMs: 20_000,
  fetchMs: 120_000,
} as const;

// The options in front of every command: the clone's configuration cannot say otherwise (the command line wins).
const SAFE_CONFIG = [
  "core.hooksPath=/dev/null", "core.fsmonitor=false", "core.pager=cat", "core.attributesFile=/dev/null", "core.quotePath=false", "core.untrackedCache=false",
  "diff.external=", "diff.submodule=short", "gc.auto=0", "maintenance.auto=false", "fetch.recurseSubmodules=false", "fetch.prune=false", "fetch.pruneTags=false",
  "fetch.writeCommitGraph=false", "protocol.allow=never", "protocol.ssh.allow=always", "protocol.https.allow=always", "safe.bareRepository=explicit",
  // What the fetch could still take from the clone's configuration: the program that carries ssh, a credential helper, a proxy command, and the form of a diff's file names.
  "core.sshCommand=ssh", "credential.helper=", "core.gitProxy=", "fetch.fsckObjects=true", "transfer.fsckObjects=true", "diff.noprefix=false", "diff.mnemonicPrefix=false",
];
const GLOBAL = ["--no-pager", "--no-optional-locks", "--literal-pathspecs", ...SAFE_CONFIG.flatMap((c) => ["-c", c])];

/** The environment of a command: nothing of the maintainer's, but what ssh needs when the command talks to a host (`network`). */
export function environment(network: boolean, inherited: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {
    PATH: inherited.PATH ?? "/usr/local/bin:/usr/bin:/bin", LANG: "C", LC_ALL: "C",
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ATTR_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat", PAGER: "cat", GIT_OPTIONAL_LOCKS: "0", GIT_ASKPASS: "/bin/false", SSH_ASKPASS: "/bin/false",
    HOME: network ? inherited.HOME ?? "/nonexistent" : "/nonexistent",
  };
  if (network) for (const k of ["USER", "LOGNAME", "SSH_AUTH_SOCK", "SSH_AGENT_PID"]) if (inherited[k] !== undefined) env[k] = inherited[k]!;
  return env;
}

export type Ran = { code: number | null; stdout: string; stderr: string; /** git's output went over the bound: stdout is not whole. */ capped: boolean; timedOut: boolean };

/** Runs git with the safe options and environment in `cwd`; never rejects (a spawn failure is a code of null). */
export function runGit(cwd: string, args: readonly string[], opts: { network?: boolean; timeoutMs?: number; maxBytes?: number; env?: NodeJS.ProcessEnv } = {}): Promise<Ran> {
  const maxBytes = opts.maxBytes ?? LIMITS.bytes;
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn("git", [...GLOBAL, ...args], { cwd, env: environment(opts.network === true, opts.env), shell: false, stdio: ["ignore", "pipe", "pipe"] });
    } catch { resolve({ code: null, stdout: "", stderr: "", capped: false, timedOut: false }); return; }
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0, capped = false, timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, opts.timeoutMs ?? LIMITS.readMs);
    child.stdout.on("data", (b: Buffer) => { size += b.length; if (size > maxBytes) { capped = true; child.kill("SIGKILL"); } else out.push(b); });
    child.stderr.on("data", (b: Buffer) => { if (Buffer.concat(err).length < 4_096) err.push(b); });
    child.on("error", () => { clearTimeout(timer); resolve({ code: null, stdout: "", stderr: "", capped, timedOut }); });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: capped ? "" : Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), capped, timedOut });
    });
  });
}

/** The commit a full review ref names in this clone, or null (absent, not a commit, or not a safe name). */
export async function resolveRef(root: string, ref: string): Promise<string | null> {
  if (!refIsSafe(ref)) return null;
  const r = await runGit(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]);
  const sha = r.stdout.trim();
  return r.code === 0 && SHA.test(sha) ? sha : null;
}

/** Whether the commit id is an object of this clone. */
export async function hasCommit(root: string, sha: string): Promise<boolean> {
  if (!SHA.test(sha)) return false;
  return (await runGit(root, ["cat-file", "-e", `${sha}^{commit}`])).code === 0;
}

export async function mergeBase(root: string, a: string, b: string): Promise<string | null> {
  if (!SHA.test(a) || !SHA.test(b)) return null;
  const r = await runGit(root, ["merge-base", a, b]);
  const sha = r.stdout.trim();
  return r.code === 0 && SHA.test(sha) ? sha : null;
}

/** T-210.2: where a host's commit stands against this machine's forge clone. `behind`: an ancestor of the tip, `count` commits behind (0: the same commit). `unknown`: not an object of the clone. `different`: known, not an ancestor (the host is ahead, or the branch diverged). Never a number for the last two. */
export type Lag = { state: "behind"; count: number } | { state: "unknown" } | { state: "different" };

/**
 * The lag of a host's commit (the one `hello` gave, checked as hexadecimal) on the tip of the clone at `root`: no network, three reads with fixed arguments.
 * Any failure of git is « unknown »: a number is only given when git proved the commit is an ancestor.
 */
export async function behindCount(root: string, commit: string): Promise<Lag> {
  if (!SHA.test(commit) || !(await hasCommit(root, commit))) return { state: "unknown" };
  const tip = await runGit(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  const head = tip.stdout.trim();
  if (tip.code !== 0 || !SHA.test(head)) return { state: "unknown" };
  const ancestor = await runGit(root, ["merge-base", "--is-ancestor", commit, head]);
  if (ancestor.code === 1) return { state: "different" };
  if (ancestor.code !== 0) return { state: "unknown" };
  const n = await runGit(root, ["rev-list", "--count", `${commit}..${head}`]);
  const count = Number(n.stdout.trim());
  return n.code === 0 && /^\d+$/.test(n.stdout.trim()) && Number.isSafeInteger(count) ? { state: "behind", count } : { state: "unknown" };
}

/** T-210.2: the commit and date of the clone's tip, for the « Ce poste » section; null when git cannot say. */
export async function tipStamp(root: string): Promise<{ commit: string; date: string | null } | null> {
  const c = await runGit(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  const commit = c.stdout.trim();
  if (c.code !== 0 || !SHA.test(commit)) return null;
  const d = await runGit(root, ["log", "-1", "--format=%cI", commit]);
  const date = d.stdout.trim();
  return { commit, date: d.code === 0 && /^\d{4}-\d{2}-\d{2}T/.test(date) && date.length <= 40 ? date : null };
}

/** T-210.2: this clone against `origin/main` as its last fetch left it (never fetches): `behind` commits it lacks, `ahead` commits it has on top; null when there is no such reference. */
export async function originDistance(root: string): Promise<{ behind: number; ahead: number } | null> {
  const r = await runGit(root, ["rev-list", "--left-right", "--count", "HEAD...refs/remotes/origin/main"]);
  const m = /^(\d+)\t(\d+)$/.exec(r.stdout.trim());
  return r.code === 0 && m !== null ? { ahead: Number(m[1]), behind: Number(m[2]) } : null;
}

export type Numstat = { path: string; oldPath: string | null; added: number | null; removed: number | null };

// The diff of two commit ids: no external program, no text conversion, no color, renames found (the command line says -M whatever diff.renames says).
const DIFF = ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-relative", "--src-prefix=a/", "--dst-prefix=b/", "-M"];

/** The files two commits differ in, with their counts (`null`: binary), in git's order. `null` when git could not tell. */
export async function numstat(root: string, from: string, to: string): Promise<Numstat[] | null> {
  if (!SHA.test(from) || !SHA.test(to)) return null;
  const r = await runGit(root, [...DIFF, "--numstat", "-z", from, to, "--"]);
  if (r.code !== 0 || r.capped || r.timedOut) return null;
  const out: Numstat[] = [];
  const parts = r.stdout.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const head = parts[i]!;
    if (head === "") continue;
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(head);
    if (m === null) return null;
    const count = (s: string) => (s === "-" ? null : Number(s));
    if (m[3] === "") { // a rename: the two names follow as their own fields
      const oldPath = parts[++i], path = parts[++i];
      if (oldPath === undefined || path === undefined) return null;
      out.push({ path, oldPath, added: count(m[1]!), removed: count(m[2]!) });
    } else out.push({ path: m[3]!, oldPath: null, added: count(m[1]!), removed: count(m[2]!) });
  }
  return out;
}

/** The patch of the given files between two commit ids. Every path was checked by `pathIsSafe`; `paths` is never empty. `null`: not whole (over the bound or git failed). */
export async function patchOf(root: string, from: string, to: string, paths: readonly string[]): Promise<string | null> {
  if (!SHA.test(from) || !SHA.test(to) || paths.length === 0 || !paths.every(pathIsSafe)) return null;
  const r = await runGit(root, [...DIFF, "--unified=3", from, to, "--", ...paths]);
  return r.code === 0 && !r.capped && !r.timedOut ? r.stdout : null;
}

/** The team remotes this clone already knows for a host: `forge-<team>` whose address is `<host alias>:team-<team>`, as `forge fetch` wrote it. */
export async function knownTeamRemote(root: string, alias: string): Promise<{ team: string; remote: string } | null> {
  const r = await runGit(root, ["config", "--get-regexp", "^remote\\.forge-.+\\.url$"]);
  if (r.code !== 0) return null;
  for (const line of r.stdout.split("\n")) {
    const m = /^remote\.(forge-([a-z][a-z0-9]*(?:-[a-z0-9]+)*))\.url (\S+)$/.exec(line.trim());
    if (m !== null && m[3] === `${alias}:team-${m[2]}`) return { team: m[2]!, remote: m[1]! };
  }
  return null;
}

/** A team name as the host gives it (the rule of `forge fetch`), bounded; it becomes a git remote's name, so nothing else gets through. */
export const TEAM_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
/** A host alias of this machine's inventory (`validHostName`): it starts the address of the team source, never with a dash or a space. */
const HOST_ALIAS = /^forge-[a-z0-9][a-z0-9-]*$/;
export const teamNameIsSafe = (team: string): boolean => team.length <= 60 && TEAM_NAME.test(team);
export const hostAliasIsSafe = (alias: string): boolean => alias.length <= 80 && HOST_ALIAS.test(alias);

/**
 * Declares the team source in a clone that never had it, with what `forge fetch` (`ensureForgeRemote`) writes for it and nothing else: the address `<alias>:team-<team>`, the program that serves
 * the mirror, « no tags », « no tag pruning », and the usual fetch line of the remote's own references. The address is written last, so a write that stopped halfway leaves no source that looks known.
 * Both names are checked before any call to git. An address already there that is not this one is never changed. True when the source is there at the end.
 */
export async function declareTeamRemote(root: string, alias: string, team: string): Promise<boolean> {
  if (!hostAliasIsSafe(alias) || !teamNameIsSafe(team)) return false;
  const remote = `forge-${team}`, url = `${alias}:team-${team}`;
  const was = await runGit(root, ["config", "--local", "--get-all", `remote.${remote}.url`], PICKER);
  if (was.timedOut || was.capped) return false;
  if (was.code === 0) { if (was.stdout.trim() !== url) return false; } else if (was.code !== 1) return false;
  const wanted: [string, string][] = [
    ["uploadpack", `forge-host team upload-pack ${team}`], ["tagOpt", "--no-tags"], ["pruneTags", "false"],
    ["fetch", `+refs/heads/*:refs/remotes/${remote}/*`], ["url", url],
  ];
  for (const [name, value] of wanted) {
    const w = await runGit(root, ["config", "--local", "--", `remote.${remote}.${name}`, value], PICKER);
    if (w.code !== 0) return false;
  }
  return true;
}

/** The address of `origin` as the clone configured it, when it is a GitHub address (`parse` is `parseGithubUrl`); never run through `insteadOf`. */
export async function originAddress(root: string, parse: (url: string) => string | null): Promise<string | null> {
  const r = await runGit(root, ["config", "--get", "remote.origin.url"]);
  const url = r.stdout.trim();
  return r.code === 0 && parse(url) !== null && !url.startsWith("-") && !/\s/.test(url) ? url : null;
}

/**
 * Fetches review references only: `refspecs` are `+refs/heads/<x>:refs/remotes/<y>` built by the caller from checked names. The address is given as such
 * (not a remote name: no configuration decides it), with no tag, no prune, no submodule and no FETCH_HEAD. The branch checked out, the working tree and
 * `.git/config` are not touched. `uploadPack`: the program that serves the repository on the other side (for the team mirror, forge's own).
 */
export async function fetchReviewRefs(
  root: string, address: string, refspecs: readonly string[], opts: { uploadPack?: string; protocols?: readonly string[]; timeoutMs?: number } = {},
): Promise<{ ok: boolean; why: string }> {
  if (address.startsWith("-") || /\s/.test(address)) return { ok: false, why: "address" };
  const specs = refspecs.filter((s) => /^\+refs\/heads\/[A-Za-z0-9][A-Za-z0-9._/-]*:refs\/remotes\/[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(s) && !s.includes(".."));
  if (specs.length === 0 || specs.length !== refspecs.length) return { ok: false, why: "refspec" };
  const allow = (opts.protocols ?? []).flatMap((p) => (/^[a-z]+$/.test(p) ? ["-c", `protocol.${p}.allow=always`] : []));
  const r = await runGit(root, [
    ...allow, "fetch", "--no-tags", "--no-prune", "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-gc", "--no-show-forced-updates", "--quiet",
    ...(opts.uploadPack === undefined ? [] : [`--upload-pack=${opts.uploadPack}`]), "--", address, ...specs,
  ], { network: true, timeoutMs: opts.timeoutMs ?? LIMITS.fetchMs });
  if (r.code === 0) return { ok: true, why: "" };
  return { ok: false, why: r.timedOut ? "timeout" : "failed" };
}

/** T-206.2: what the folder picker learns of a folder: is it the top of a git working tree (`kind`: `.git` is a folder = a main tree, a file = a linked working tree), and its `origin` address as configured. */
export type FolderOrigin = { kind: "main" | "linked"; url: string | null };
const PICKER = { timeoutMs: 5_000, maxBytes: 8_192 } as const;

/**
 * The origin of the git working tree whose top is `dir` (an absolute, real path), or null when `dir` is not the top of one. Nothing is opened: `lstat` looks for `.git` in `dir` itself (a folder
 * inside a repository is not one; a link is not followed); then git, with fixed arguments, says the top of the tree (it must be `dir`: a `.git` that is not a repository, or points elsewhere, is no clone)
 * and the origin address as the clone's configuration holds it, never run through `insteadOf`. Reads only; the options in front of every command turn off what the configuration could make git run.
 */
export async function folderOrigin(dir: string): Promise<FolderOrigin | null> {
  let kind: FolderOrigin["kind"];
  try {
    const st = lstatSync(join(dir, ".git"), { throwIfNoEntry: false });
    if (st === undefined || !(st.isDirectory() || st.isFile())) return null;
    kind = st.isDirectory() ? "main" : "linked";
  } catch { return null; }
  const top = await runGit(dir, ["rev-parse", "--show-toplevel"], PICKER);
  try { if (top.code !== 0 || top.capped || top.timedOut || realpathSync(top.stdout.trim()) !== realpathSync(dir)) return null; } catch { return null; }
  const origin = await runGit(dir, ["config", "--get", "remote.origin.url"], PICKER);
  const url = origin.stdout.trim();
  return { kind, url: origin.code === 0 && !origin.capped && !origin.timedOut && url !== "" && url.length <= 500 && !/[\u0000-\u001f\u007f]/.test(url) ? url : null };
}
