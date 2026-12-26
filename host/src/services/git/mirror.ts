// The forge-owned bare mirror of a container's GitHub repository.
//
// Host-side git must never run inside ~/workspaces/<container>: the agent
// writes that repository (.git/config, hooks), so any git command there would
// run the agent's commands on the host. Instead forge keeps its own bare
// mirror, outside the workspaces directory, and only ever runs git on it.
// The mirror is mounted read-only in the container, which clones from it.
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Context, ExecResult } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { deviceNames, execAsAgentArgv, INSTANCE_LONG_MS } from "../incus/incus.ts";
import { forgeHome } from "../config/paths.ts";
import { validateRepo } from "../../../../shared/src/safe-text/validate.ts";
import { isGitRef } from "../../../../shared/src/ticket/model.ts";

export const MIRROR_MOUNT = "/forge/origin.git";
export const ORIGIN_DEVICE = "origin";

// Where the repository comes from, and which transports git may use for it.
// `lfsUrl` is the Git LFS endpoint of the same repository, when it is not the
// URL itself (an https endpoint ends in /info/lfs); a remote that has none
// uses `url`, which git-lfs reads as an SSH endpoint.
export type GitRemote = { url(ownerRepo: string): string; protocol: string[]; lfsUrl?(ownerRepo: string): string };

// SSH only: every other transport (file, ext, https...) is refused, so a
// hostile URL or redirect cannot reach a local path or run a helper.
export const GITHUB: GitRemote = {
  url: (ownerRepo) => `git@github.com:${ownerRepo}.git`,
  protocol: ["-c", "protocol.allow=never", "-c", "protocol.ssh.allow=always"],
};

// Every host git call runs from "/", not from forge's own working directory:
// forge started from inside ~/workspaces/<c> would otherwise let git discover
// the agent's repository there (its .git/config), even for a --global query.
export const HOST_GIT_CWD = "/";

// Never let git ask a question on a terminal forge does not control.
const GIT_OPTS = { env: { GIT_TERMINAL_PROMPT: "0" }, cwd: HOST_GIT_CWD };

// Reduces a remote URL to its `owner/repo`, whatever its form:
// git@github.com:o/r.git, https://github.com/o/r, ssh://git@github.com/o/r.git
// including through an SSH alias (~/.ssh/config), hence the comparison on the
// path alone and not on the host.
export function remoteRepo(url: string): string {
  const match = url.trim().replace(/\.git$/, "").match(/([^/:]+\/[^/]+)$/);
  return match ? match[1].toLowerCase() : "";
}

// The lowercased owner/repo the mirror was cloned from, or null when there is
// no mirror (no exec at all) or git cannot tell. A probe: never fatal.
export async function mirrorRepo(ctx: Context, mirror: string): Promise<string | null> {
  if (!existsSync(mirror)) return null;
  const r = await ctx.exec(["git", `--git-dir=${mirror}`, "config", "--get", "remote.origin.url"], GIT_OPTS);
  if (r.code !== 0) return null;
  return remoteRepo(r.stdout) || null;
}

// Refuses an existing mirror whose repository (mirrorRepo's answer) is not
// ownerRepo: two repos whose names give the same container.
export function requireMirrorOf(mirror: string, ownerRepo: string, found: string | null): void {
  if (found === ownerRepo.toLowerCase()) return;
  throw new ForgeError(
    `${mirror} is a mirror of ${found ?? "an unknown repository"}, not ${ownerRepo}: ` +
    "two repos share the container name. Move it aside and run the command again.");
}

// `agentHint` : l'indice qui renvoie à forge team up, juste quand l'hôte lit
// avec l'agent transmis ; jamais avec une clé de déploiement (recette #236).
export async function ensureMirror(
  ctx: Context, mirror: string, ownerRepo: string, remote: GitRemote = GITHUB, key?: string, agentHint = key === undefined,
): Promise<"created" | "kept"> {
  validateRepo(ownerRepo);
  if (existsSync(mirror)) {
    requireMirrorOf(mirror, ownerRepo, await mirrorRepo(ctx, mirror));
    return "kept";
  }
  mkdirSync(dirname(mirror), { recursive: true });
  const r = await ctx.exec(
    ["git", ...remote.protocol, "clone", "--bare", remote.url(ownerRepo), mirror], gitOpts(key));
  if (r.code !== 0) {
    throw new ForgeError(
      `create mirror failed: ${r.stderr.trim() || `exit code ${r.code}`}` +
      (agentHint ? "\nDid your SSH agent reach the host? Run forge team up from your machine: it forwards the agent." : ""));
  }
  return "created";
}

