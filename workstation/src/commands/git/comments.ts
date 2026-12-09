// forge comments <ticket>: in the clone of the ticket's repository, read the
// ticket's pull requests with the human's GitHub access. The peers' new
// comments go into the ticket (through the host's reserved channel) and the
// Pilot is told with one line; when every pull request of the stack is merged,
// the ticket is done. It never merges, never comments on GitHub and never
// changes a pull request.
import { selectHost } from "../../services/host/state.ts";
import { pickTicketOr2 } from "../../ui/pick-ticket.ts";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { fetchAgents, ticketClone } from "./fetch.ts";
import { noticeProblem, PEER_COMMENT_BATCH } from "../../../../shared/src/workstation-api/pilot-diagnostics.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { humanLogin, readPeerComments, repoRoles, type LeftOut, type PeerComment } from "../../services/git/github-comments.ts";
import { mergedElsewhere, prState, reachedBase, requireGh } from "../../services/git/pr.ts";
import { remoteExec } from "../../services/host/remote.ts";
import { readTicket } from "../../services/host/stack.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";

const USAGE = "Usage: forge comments <ticket> [--host <name>]";

type State = "open" | "merged" | "closed";
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export async function cmdComments(ctx: Context, ticket: string | undefined, opts: { host?: string; cwd?: string } = {}): Promise<number> {
  if (ticket === undefined) {
    const h = await selectHost(ctx, opts.host);
    const picked = await pickTicketOr2(ctx, h, { statuses: ["pr-review"], verb: "read the comments of", usage: USAGE });
    if (picked === null) return 2;
    ticket = picked;
    opts = { ...opts, host: h.name };
  }
  if (!isTicketId(ticket)) throw new ForgeError(USAGE);
  await requireGh(ctx, opts.cwd ?? process.cwd());
  const { root, ownerRepo, team, host } = await fetchAgents(ctx, await (async () => {
    // In the ticket's working clone, whatever the current directory (decision 62).
    const at = await ticketClone(ctx, ticket, opts);
    return { host: at.host.name, cwd: at.root };
  })());
  const t = await readTicket(ctx, host, ticket, team);
  if (t.subtasks.every((s) => s.pr === null)) throw new ForgeError(`${t.id} has no pull request yet: forge ship ${t.id}`);

  // Bottom first: each pull request's state and the comments to import. The
  // sorting is done here: what is left out never leaves this machine.
  const who = { human: await humanLogin(ctx, root), role: repoRoles(ctx, root, ownerRepo) };
  const rows: { branch: string; state: State | null; url: string | null; count: number }[] = [];
  const found: PeerComment[] = [];
  const left = new Map<string, LeftOut>();
  for (const s of t.subtasks) {
    if (s.pr === null) { rows.push({ branch: s.branch, state: null, url: null, count: 0 }); continue; }
    const pr = await prState(ctx, root, ownerRepo, s.branch);
    // Merged into the branch below (a stack merged before GitHub retargeted it)
    // is not merged: its work is not in the base.
    const base = t.base.replace(/^origin\//, "");
    const reached = pr.open === undefined && await reachedBase(ctx, root, ownerRepo, pr, base);
    const state: State = pr.open !== undefined ? "open" : reached ? "merged" : "closed";
    if (pr.open === undefined && pr.merged && !reached) ctx.err(`${s.id}: ${mergedElsewhere(pr, base)}`);
    const read = await readPeerComments(ctx, root, ownerRepo, { url: s.pr, subtask: s.id }, who);
    found.push(...read.comments);
    for (const l of read.left) {
      const all = left.get(l.login);
      if (all) all.count += l.count;
      else left.set(l.login, { ...l });
    }
    rows.push({ branch: s.branch, state, url: s.pr, count: read.comments.length });
  }

  // The comments to the host, oldest first, a batch at a time, on stdin.
  found.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  let added = 0;
  const noticeProblems: string[] = [];
  let lastNoticeCoveredTicket = false;
  for (let i = 0; i < found.length; i += PEER_COMMENT_BATCH) {
    const batch = found.slice(i, i + PEER_COMMENT_BATCH).map(({ key, author, subtask, where, text }) => ({ key, author, subtask, where, text }));
    const r = await remoteExec(ctx, host, ["forge-host", "team", "peer-comments", t.id], JSON.stringify(batch));
    if (r.code !== 0) throw new ForgeError(`forge team peer-comments ${t.id} failed on ${host.name}: ${printable(r.stderr.trim()) || `exit code ${r.code}`}`);
    let v: { added?: unknown; pilot?: unknown; pilotDelivery?: unknown };
    try { v = JSON.parse(r.stdout) as typeof v; } catch { throw new ForgeError(`${host.name} answered something unreadable to forge team peer-comments`); }
    if (Number.isSafeInteger(v.added)) added += v.added as number;
    if (typeof v.added === "number" && v.added > 0) {
      const problem = noticeProblem(v);
      lastNoticeCoveredTicket = v.pilotDelivery === "told";
      if (problem) {
        const batchNumber = i / PEER_COMMENT_BATCH + 1;
        noticeProblems.push(found.length > PEER_COMMENT_BATCH ? `Batch ${batchNumber} — ${problem}` : problem);
      }
    }
  }

  // Every pull request merged: the ticket is done.
  const all = rows.filter((r) => r.state !== null);
  let done = false;
  if (all.length === t.subtasks.length && all.every((r) => r.state === "merged")) {
    const r = await remoteExec(ctx, host, ["forge-host", "team", "merged", t.id]);
    if (r.code !== 0) {
      report(ctx, t.id, t.status, t.title, rows);
      ctx.err(printable(r.stderr.trim()) || `forge team merged ${t.id} failed: exit code ${r.code}`);
      return 1;
    }
    done = true;
  }

  report(ctx, t.id, done ? "done" : t.status, t.title, rows);
  if (added > 0) {
    if (noticeProblems.length) {
      ctx.out(`${plural(added, "new comment")} stored in the ticket.`);
      if (lastNoticeCoveredTicket) {
        ctx.out(`An earlier batch lacked a confirmed notice. The last notice asked the Pilot to read all comments on ${t.id}.`);
      } else {
        for (const problem of noticeProblems) ctx.out(problem);
        ctx.out(`If needed, open ${t.id} with the Pilot and ask it to read the ticket's comments.`);
      }
    } else {
      ctx.out(`${plural(added, "new comment")} handed to the Pilot: tell it what to do with them in its terminal.`);
    }
  } else {
    ctx.out("No new comment.");
  }
  // Who was left out, login by login: neither the human nor an account with write access.
  const out = [...left.values()];
  const total = out.reduce((n, l) => n + l.count, 0);
  if (total > 0) {
    ctx.out(`${plural(total, "comment")} left out, neither yours nor from an account with write access: ` +
      `${out.map((l) => `${printable(l.login)} (${l.count}, ${l.why})`).join(", ")}.`);
  }
  for (const r of rows.filter((x) => x.state === "closed")) {
    ctx.out(`${r.branch}'s pull request was closed without a merge: reopen it, or ship again.`);
  }
  if (done) ctx.out(`${t.id}: every pull request is merged, the ticket is done.`);
  return 0;
}

function report(ctx: Context, id: string, status: string, title: string, rows: { branch: string; state: State | null; url: string | null; count: number }[]): void {
  ctx.out(`${id}  ${printable(status)}  ${printable(title)}`);
  const states = rows.map((r) => r.state === null ? "no pull request" : r.count > 0 ? `${r.state}, ${plural(r.count, "comment")}` : r.state);
  const branchWidth = Math.max(...rows.map((r) => r.branch.length));
  const stateWidth = Math.max(...states.map((s) => s.length));
  for (const [i, r] of rows.entries()) {
    ctx.out(`  ${r.branch.padEnd(branchWidth)}  ${states[i]!.padEnd(stateWidth)}  ${r.url ?? ""}`.trimEnd());
  }
}
