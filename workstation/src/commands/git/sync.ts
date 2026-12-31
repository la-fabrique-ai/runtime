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
//   2. the tickets that have pull requests, whatever their state (T-72: a merge
//      is recognised in any state), and the state of each of those pull
//      requests, read with gh (no key of the human's reaches the host);
//   3. `forge team pr-states <ticket>` for a ticket with a merged sub-task;
//   4. the pull requests the host says have no object (a cancelled sub-task, a cancelled ticket, T-221) are closed with gh
//      (pr-close.ts), also for a ticket done or cancelled, then `forge team pr-closed <ticket>` notes it.
// `--watch [<minutes>|<seconds>s]` repeats 2 and 3 (and says what 1 leaves)
// every pass; `--json` prints one line per pass.
import { homedir } from "node:os";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { closePrsOfTicket, hostClosesPrs } from "../../services/git/pr-close.ts";
import { baseCommits, mergedElsewhere, prState, reachedBase } from "../../services/git/pr.ts";
import { parsePrLink, PR_READ_CAPABILITY, readPrsByNumber, sentOf, type PrRead, type PrSent } from "../../services/git/pr-read.ts";
import { provenOf } from "../../../../shared/src/ticket/merged.ts";
import type { Comment } from "../../../../shared/src/ticket/model.ts";
import { hostHas, readCapabilities } from "../../services/host/capability.ts";
import { retryDelayMs } from "../../services/host/backoff.ts";
import { awaitingHuman, waitingSentence } from "../../services/host/human-wait.ts";
import { readTicketWhole, readTickets, Unreachable } from "../../services/host/reading.ts";
import { remoteExec, remoteExecForwarding } from "../../services/host/remote.ts";
import { selectHost, type LaptopHost } from "../../services/host/state.ts";
import { endPushed, pushRepository } from "../../services/git/mirror-push.ts";
import { ghReady, planLevels, readDeclared } from "../../services/git/mirror-levels.ts";
import { readHeadPrints, writeSyncMirrors, writeSyncNotes, type PrLine } from "../../services/git/sync-notes.ts";
import { prHeadCapability, readPrHead } from "../../services/git/pr-head.ts";
import { syncHeadBlock } from "../../services/git/pr-stack-sync.ts";
import { readTicket } from "../../services/host/stack.ts";
import { printNextSteps, type NextAction } from "../../ui/next-steps.ts";
import { behindAction } from "../../services/host/behind.ts";

// `stop`: ends a watch after the pass it is in (a test; the command otherwise runs until killed).
export type SyncOptions = { host?: string; json?: boolean; watch?: boolean; stop?: AbortSignal };

// `refreshed` : null for a deploy-key repository, which the host refreshes by
// itself (this pass neither does nor checks it), and for a repository a watch
// leaves to the human's own `forge sync` (`by` "manual"). `tickets` : null when the pull
// requests could not be read, `ticketsError` saying why.
type RepoLine = { name: string; refreshed: boolean | null; by: "agent" | "deploy-key" | "machine" | "manual"; error: string | null };
// `unproven` (optional): the sub-tasks GitHub says merged and the host did not prove in its base; absent from a host from before.
type TicketPass = { id: string; merged: number; total: number; done: boolean; unproven?: string[] };
type Pass = { version: 1; at: string; repositories: RepoLine[]; tickets: TicketPass[] | null; ticketsError: string | null };