// With a deploy key (decision 51), ssh uses that key and nothing else: no
// agent (IdentityAgent=none, and SSH_AUTH_SOCK removed), no other identity,
// no question. The path is quoted for the shell git runs the command with.
//
// `-F /dev/null`: none of the forge user's ssh config, so none of its
// IdentityFile entries (IdentitiesOnly alone still offers them). Its
// known_hosts stays, named explicitly: the playbook writes GitHub's host keys
// there; StrictHostKeyChecking=yes never adds a new one. ConnectTimeout and
// ServerAlive*: a host that does not answer, or a connection that dies,
// ends the fetch instead of holding it.
export function keyEnv(key: string, home: string = forgeHome()): { env: Record<string, string>; unsetEnv: string[] } {
  const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
  const options = [
    "IdentitiesOnly=yes", "IdentityAgent=none", "BatchMode=yes", "StrictHostKeyChecking=yes",
    q(`UserKnownHostsFile=${home}/.ssh/known_hosts`), "ConnectTimeout=30", "ServerAliveInterval=15", "ServerAliveCountMax=4",
  ];
  return {
    env: { GIT_SSH_COMMAND: `ssh -F /dev/null -i ${q(key)} ${options.map((o) => `-o ${o}`).join(" ")}` },
    unsetEnv: ["SSH_AUTH_SOCK"],
  };
}

function gitOpts(key: string | undefined, timeoutMs?: number) {
  const limit = timeoutMs === undefined ? {} : { timeoutMs };
  if (key === undefined) return { ...GIT_OPTS, ...limit };
  const k = keyEnv(key);
  return { ...GIT_OPTS, env: { ...GIT_OPTS.env, ...k.env }, unsetEnv: k.unsetEnv, ...limit };
}

// The branch the remote's HEAD points to (`git ls-remote --symref <url> HEAD`):
// the repository's default branch. null: the repository has no commit (the
// remote then advertises no HEAD). Any other failure is a ForgeError.
export async function remoteDefaultBranch(
  ctx: Context, ownerRepo: string, remote: GitRemote = GITHUB, key?: string,
): Promise<string | null> {
  validateRepo(ownerRepo);
  const r = await ctx.exec(["git", ...remote.protocol, "ls-remote", "--symref", remote.url(ownerRepo), "HEAD"], gitOpts(key, 60_000));
  if (r.code !== 0) {
    const why = r.timedOut ? "timed out after 60 s" : (r.stderr.trim().split("\n").at(-1) ?? "") || `exit code ${r.code}`;
    throw new ForgeError(`cannot read the default branch of ${ownerRepo}: ${why}`);
  }
  const m = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(r.stdout);
  if (!m) return null;
  // Le nom vient du distant : il devient la base d'un ticket et une part de `origin/<base>`.
  const name = m[1]!;
  const shown = JSON.stringify(name.slice(0, 80));
  if (!isGitRef(name)) throw new ForgeError(`cannot read the default branch of ${ownerRepo}: ${shown} is not a branch name`);
  return name;
}

// The URL is on the command line, not read back from the mirror's config, so
// a mirror whose config was altered cannot redirect the fetch. The caller
// decides what a failure means; an invalid repo rejects, like a failed fetch
// would, instead of throwing before the promise exists.
// `timeoutMs`: the fetch is killed past it (its result says `timedOut`).
export async function refreshMirror(
  ctx: Context, mirror: string, ownerRepo: string, remote: GitRemote = GITHUB, key?: string, timeoutMs?: number,
): Promise<ExecResult> {
  validateRepo(ownerRepo);
  return ctx.exec([
    "git", `--git-dir=${mirror}`, ...remote.protocol,
    "fetch", "--prune", "--no-recurse-submodules", remote.url(ownerRepo),
    "+refs/heads/*:refs/heads/*", "+refs/tags/*:refs/tags/*",
  ], gitOpts(key, timeoutMs));
}

