// `forge sync`, on the human's machine (conflicts and sync spec, §5.4): one
// pass that refreshes what the host cannot refresh by itself, then tells it
// which pull requests are merged.
//   1. each repository, by level: with a deploy key the host refreshes it alone
//      (level 1); else with gh logged in and a known working clone, this machine
//      reads GitHub with gh and pushes the result to the host's mirror (level 2,
//      `forge team receive`: no agent, so `--watch` does it too); else
//      `forge team sync <name>` with the agent forwarded in a connection of its own
//      (level 3, only a pass the human asks for: `--watch` never forwards the
//      agent). It says which repositories it leaves, why, and the remedy;
//   2. the tickets in `pr-review`, and the state of each of their pull
//      requests, read with gh (no key of the human's reaches the host);
//   3. `forge team pr-states <ticket>` for a ticket with a merged sub-task.
// `--watch [<minutes>|<seconds>s]` repeats 2 and 3 (and says what 1 leaves)
// every pass; `--json` prints one line per pass.
import { homedir } from "node:os";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { VersionMismatch } from "../../ui/diagnostic.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { mergedElsewhere, prState, reachedBase } from "../../services/git/pr.ts";
import { retryDelayMs } from "../../services/host/backoff.ts";
import { readTicketWhole, readTickets, Unreachable } from "../../services/host/reading.ts";
import { remoteExec, remoteExecForwarding } from "../../services/host/remote.ts";
import { selectHost, type LaptopHost } from "../../services/host/state.ts";
import { chooseLevel, endPushed, knownClone, pushRepository, type DeclaredRepository } from "../../services/git/mirror-push.ts";
import { writeSyncMirrors, writeSyncNotes, type PrLine } from "../../services/git/sync-notes.ts";
import { printNextSteps, type NextAction } from "../../ui/next-steps.ts";

// `stop`: ends a watch after the pass it is in (a test; the command otherwise runs until killed).
export type SyncOptions = { host?: string; json?: boolean; watch?: boolean; stop?: AbortSignal };

// `refreshed` : null for a deploy-key repository, which the host refreshes by
// itself (this pass neither does nor checks it), and for a repository a watch
// leaves to the human's own `forge sync` (`by` "manual"). `tickets` : null when the pull
// requests could not be read, `ticketsError` saying why.
type RepoLine = { name: string; refreshed: boolean | null; by: "agent" | "deploy-key" | "machine" | "manual"; error: string | null };
type TicketPass = { id: string; merged: number; total: number; done: boolean };
type Pass = { version: 1; at: string; repositories: RepoLine[]; tickets: TicketPass[] | null; ticketsError: string | null };

const p = (s: string) => printableText(s);
// Why a watch leaves a repository without a deploy key, and what to do (the console says the same).
export const MANUAL_WHY = "no deploy key, and no gh login with a known clone to refresh it from your machine, so only your SSH agent can fetch it, and nothing in the background uses that";
export const MANUAL_REMEDY = "give it a deploy key (forge project) so the host refreshes it itself, or run forge sync";

// The repositories the host declares, kept for the console (which names those a watch leaves).
function writeMirrors(host: string, declared: { name: string; deployKey: boolean; pushed?: boolean }[], say: (l: string) => void): void {
  try {
    writeSyncMirrors(host, declared);
  } catch (e) {
    say(`the console will not say which repositories need a manual sync: ${p((e as Error).message)}`);
  }
}
const said = (stderr: string, code: number) => p(stderr.trim().split("\n").at(-1) ?? "") || `exit code ${code}`;