export { ghReady };
// The states a pass reads (T-72): a merged pull request is recognised in any of them, not in pr-review alone.
const READ_STATES = ["pr-review", "human-review", "qa", "dev"];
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
  let saidWait = false;
  const last = new Map<string, string>();
  for (;;) {
    const refresh = Date.now() - refreshedAt >= 60_000;
    if (refresh) refreshedAt = Date.now();
    const changed = (l: string) => {
      const key = l.split(":")[0]!;
      if (refresh || last.get(key) !== l) stamped(l);
      last.set(key, l);
    };
    // T-130: a host that waits for the human (a signature asked and not given) is said ONCE, not at every pass, and no pass
    // runs for it meanwhile (a watch has no terminal: it asks nothing). A pass is tried again as soon as the wait is lifted.
    if (!process.stdin.isTTY && awaitingHuman(host)) {
      if (!saidWait) { ctx.err(`${time()} ${waitingSentence(host.name)}`); saidWait = true; }
      if (opts.stop?.aborted) return 1;
      await new Promise<void>((r) => {
        const timer = setTimeout(r, Math.min(seconds, 10) * 1000);
        opts.stop?.addEventListener("abort", () => { clearTimeout(timer); r(); }, { once: true });
      });
      if (opts.stop?.aborted) return 1;
      refreshedAt = -Infinity;
      continue;
    }
    if (saidWait) { stamped("the wait for you is over: passes go on"); saidWait = false; }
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
    if (!opts.watch) { const behind = await behindAction(ctx, host); if (behind) todo.push(behind); }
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
  const declared = refresh ? await readDeclared(ctx, host) : [];
  const gh = await ghReady(ctx);
  const { levels, clones } = await planLevels(ctx, host, declared, gh);
  if (refresh) writeMirrors(host.name, declared.map((r) => ({ name: r.name, deployKey: r.deployKey, pushed: levels.get(r.name) === 2 })), say);
  // The tickets held back, by repository (T-28.2): what a repository left alone still lifts, said beside it.
  const held = refresh && declared.length > 0 ? await heldBack(ctx, host) : new Map<string, string[]>();
  const heldNote = (name: string, lifts: string): string => {
    const ids = held.get(name);
    return ids === undefined ? "" : `; ${ids.join(", ")} ${ids.length === 1 ? "is" : "are"} held back: ${lifts}`;
  };
  for (const r of declared) {
    const level = levels.get(r.name);
    if (level === 1) {
      repositories.push({ name: r.name, refreshed: null, by: "deploy-key", error: null });
      say(`${r.name}: nothing to do, the host refreshes it by itself (deploy key)${heldNote(r.name, "it starts at the host's next refresh, no gesture needed")}`);
      continue;
    }
    if (level === 2) {
      // Read with gh here, pushed to the host's mirror: no agent forwarded, so a watch does it too.
      const error = await pushRepository(ctx, host, r, clones.get(r.name)!);
      repositories.push({ name: r.name, refreshed: error === null, by: "machine", error });
      say(error === null
        ? `${r.name}: refreshed by this machine (gh)${heldNote(r.name, "it starts at the orchestrator's next turn")}`
        : `${r.name}: not refreshed: ${error}${heldNote(r.name, "it stays until the repository is refreshed")}`);
      continue;
    }
    // Level 3. A note that this machine pushes it no longer holds: the host reads it again by itself.
    if (r.pushed === true) {
      const ended = await endPushed(ctx, host, r.name);
      if (ended !== null) say(`${r.name}: ${ended}`);
    }
    if (watch) {
      repositories.push({ name: r.name, refreshed: null, by: "manual", error: MANUAL_WHY });
      say(`${r.name}: not refreshed by --watch: ${MANUAL_WHY}; ${MANUAL_REMEDY}${heldNote(r.name, "a forge sync (without --watch) lifts it")}`);
      continue;
    }
    const error = await refreshWithAgent(ctx, host, r.name);
    repositories.push({ name: r.name, refreshed: error === null, by: "agent", error });
    say(error === null ? `${r.name}: refreshed${heldNote(r.name, "it starts at the orchestrator's next turn")}` : `${r.name}: not refreshed: ${error}${heldNote(r.name, "it stays until the repository is refreshed")}`);
    if (error !== null) todo.push({ todo: "refresh the repository again", command: `forge sync --host ${host.name}`, why: [`${r.name} was not refreshed`], canWait: true });
  }
  const tickets: TicketPass[] = [];
  if (gh !== null) {
    say(`pull requests not read: ${gh}`);
    return { version: 1, at, repositories, tickets: null, ticketsError: gh };
  }
  const { reply } = await readTickets(ctx, host, READ_STATES);
  // T-221: asked once a pass, and only when a ticket has something to close (a host without the capability closes nothing).
  const closing = { capable: undefined as boolean | undefined };
  // T-239: whether the host takes what is read on each pull request by its number (its capability, read once a pass).
  let readsPrs: boolean | undefined;
  // The state of each sub-task's pull request, kept for the console.
  const notes: Record<string, PrLine[]> = {};
  // T-245: the print of the head block written last, by ticket (kept in the state file); the capability that says the goal is read once.
  const prints = readHeadPrints(host.name);
  const headCapability = prHeadCapability(ctx, host);
  for (const t of reply.tickets) {
    // A ticket outside pr-review is read only once it has a pull request: one without has nothing to merge.
    if (!READ_STATES.includes(t.status) || (t.status !== "pr-review" && t.prs.length === 0 && (t.prsToCloseCount ?? 0) === 0)) continue;
    if (typeof t.repository !== "string") {
      say(`${t.id}: the host does not say its repository: update forge on ${host.name}`);
      todo.push({ todo: "update forge on the host", command: `forge update --host ${host.name}`, why: [`${t.id}: the host does not say its repository`], canWait: true });
      continue;
    }
    const { reply: whole } = await readTicketWhole(ctx, host, t.id);
    const live = whole.subtasks.filter((s) => s.kind === "implementation" && s.status !== "cancelled");
    const base = whole.ticket.repositories.find((r) => r.name === t.repository)?.base ?? t.baseBranch ?? "main";
    const merged: string[] = [];
    let done = false;
    const unproven: string[] = [];
    // The merge commit of each merged pull request: what proves the host's mirror holds it, whether it
    // was merged, squashed or rebased (T-28).
    const lines: PrLine[] = (notes[t.id] = []);
    // T-239: with a host that takes it, each recorded pull request is read BY ITS NUMBER, one call for the ticket; a sub-task the
    // ticket already says merged (read on the pull request, or on the human's word) is not read again, whatever `main` became.
    const repository = t.repository;
    readsPrs ??= await hostReadsPrs(ctx, host);
    const already = provenOf(whole.comments as unknown as Comment[]);
    let byNumber: Map<number, PrRead> | null = null;
    if (readsPrs) {
      try {
        const wanted = live.filter((s) => !already.has(s.id)).map((s) => parsePrLink(s.pr)).filter((l) => l !== null && l.repository.toLowerCase() === repository.toLowerCase());
        byNumber = await readPrsByNumber(ctx, homedir(), repository, wanted.map((l) => l!.number));
      } catch (e) {
        if (!(e instanceof ForgeError)) throw e;
        say(`${t.id}: ${p(e.message)}`);
      }
    }
    for (const s of live) {
      const branch = s.branch ?? `agent/${s.id}`;
      const note = (state: PrLine["state"], url: string | null, mergedInto: string[] = [], openInto?: string) =>
        lines.push({ subtask: s.id, branch, state, url, mergedInto, base, ...(openInto ? { openInto } : {}) });
      if (s.pr === null) {
        note("none", null);
        continue;
      }
      let fresh: { id: string; commits: Record<string, string[]>; read?: PrSent } | null = null;
      if (readsPrs) {
        if (already.has(s.id)) { merged.push(s.id); note("merged", s.pr); continue; }
        const link = parsePrLink(s.pr);
        const r = link === null ? undefined : byNumber?.get(link.number);
        if (link === null || link.repository.toLowerCase() !== t.repository.toLowerCase()) {
          say(`${t.id}: ${s.id}: its recorded pull request is not one of ${p(t.repository)}: not read`);
          note("none", null);
          continue;
        }
        if (r === undefined) continue; // GitHub was not read for this ticket: said above, tried again at the next pass
        if (r.state === "OPEN") note("open", s.pr, [], r.base);
        else if (r.state === "CLOSED") note("closed", s.pr);
        else if (r.fork) {
          say(`${t.id}: ${s.id}: its pull request comes from a fork: it does not count`);
          note("closed", s.pr);
        } else {
          const sent = sentOf(link.repository, r); // the link's own spelling: the control compares it exactly with the recorded URL
          if (sent === null) {
            say(`${t.id}: ${s.id}: GitHub gives no usable merge commit for ${p(s.pr)}: not sent`);
            continue;
          }
          merged.push(s.id);
          // What the host proves is its own answer (the base, the mirror): this line says only what GitHub says.
          note(r.base === base ? "merged" : "elsewhere", s.pr, r.base === base ? [] : [r.base]);
          fresh = { id: s.id, commits: /^[0-9a-f]{40}$/.test(sent.merge) ? { [s.id]: [sent.merge] } : {}, read: sent };
        }
      } else try {
        // forge ship's rule: merged, and no newer pull request open on the branch;
        // merged into the repository's base, not into the branch below it.
        const pr = await prState(ctx, homedir(), t.repository, branch);
        if (pr.open !== undefined) note("open", pr.open, [], pr.openInto);
        else if (!pr.merged) note("closed", s.pr);
        else if (await reachedBase(ctx, homedir(), t.repository, pr, base)) {
          merged.push(s.id);
          const inBase = await baseCommits(ctx, homedir(), t.repository, pr, base);
          note("merged", pr.mergedUrl ?? s.pr);
          // Sent as soon as it is read, not after the whole ticket: two merges a second apart are two
          // short messages, and the orchestrator's turn between them finds the first already noted (T-72).
          fresh = { id: s.id, commits: inBase.length > 0 ? { [s.id]: inBase } : {} };
        } else {
          say(`${t.id}: ${s.id}: ${mergedElsewhere(pr, base)}`);
          note("elsewhere", pr.mergedUrl ?? s.pr, pr.mergedInto);
        }
      } catch (e) {
        if (!(e instanceof ForgeError)) throw e;
        say(`${t.id}: ${s.id}: ${p(e.message)}`);
      }
      // `done` is the host's answer to the last send: merged ids accumulate there, so the last one says whether the ticket is done.
      if (fresh !== null) {
        const sent = await sendMerged(ctx, host, t.id, [fresh.id], fresh.commits, fresh.read === undefined ? undefined : { [fresh.id]: fresh.read });
        done = sent.done;
        // T-239: merged, with work of the team that the pull request did not carry: said with the commits, the ticket is not closed.
        for (const [id, l] of Object.entries(sent.leftover)) {
          if (id !== fresh.id) continue;
          say(`${t.id}: ${id}: merged, but ${l.count} commit${l.count === 1 ? "" : "s"} of the team (${l.ids.join(" ")}${l.count > l.ids.length ? " …" : ""}) ${l.count === 1 ? "is" : "are"} not in the pull request: the ticket stays open. Review that work (forge ticket ${t.id}), or forge ticket ${t.id} merged if it is to be left`);
        }
        // The host did not prove the branch in its base (a mirror not yet refreshed, a conflict, or a branch GitHub rewrote):
        // said branch by branch with the host's reason, and what follows, never as a plain "merged". The ticket is left as it is.
        for (const id of sent.unproven) {
          const b = live.find((x) => x.id === id)?.branch ?? `agent/${id}`;
          unproven.push(id);
          const reason = sent.why[id] ?? `${b} is not proven in origin/${base}`;
          say(`${t.id}: ${id}: GitHub says ${p(b)} is merged, but the host does not prove it: ${p(reason)}. forge sync again once the mirror is refreshed; if it is still not proven, forge ticket ${t.id} merged closes the ticket on your word, after showing why`);
          todo.push({ todo: `check ${b}, which GitHub says merged and the host does not find in ${base}`, command: `forge ticket ${t.id} merged --host ${host.name}`, why: [`${t.id}: ${id} is not proven in the host's ${base}`], canWait: true });
        }
      }
    }
    tickets.push({ id: t.id, merged: merged.length - unproven.length, total: live.length, done, ...(unproven.length > 0 ? { unproven } : {}) });
    await closeWithoutObject(ctx, host, t.id, t.repository, whole, closing, say);
    // The name of the team's repository (what the host's stack is keyed by) is the one of a sub-task whose pull request is in this repository.
    const team = live.find((s) => parsePrLink(s.pr)?.repository.toLowerCase() === repository.toLowerCase())?.repository;
    if (team !== undefined) await keepHeadBlock(ctx, host, t.id, team, repository, lines, prints, headCapability, say);
    say(done ? `${t.id}: every pull request is merged, the ticket is done.`
      : unproven.length > 0 ? `${t.id}: ${merged.length - unproven.length} of ${live.length} merged; ${unproven.join(", ")} not proven by the host, the ticket stays open`
      : `${t.id}: ${merged.length} of ${live.length} merged`);
  }
  await closeInFinishedTickets(ctx, host, closing, say);
  try {
    // The prints of the tickets this pass did not read are kept only while the host still lists the ticket.
    const listed = new Set(reply.tickets.map((x) => x.id));
    writeSyncNotes(host.name, notes, new Date(), Object.fromEntries(Object.entries(prints).filter(([id]) => listed.has(id))));
  } catch (e) {
    say(`the console will not show the state of the pull requests: ${p((e as Error).message)}`);
  }
  return { version: 1, at, repositories, tickets, ticketsError: null };
}