// The LFS objects the containers that read them (`lfs: true`) may need: first
// those of the mirror's default branch, then those of the tip of every other
// branch, so a checkout of any branch finds its files. The first fetch is the
// result, and a failure there is fatal for the caller; a failure of the second
// (a branch that points to an object nobody pushed) only comes back as a
// `warning`, or it would fail every sync. Never `--all` nor the tags: a LFS
// file has one version per commit that changes it. Both URLs are on the command
// line: in a bare repository git-lfs reads `HEAD:.lfsconfig`, so a repository
// could otherwise name the endpoint the host sends its credentials to (checked
// on 2026-11-17: the fetch went to the .lfsconfig's host until `lfs.url` was given).
export async function fetchMirrorLfs(
  ctx: Context, mirror: string, ownerRepo: string, remote: GitRemote = GITHUB, key?: string, timeoutMs?: number,
): Promise<ExecResult & { warning?: string }> {
  validateRepo(ownerRepo);
  const url = remote.url(ownerRepo);
  const lfs = (refs: string[]) => ctx.exec([
    "git", `--git-dir=${mirror}`, ...remote.protocol,
    "-c", `lfs.url=${remote.lfsUrl ? remote.lfsUrl(ownerRepo) : url}`,
    "lfs", "fetch", url, ...refs,
  ], gitOpts(key, timeoutMs));
  const head = await lfs(["HEAD"]);
  if (head.code !== 0) return head;
  const listed = await ctx.exec(
    ["git", `--git-dir=${mirror}`, "for-each-ref", "--format=%(refname)", "refs/heads"], GIT_OPTS);
  const branches = listed.stdout.split("\n").filter((r) => r !== "");
  if (listed.code !== 0 || branches.length === 0) return head;
  const others = await lfs(branches);
  return others.code === 0 ? head
    : { ...head, warning: `could not fetch the LFS objects of every branch of ${ownerRepo}: ${others.stderr.trim() || `exit code ${others.code}`}` };
}

// What makes git-lfs read its objects from the mirror, a file of the
// container, and not from the network: its own standalone transfer, aimed at
// the mirror. They end up in the workspace's `.git/config` (`git clone -c`
// writes them before the checkout; a reused workspace gets them from
// pinLfsMirror): a `.lfsconfig` of the repository can name any `lfs.url`, but
// a repository's config file wins over it, so a later checkout, rebase or
// `git lfs pull` keeps reading the mirror (spike, 2026-11-17). An object the
// mirror lacks (an old commit, a tag) gives a pointer, not a failed checkout.
export function lfsMirrorConfig(mirror: string = MIRROR_MOUNT): [string, string][] {
  return [
    ["lfs.url", `file://${mirror}`], ["lfs.standalonetransferagent", "lfs-standalone-file"],
    ["lfs.skipdownloaderrors", "true"],
  ];
}

async function pinLfsMirror(ctx: Context, container: string): Promise<ExecResult> {
  let last: ExecResult = { code: 0, stdout: "", stderr: "" };
  for (const [key, value] of lfsMirrorConfig()) {
    last = await execAsAgentArgv(ctx, container, ["git", "-C", "/workspace", "config", key, value]);
    if (last.code !== 0) return last;
  }
  return last;
}

// In the container, as aiuser. Without `lfs`, the LFS smudge is skipped: the
// mirror holds no LFS object and the container has no network path to fetch
// them. With it, the objects are read from the mirror (fetchMirrorLfs put them
// there) and the new clone's config is pinned to it, in the same call.
export function cloneWorkspace(ctx: Context, container: string, lfs = false): Promise<ExecResult> {
  if (!lfs) {
    return execAsAgentArgv(ctx, container,
      ["env", "GIT_LFS_SKIP_SMUDGE=1", "git", "clone", "--no-local", MIRROR_MOUNT, "/workspace"], { timeoutMs: INSTANCE_LONG_MS });
  }
  const config = lfsMirrorConfig().flatMap(([k, v]) => ["-c", `${k}=${v}`]);
  return execAsAgentArgv(ctx, container, ["git", "clone", ...config, "--no-local", MIRROR_MOUNT, "/workspace"],
    { timeoutMs: INSTANCE_LONG_MS });
}

