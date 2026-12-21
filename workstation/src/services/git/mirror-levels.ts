// Le niveau de chaque dépôt, et ce qui le rafraîchit sans l'agent (clé matérielle, partie 2) : forge sync,
// l'ouverture du Pilote, `forge team up`, `forge team sync` et `forge project` passent par ici avant de
// transmettre l'agent SSH. L'agent n'est transmis que pour un dépôt qui n'a aucune autre voie (niveau 3),
// et pour un geste que l'humain a lancé.
import { homedir } from "node:os";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { VersionMismatch } from "../../ui/diagnostic.ts";
import { remoteExec } from "../host/remote.ts";
import { Unreachable } from "../host/reading.ts";
import type { LaptopHost } from "../host/state.ts";
import { chooseLevel, endPushed, knownClone, pushRepository, withinBudget, COMMAND_TIMEOUT_MS, type DeclaredRepository, type Level } from "./mirror-push.ts";

const said = (stderr: string, code: number) => printableText(stderr.trim().split("\n").at(-1) ?? "") || `exit code ${code}`;

// null when gh can read GitHub; the reason otherwise. "Logged in" is decided without the network, by whether gh
// holds a token for github.com (`gh auth token`, exit code 0; the token itself is never read into a message).
// `gh auth status` then checks it against GitHub: its failure with a token present is a passing one (a network
// cut, whatever gh says on however many lines), and the reason says so (see `ghUnreachable`).
export async function ghReady(ctx: Context): Promise<string | null> {
  const version = await ctx.exec(["gh", "--version"], { cwd: homedir(), timeoutMs: COMMAND_TIMEOUT_MS });
  if (version.timedOut === true) return `gh --version timed out after ${COMMAND_TIMEOUT_MS / 1000} s`;
  if (version.code !== 0) return "gh is not installed (https://cli.github.com)";
  const token = await ctx.exec(["gh", "auth", "token", "--hostname", "github.com"], { cwd: homedir(), timeoutMs: COMMAND_TIMEOUT_MS });
  if (token.timedOut === true) return `gh auth token timed out after ${COMMAND_TIMEOUT_MS / 1000} s`;
  if (token.code !== 0) return "gh is not logged in to github.com (run gh auth login)";
  const auth = await ctx.exec(["gh", "auth", "status", "--hostname", "github.com"], { cwd: homedir(), timeoutMs: COMMAND_TIMEOUT_MS });
  if (auth.code !== 0) return `${TRANSIENT}${auth.timedOut === true ? "timed out" : said(auth.stderr, auth.code)}`;
  return null;
}

const TRANSIENT = "gh auth status failed with a token present (GitHub out of reach, or a token no longer valid: gh auth login): ";

// Whether the reason `ghReady` gave is a passing failure (a token is held, `gh auth status` did not pass) rather
// than gh missing or logged out: it passes by itself, so a repository the host notes as pushed by this machine
// keeps its note (and is said late) instead of falling to level 3.
export const ghUnreachable = (reason: string | null): boolean => reason !== null && reason.startsWith(TRANSIENT);

// What the host declares (`forge team repositories`); a host that does not answer is Unreachable.
export async function readDeclared(ctx: Context, host: LaptopHost): Promise<DeclaredRepository[]> {
  const r = await remoteExec(ctx, host, ["forge-host", "team", "repositories"], undefined, COMMAND_TIMEOUT_MS);
  if (r.code === 1) throw new ForgeError(said(r.stderr, r.code));
  if (r.code !== 0) throw new Unreachable(said(r.stderr, r.code) || `${host.name} does not answer`);
  let v: unknown;
  try {
    v = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "");
  } catch {
    v = null;
  }
  const list = (v as { version?: unknown; repositories?: unknown } | null)?.repositories;
  const version = (v as { version?: unknown } | null)?.version;
  if (typeof version === "number" && version !== 1) {
    throw new VersionMismatch(`${host.name} answers version ${version} of a list of repositories, not 1: update forge on this machine or on ${host.name}`, 1, version);
  }
  if (version !== 1 || !Array.isArray(list) ||
    !list.every((x) => typeof x === "object" && x !== null && typeof x.name === "string" && typeof x.repo === "string" && typeof x.deployKey === "boolean")) {
    throw new ForgeError(`${host.name} answered something that is not a list of repositories: update forge on this machine or on ${host.name}`);
  }
  return list as DeclaredRepository[];
}

// The level of each declared repository, and the working clone of those at level 2. `gh` is the reason gh
// cannot be used, or null when it can.
export async function planLevels(
  ctx: Context, host: LaptopHost, declared: DeclaredRepository[], gh: string | null,
): Promise<{ levels: Map<string, Level>; clones: Map<string, string | null> }> {
  const levels = new Map<string, Level>();
  const clones = new Map<string, string | null>();
  for (const r of declared) {
    // A transient gh failure does not move a repository the host already notes as pushed by this machine.
    const usable = gh === null || (r.pushed === true && ghUnreachable(gh));
    const clone = r.deployKey || !usable ? null : await knownClone(ctx, host, r);
    levels.set(r.name, chooseLevel(r, { ghReady: usable, clone: clone !== null }));
    clones.set(r.name, clone);
  }
  return { levels, clones };
}

// A repository the host cannot bring up to date, and when it last was (an ISO date, null when never).
export type Late = { name: string; why: string; at: string | null };
export const staleMessage = (l: Late): string =>
  printableText(`${l.name} is not up to date: ${l.why}; last refreshed ${typeof l.at === "string" ? l.at : "never"}`);

export type Prepared = {
  // The level of each repository the host declared (empty when it could not be read).
  levels: Map<string, Level>;
  // Whether a repository has no other way than the agent (level 3), or the host could not say.
  needAgent: boolean;
  // Level 2 repositories this pass could not push.
  late: Late[];
};

// Pushes every level 2 repository (or the `only` ones) from this machine, with no agent. A host that cannot
// say what it declares is not an error here: the command goes on as before, with the agent.
// `budgetMs`: all the pushes together take no longer (what is not pushed by then is said late).
export async function prepareMirrors(ctx: Context, host: LaptopHost, only?: string[], budgetMs?: number): Promise<Prepared> {
  if (budgetMs !== undefined) ctx = withinBudget(ctx, budgetMs);
  let declared: DeclaredRepository[];
  try {
    declared = (await readDeclared(ctx, host)).filter((r) => only === undefined || only.includes(r.name));
  } catch (e) {
    if (!(e instanceof ForgeError) && !(e instanceof Unreachable)) throw e;
    return { levels: new Map(), needAgent: true, late: [] };
  }
  const gh = await ghReady(ctx);
  const { levels, clones } = await planLevels(ctx, host, declared, gh);
  const late: Late[] = [];
  let needAgent = false;
  for (const r of declared) {
    const level = levels.get(r.name)!;
    if (level === 3) {
      needAgent = true;
      // A note that this machine pushes it no longer holds: the host reads it again by itself.
      if (r.pushed === true) await endPushed(ctx, host, r.name);
    } else if (level === 2) {
      const error = await pushRepository(ctx, host, r, clones.get(r.name)!);
      if (error !== null) late.push({ name: r.name, why: error, at: r.pushedAt ?? null });
    }
  }
  return { levels, needAgent, late };
}