// T-245: the head block of the ticket's pull requests and the place of their titles, brought up to date when the stack changed (the print
// in the state file says whether it did). The stack is read from the host only for a ticket that has, or had, several pull requests.
async function keepHeadBlock(
  ctx: Context, host: LaptopHost, id: string, team: string, repository: string, lines: PrLine[], prints: Record<string, string>,
  headCapability: () => Promise<boolean>, say: (l: string) => void,
): Promise<void> {
  if (lines.length < 2 && prints[id] === undefined) return;
  try {
    const stack = await readTicket(ctx, host, id, team);
    await syncHeadBlock(ctx, homedir(), repository, stack, lines, await readPrHead(stack, headCapability), prints, say);
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    say(`${id}: the head block of its pull requests is not looked at: ${p(e.message)}`);
  }
}

// T-221: the pull requests without object of a ticket the pass has read (cancelled sub-tasks of a ticket that lives).
async function closeWithoutObject(
  ctx: Context, host: LaptopHost, id: string, repository: string, whole: Awaited<ReturnType<typeof readTicketWhole>>["reply"],
  closing: { capable: boolean | undefined }, say: (l: string) => void,
): Promise<void> {
  if ((whole.prsToClose ?? []).length === 0) return;
  closing.capable ??= await hostClosesPrs(ctx, host);
  await closePrsOfTicket(ctx, host, id, { root: homedir(), ownerRepo: repository, whole, capable: closing.capable, say });
}