export async function cmdSync(ctx: Context, args: string[], opts: SyncOptions = {}): Promise<number> {
  const [raw, extra] = args;
  if (extra !== undefined) throw new ForgeError("forge sync [--watch [<minutes>|<seconds>s]] [--json] [--host <name>]");
  if (raw !== undefined && !opts.watch) throw new ForgeError("a number of minutes goes with --watch: forge sync --watch 10");
  let seconds = 300;
  if (raw !== undefined) {
    // `10s`: seconds, 10 to 3600 (the console watches this way); `10`: minutes, 1 to 60.
    const s = /^([0-9]{1,4})s$/.exec(raw);
    seconds = s ? Number(s[1]) : /^[0-9]{1,3}$/.test(raw) ? Number(raw) * 60 : NaN;
    const ok = s ? seconds >= 10 && seconds <= 3600 : seconds >= 60 && seconds <= 3600;
    if (!ok) throw new ForgeError(`--watch takes a number of minutes from 1 to 60, or of seconds from 10s to 3600s (got ${p(raw)})`);
  }
  const host = await selectHost(ctx, opts.host);
  // With --json, standard output carries the passes and nothing else.
  const say = (l: string) => (opts.json ? ctx.err(l) : ctx.out(l));
  if (!opts.watch) return onePass(ctx, host, opts, say, (l) => ctx.err(l));
  // Watching, each line carries its time: the log says when the last pass ran
  // (the console appends every launch to the same sync-<host>.log).
  const time = () => new Date().toTimeString().slice(0, 8);
  const stamped = (l: string) => say(`${time()} ${l}`);
  const every = seconds % 60 === 0 ? `${seconds / 60} minute${seconds === 60 ? "" : "s"}` : `${seconds} seconds`;
  stamped(`watching ${host.name}: a pass every ${every}`);
  // The repositories are listed at most once a minute (none is fetched: the
  // agent is never forwarded from a watch); the pull requests, at every pass,
  // so that a merge shows within one interval.
  // Between two listings, a line is written only when it changed: the log
  // keeps about one line a minute, not one per pass.
  let refreshedAt = -Infinity;
  let failures = 0;
  const last = new Map<string, string>();
  for (;;) {
    const refresh = Date.now() - refreshedAt >= 60_000;
    if (refresh) refreshedAt = Date.now();
    const changed = (l: string) => {
      const key = l.split(":")[0]!;
      if (refresh || last.get(key) !== l) stamped(l);
      last.set(key, l);
    };
    const code = await onePass(ctx, host, opts, changed, (l) => ctx.err(`${time()} ${l}`), refresh);
    // A failed pass is retried later and later (2 s, 5 s, 15 s, 60 s, then 60 s), never sooner than the interval:
    // a host that does not answer, or refuses a banned address, is not asked every few seconds.
    failures = code === 0 ? 0 : failures + 1;
    if (opts.stop?.aborted) return code;
    await new Promise<void>((r) => {
      const timer = setTimeout(r, Math.max(seconds * 1000, retryDelayMs(failures)));
      opts.stop?.addEventListener("abort", () => { clearTimeout(timer); r(); }, { once: true });
    });
    if (opts.stop?.aborted) return code;
  }
}

// 0: the pass ran; 2: the host does not answer (said on stderr).
async function onePass(
  ctx: Context, host: LaptopHost, opts: SyncOptions, say: (l: string) => void, warn: (l: string) => void, refresh = true,
): Promise<number> {
  try {
    const todo: NextAction[] = [];
    const pass = await run(ctx, host, say, refresh, opts.watch === true, todo);
    if (opts.json) ctx.out(JSON.stringify(pass));
    // A watch writes a log, not a screen: the block closes a single pass. With --json, stdout is the pass's alone.
    if (!opts.watch) printNextSteps(ctx, todo, { json: opts.json, write: opts.json ? warn : undefined });
    return 0;
  } catch (e) {
    if (!(e instanceof Unreachable)) {
      if (!opts.watch || !(e instanceof ForgeError)) throw e;
      warn(`forge sync: ${e.message}`);
      return 1;
    }
    warn(e.message);
    return 2;
  }
}