// A reused workspace may still point at GitHub (or anywhere): re-aim origin.
// A workspace made before `lfs` was turned on keeps its pointers until
// `git lfs pull`: the caller says so.
export async function pointOriginAtMirror(ctx: Context, container: string, lfs = false): Promise<ExecResult> {
  const r = await execAsAgentArgv(ctx, container, ["git", "-C", "/workspace", "remote", "set-url", "origin", MIRROR_MOUNT]);
  return r.code !== 0 || !lfs ? r : pinLfsMirror(ctx, container);
}

export async function hasOriginDevice(ctx: Context, container: string): Promise<boolean> {
  return (await deviceNames(ctx, container)).includes(ORIGIN_DEVICE);
}

// Le miroir des agents d'un dépôt d'un projet : un dépôt nu que forge remplit
// des branches que les exécuteurs rendent (`done`), et que chaque exécuteur
// monte en lecture seule. Ce n'est pas un miroir de GitHub : rien n'y vient du
// réseau. Les hooks sont coupés et les objets reçus vérifiés : ce qu'un agent y
// fait entrer est une donnée, rien n'y tourne sur l'hôte.
export async function ensureBareTeamMirror(ctx: Context, mirror: string): Promise<"created" | "kept"> {
  if (existsSync(mirror)) return "kept";
  mkdirSync(dirname(mirror), { recursive: true });
  const init = await ctx.exec(["git", "init", "--bare", "--quiet", mirror], GIT_OPTS);
  if (init.code !== 0) throw new ForgeError(`create team mirror failed: ${init.stderr.trim() || `exit code ${init.code}`}`);
  for (const [key, value] of [["core.hooksPath", "/dev/null"], ["fetch.fsckObjects", "true"]]) {
    const r = await ctx.exec(["git", `--git-dir=${mirror}`, "config", key, value], GIT_OPTS);
    if (r.code !== 0) throw new ForgeError(`configure team mirror failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
  }
  return "created";
}

// ---------------------------------------------------------------- reçu de la machine de l'humain (niveau 2)
// Un dépôt de niveau 2 n'est pas lu par l'hôte : la machine de l'humain lit GitHub avec `gh`, puis pousse au
// miroir d'origine (`forge team receive`). Ce que le miroir accepte tient ici, sur la ligne de commande de
// git, jamais dans la configuration du miroir ni dans un hook : seules les branches et les étiquettes du
// dépôt distant, jamais `agent/*` (l'espace des branches des agents), aucune autre référence.
export const AGENT_BRANCHES = "refs/heads/agent/";

// `receive.hideRefs` : un refus par défaut (tout `refs/`), puis la levée pour les branches et les
// étiquettes, puis le refus de `agent/*` ; la dernière règle qui correspond l'emporte. git refuse une mise à
// jour d'une référence cachée (« deny updating a hidden ref ») et ne la montre pas au client.
// `core.hooksPath=/dev/null` : aucun hook du miroir ne tourne ; `receive.fsckObjects` : les objets reçus sont
// vérifiés comme ceux du miroir des agents ; `denyDeleteCurrent=ignore` : une branche par défaut renommée chez
// le distant doit pouvoir partir. Ni push-options ni certificat de poussée ne sont annoncés (leur défaut).
// Le chemin que git ajoute après la commande n'existe pas ici : le miroir est celui du dépôt, point.
export function receivePackArgv(mirror: string): string[] {
  const c = (kv: string) => ["-c", kv];
  return [
    "git", ...c("core.hooksPath=/dev/null"), ...c("receive.fsckObjects=true"), ...c("transfer.fsckObjects=true"),
    ...c("receive.denyDeletes=false"), ...c("receive.denyNonFastForwards=false"), ...c("receive.denyDeleteCurrent=ignore"),
    ...c("receive.hideRefs=refs/"), ...c("receive.hideRefs=!refs/heads/"), ...c("receive.hideRefs=!refs/tags/"),
    ...c(`receive.hideRefs=${AGENT_BRANCHES}`),
    "receive-pack", mirror,
  ];
}

// Une branche que `forge team receive default` peut donner pour défaut : un nom que git accepte, hors la branche
// `agent` et `agent/*` (git cache les deux à la poussée : le même sort pour l'une et l'autre).
const isAgentRef = (ref: string): boolean => ref === AGENT_BRANCHES.slice(0, -1) || ref.startsWith(AGENT_BRANCHES);
export const isReceivableBranch = (name: string): boolean => isGitRef(name) && !isAgentRef(`refs/heads/${name}`);

// Un miroir qui passe du niveau 3 (lu par l'hôte, `agent/*` compris) au niveau 2 garde ses anciennes références
// `agent` : la poussée de la machine ne les voit pas (cachées) et ne les retire donc jamais. Elles sont retirées
// ici, à chaque `receive init` (sans effet quand il n'y en a plus).
export async function dropAgentRefs(ctx: Context, mirror: string): Promise<void> {
  const list = await ctx.exec(["git", "-c", "core.hooksPath=/dev/null", `--git-dir=${mirror}`, "for-each-ref", "--format=%(refname)", "refs/heads/agent"], GIT_OPTS);
  if (list.code !== 0) throw new ForgeError(`list the agent references of the mirror failed: ${list.stderr.trim() || `exit code ${list.code}`}`);
  for (const ref of list.stdout.split("\n").filter(isAgentRef)) {
    const r = await ctx.exec(["git", "-c", "core.hooksPath=/dev/null", `--git-dir=${mirror}`, "update-ref", "-d", ref], GIT_OPTS);
    if (r.code !== 0) throw new ForgeError(`drop ${ref} from the mirror failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
  }
}

// Le miroir vide d'un dépôt de niveau 2, avec l'origine qu'on y lira ensuite (remote.origin.url :
// mirrorRepo le relit pour refuser deux dépôts de même nom de container). La machine de l'humain le
// remplit ; rien ne vient du réseau. Les hooks sont coupés et les objets reçus vérifiés dès la création.
export async function ensureEmptyMirror(
  ctx: Context, mirror: string, ownerRepo: string, remote: GitRemote = GITHUB,
): Promise<"created" | "kept"> {
  validateRepo(ownerRepo);
  if (existsSync(mirror)) {
    requireMirrorOf(mirror, ownerRepo, await mirrorRepo(ctx, mirror));
    return "kept";
  }
  mkdirSync(dirname(mirror), { recursive: true });
  const init = await ctx.exec(["git", "init", "--bare", "--quiet", mirror], GIT_OPTS);
  if (init.code !== 0) throw new ForgeError(`create mirror failed: ${init.stderr.trim() || `exit code ${init.code}`}`);
  for (const [key, value] of [
    ["remote.origin.url", remote.url(ownerRepo)], ["core.hooksPath", "/dev/null"], ["receive.fsckObjects", "true"],
  ]) {
    const r = await ctx.exec(["git", `--git-dir=${mirror}`, "config", key, value], GIT_OPTS);
    if (r.code !== 0) throw new ForgeError(`configure mirror failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
  }
  return "created";
}

// Le HEAD du miroir vise la branche par défaut du dépôt distant (knownBase le relit à défaut de base notée).
export async function pointMirrorHead(ctx: Context, mirror: string, branch: string): Promise<void> {
  if (!isReceivableBranch(branch)) throw new ForgeError(`${JSON.stringify(branch.slice(0, 80))} cannot be the default branch of a mirror`);
  const has = await ctx.exec(["git", `--git-dir=${mirror}`, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], GIT_OPTS);
  if (has.code !== 0 || has.stdout.trim() === "") throw new ForgeError(`the mirror has no branch ${branch}: push it first`);
  const r = await ctx.exec(["git", `--git-dir=${mirror}`, "symbolic-ref", "HEAD", `refs/heads/${branch}`], GIT_OPTS);
  if (r.code !== 0) throw new ForgeError(`pointing the mirror at ${branch} failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
}