// T-221: the tickets done or cancelled that still have pull requests to close (the list counts them), read only when the host says it
// can: a done ticket whose sub-task was delivered then cancelled without object (T-202.6), and a cancelled ticket.
async function closeInFinishedTickets(ctx: Context, host: LaptopHost, closing: { capable: boolean | undefined }, say: (l: string) => void): Promise<void> {
  closing.capable ??= await hostClosesPrs(ctx, host);
  if (!closing.capable) return;
  let finished;
  try {
    finished = (await readTickets(ctx, host, ["done", "cancelled"])).reply.tickets;
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    say(`the pull requests to close are not read: ${p(e.message)}`);
    return;
  }
  for (const t of finished) {
    if ((t.prsToCloseCount ?? 0) === 0) continue;
    if (typeof t.repository !== "string") { say(`${t.id}: the host does not say its repository: no pull request is closed`); continue; }
    await closePrsOfTicket(ctx, host, t.id, { root: homedir(), ownerRepo: t.repository, capable: true, say });
  }
}

// The tickets ready but held back, by repository they work on; empty when the host does not say or cannot be read
// (the pass goes on without that note).
async function heldBack(ctx: Context, host: LaptopHost): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  try {
    const { reply } = await readTickets(ctx, host, ["dev"]);
    for (const t of reply.tickets) {
      // Only a ticket the mirror alone holds: one that still waits for another ticket is not lifted by a refresh.
      if (t.retained !== true || !(t.dependsOn ?? []).every((x) => x.satisfied)) continue;
      // Named only beside the repository that is behind: the host's `mirrorWait` begins with its name.
      for (const name of t.repositories ?? []) {
        if (t.mirrorWait?.startsWith(`${name}:`)) out.set(name, [...(out.get(name) ?? []), t.id]);
      }
    }
  } catch {}
  return out;
}