// `refresh` false: the repositories are not listed (a watch between two
// listings), and the pass only reads the pull requests. A watch never refreshes
// a repository without a deploy key: that takes the agent, so only the human's
// own `forge sync` does.
async function run(
  ctx: Context, host: LaptopHost, say: (l: string) => void, refresh = true, watch = false, todo: NextAction[] = [],
): Promise<Pass> {
  const at = new Date().toISOString();
  const repositories: RepoLine[] = [];
  const clones = new Map<string, string | null>();
  const declared = refresh ? await readRepositories(ctx, host) : [];
  const gh = await ghReady(ctx);
  const levels = new Map<string, number>();
  for (const r of declared) {
    const clone = r.deployKey || gh !== null ? null : await knownClone(ctx, host, r);
    levels.set(r.name, chooseLevel(r, { ghReady: gh === null, clone: clone !== null, cloud: host.kind === "cloud" }));
    clones.set(r.name, clone);
  }
  if (refresh) writeMirrors(host.name, declared.map((r) => ({ name: r.name, deployKey: r.deployKey, pushed: levels.get(r.name) === 2 })), say);
  for (const r of declared) {
    const level = levels.get(r.name);
    if (level === 1) {
      repositories.push({ name: r.name, refreshed: null, by: "deploy-key", error: null });
      say(`${r.name}: refreshed by the host (deploy key)`);
      continue;
    }
    if (level === 2) {
      // Read with gh here, pushed to the host's mirror: no agent forwarded, so a watch does it too.
      const error = await pushRepository(ctx, host, r, clones.get(r.name)!);
      repositories.push({ name: r.name, refreshed: error === null, by: "machine", error });
      say(error === null ? `${r.name}: refreshed by this machine (gh)` : `${r.name}: not refreshed: ${error}`);
      continue;
    }
    // Level 3. A note that this machine pushes it no longer holds: the host reads it again by itself.
    if (r.pushed === true && !watch) {
      const ended = await endPushed(ctx, host, r.name);
      if (ended !== null) say(`${r.name}: ${ended}`);
    }
    if (watch) {
      repositories.push({ name: r.name, refreshed: null, by: "manual", error: MANUAL_WHY });
      say(`${r.name}: not refreshed by --watch: ${MANUAL_WHY}; ${MANUAL_REMEDY}`);
      continue;
    }
    const error = await refreshWithAgent(ctx, host, r.name);
    repositories.push({ name: r.name, refreshed: error === null, by: "agent", error });
    say(error === null ? `${r.name}: refreshed` : `${r.name}: not refreshed: ${error}`);
    // A cloud host never gets the agent: running forge sync again cannot fix it (its line says: a deploy key).
    if (error !== null && host.kind !== "cloud") todo.push({ todo: "refresh the repository again", command: `forge sync --host ${host.name}`, why: [`${r.name} was not refreshed`], canWait: true });
  }
  const tickets: TicketPass[] = [];
  if (gh !== null) {
    say(`pull requests not read: ${gh}`);
    return { version: 1, at, repositories, tickets: null, ticketsError: gh };
  }
  const { reply } = await readTickets(ctx, host, ["pr-review"]);
  // The state of each sub-task's pull request, kept for the console.
  const notes: Record<string, PrLine[]> = {};
  for (const t of reply.tickets) {
    if (t.status !== "pr-review") continue;
    if (typeof t.repository !== "string") {
      say(`${t.id}: the host does not say its repository: update forge on ${host.name}`);
      todo.push({ todo: "update forge on the host", command: `forge update --host ${host.name}`, why: [`${t.id}: the host does not say its repository`], canWait: true });
      continue;
    }
    const { reply: whole } = await readTicketWhole(ctx, host, t.id);
    const live = whole.subtasks.filter((s) => s.kind === "implementation" && s.status !== "cancelled");
    const base = whole.ticket.repositories.find((r) => r.name === t.repository)?.base ?? t.baseBranch ?? "main";
    const merged: string[] = [];
    const lines: PrLine[] = (notes[t.id] = []);
    for (const s of live) {
      const branch = s.branch ?? `agent/${s.id}`;
      const note = (state: PrLine["state"], url: string | null, mergedInto: string[] = [], openInto?: string) =>
        lines.push({ subtask: s.id, branch, state, url, mergedInto, base, ...(openInto ? { openInto } : {}) });
      if (s.pr === null) {
        note("none", null);
        continue;
      }
      try {
        // forge ship's rule: merged, and no newer pull request open on the branch;
        // merged into the repository's base, not into the branch below it.
        const pr = await prState(ctx, homedir(), t.repository, branch);
        if (pr.open !== undefined) note("open", pr.open, [], pr.openInto);
        else if (!pr.merged) note("closed", s.pr);
        else if (await reachedBase(ctx, homedir(), t.repository, pr, base)) {
          merged.push(s.id);
          note("merged", pr.mergedUrl ?? s.pr);
        } else {
          say(`${t.id}: ${s.id}: ${mergedElsewhere(pr, base)}`);
          note("elsewhere", pr.mergedUrl ?? s.pr, pr.mergedInto);
        }
      } catch (e) {
        if (!(e instanceof ForgeError)) throw e;
        say(`${t.id}: ${s.id}: ${p(e.message)}`);
      }
    }
    let done = false;
    if (merged.length > 0) done = await sendMerged(ctx, host, t.id, merged);
    tickets.push({ id: t.id, merged: merged.length, total: live.length, done });
    say(done ? `${t.id}: every pull request is merged, the ticket is done.` : `${t.id}: ${merged.length} of ${live.length} merged`);
  }
  try {
    writeSyncNotes(host.name, notes);
  } catch (e) {
    say(`the console will not show the state of the pull requests: ${p((e as Error).message)}`);
  }
  return { version: 1, at, repositories, tickets, ticketsError: null };
}

// What the host declares (`forge team repositories`); a host that does not
// answer is Unreachable.
async function readRepositories(ctx: Context, host: LaptopHost): Promise<DeclaredRepository[]> {
  const r = await remoteExec(ctx, host, ["forge-host", "team", "repositories"]);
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

// null when refreshed; the reason otherwise. A cloud host never gets the agent.
async function refreshWithAgent(ctx: Context, host: LaptopHost, name: string): Promise<string | null> {
  if (host.kind === "cloud") return "a cloud host never gets your SSH agent: give the repository a deploy key";
  const r = await remoteExecForwarding(ctx, host, ["forge-host", "team", "sync", name]);
  return r.code === 0 ? null : said(r.stderr, r.code);
}

// null when gh can read the pull requests; the reason otherwise.
export async function ghReady(ctx: Context): Promise<string | null> {
  if ((await ctx.exec(["gh", "--version"], { cwd: homedir() })).code !== 0) return "gh is not installed (https://cli.github.com)";
  const auth = await ctx.exec(["gh", "auth", "status", "--hostname", "github.com"], { cwd: homedir() });
  // Logged out, or GitHub out of reach: gh says which.
  if (auth.code !== 0) return `gh auth status failed: ${said(auth.stderr, auth.code)} (logged out? run gh auth login)`;
  return null;
}

// The merged sub-tasks, through the reserved channel; whether the ticket is done.
async function sendMerged(ctx: Context, host: LaptopHost, id: string, merged: string[]): Promise<boolean> {
  const r = await remoteExec(ctx, host, ["forge-host", "team", "pr-states", id], JSON.stringify(merged));
  if (r.code === 1) throw new ForgeError(`${id}: ${said(r.stderr, r.code)}`);
  if (r.code !== 0) throw new Unreachable(said(r.stderr, r.code));
  try {
    const done = (JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "") as { done?: unknown }).done;
    if (typeof done === "boolean") return done;
  } catch {}
  throw new ForgeError(`${host.name} answered something unreadable to pr-states`);
}