// null when refreshed; the reason otherwise.
async function refreshWithAgent(ctx: Context, host: LaptopHost, name: string): Promise<string | null> {
  const r = await remoteExecForwarding(ctx, host, ["forge-host", "team", "sync", name]);
  return r.code === 0 ? null : said(r.stderr, r.code);
}

// The merged sub-tasks, through the reserved channel; whether the ticket is done.
// `commits`: their merge commits, which the host keeps for the orchestrator (T-28). A host from before
// reads only the array of ids: it refuses the object, and the ids go alone.
// `unproven`: the ids the host did not prove, and `why` its sentence for each (optional fields of the answer; none from a host from before).
// `prs` (T-239): what was read on the recorded pull request, sent only to a host that announced the capability: never to another,
// and with no fallback on the text of an error for this field.
async function sendMerged(
  ctx: Context, host: LaptopHost, id: string, merged: string[], commits: Record<string, string[]>, prs?: Record<string, PrSent>,
): Promise<{ done: boolean; unproven: string[]; why: Record<string, string>; leftover: Record<string, { count: number; ids: string[] }> }> {
  const withCommits = Object.keys(commits).length > 0;
  const body = prs !== undefined ? { merged, ...(withCommits ? { commits } : {}), prs } : withCommits ? { merged, commits } : merged;
  let r = await remoteExec(ctx, host, ["forge-host", "team", "pr-states", id], JSON.stringify(body));
  if (prs === undefined && withCommits && r.code === 1 && /JSON array of sub-task ids/.test(r.stderr)) {
    r = await remoteExec(ctx, host, ["forge-host", "team", "pr-states", id], JSON.stringify(merged));
  }
  if (r.code === 1) throw new ForgeError(`${id}: ${said(r.stderr, r.code)}`);
  if (r.code !== 0) throw new Unreachable(said(r.stderr, r.code));
  try {
    const a = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "") as { done?: unknown; unproven?: unknown; why?: unknown; leftover?: unknown };
    const unproven = (Array.isArray(a.unproven) ? a.unproven.filter((x): x is string => typeof x === "string") : []).filter((x) => merged.includes(x));
    // `why` (optional, T-220): the host's sentence for each: which branch, against which base, what is missing.
    const why: Record<string, string> = typeof a.why === "object" && a.why !== null && !Array.isArray(a.why)
      ? Object.fromEntries(Object.entries(a.why).filter(([k, v]) => unproven.includes(k) && typeof v === "string")) : {};
    // `leftover` (optional, T-239): by sub-task, how many commits of the team the merged pull request did not carry, and their short ids.
    const leftover: Record<string, { count: number; ids: string[] }> = {};
    if (typeof a.leftover === "object" && a.leftover !== null && !Array.isArray(a.leftover)) {
      for (const [k, v] of Object.entries(a.leftover)) {
        const l = v as { count?: unknown; ids?: unknown };
        if (typeof l?.count === "number" && l.count > 0 && Array.isArray(l.ids)) leftover[k] = { count: l.count, ids: l.ids.filter((x): x is string => typeof x === "string" && /^[0-9a-f]{12}$/.test(x)).slice(0, 10) };
      }
    }
    if (typeof a.done === "boolean") return { done: a.done, unproven, why, leftover };
  } catch {}
  throw new ForgeError(`${host.name} answered something unreadable to pr-states`);
}

// T-239: whether the host takes what is read on each pull request (`hello` says so); a host that does not answer is one that does not.
async function hostReadsPrs(ctx: Context, host: LaptopHost): Promise<boolean> {
  try {
    return hostHas(await readCapabilities(ctx, host), PR_READ_CAPABILITY);
  } catch {
    return false;
  }
}
