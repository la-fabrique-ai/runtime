// Closes the pull requests that have no object left (T-221): the open one of a cancelled sub-task, and all those of a cancelled ticket.
// Fichier critique : un geste irréversible neuf (gh pr close). The one function of this machine that closes a pull request, called by
// forge sync, forge ship and the cancellation gesture (the command and the console).
//
// The host only SAYS which ones (`prsToClose` of ticket.read, never a command to run). Nothing the host says reaches gh before it
// is checked here, twice:
//   1. against the ticket the host just read: the address is the one noted on that implementation sub-task, on the ticket's
//      repository, the branch is `agent/<sub-task>`, the reason matches what is cancelled, no live sub-task shares the branch or the address;
//   2. against GitHub (`gh pr view`): the same address, the same repository, the head branch `agent/<sub-task>` in that repository,
//      open, not merged.
// What does not hold is not closed, said in one line, and nothing is noted. The comment is a fixed sentence written here: only ids of
// a checked form enter it. Never a branch deleted, never a pull request reopened. A failure blocks nothing and is tried again at the
// next pass (the host asks again as long as nothing is noted).
import { isSubtaskId, isTicketId } from "../../../../shared/src/ticket/model.ts";
import { CLOSE_REASONS, type CloseReason, type CloseState } from "../../../../shared/src/ticket/pr-closing.ts";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { hostHas, readCapabilities } from "../host/capability.ts";
import { readTicketWhole, type TicketWhole } from "../host/reading.ts";
import { remoteExec } from "../host/remote.ts";
import type { LaptopHost } from "../host/state.ts";
import { ghReady } from "./mirror-levels.ts";

export const PR_CLOSING_CAPABILITY = "tickets.pr-closing";

export type ClosedResult = { subtask: string; state: CloseState; reason: CloseReason };
type Asked = { subtask: string; url: string; branch: string; reason: CloseReason; carriedBy?: string };

const GH_PR = /^https:\/\/github\.com\/([A-Za-z0-9._-]{1,100})\/([A-Za-z0-9._-]{1,100})\/pull\/([0-9]{1,9})$/;
const p = (s: string) => printableText(s);
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** Whether the host can say which pull requests to close; an old host, or one that does not answer, cannot (and nothing breaks). */
export async function hostClosesPrs(ctx: Context, host: LaptopHost): Promise<boolean> {
  try {
    return hostHas(await readCapabilities(ctx, host), PR_CLOSING_CAPABILITY);
  } catch {
    return false;
  }
}

// What the host said, checked against the ticket it read: the item, or why it is not trusted.
function checked(raw: unknown, whole: TicketWhole, ownerRepo: string): Asked | string {
  if (!isObj(raw)) return "an entry that is not an object";
  const { subtask, url, branch, reason, carriedBy } = raw;
  if (!isSubtaskId(subtask)) return "an entry without a sub-task";
  if (typeof url !== "string" || typeof branch !== "string" || !(CLOSE_REASONS as readonly unknown[]).includes(reason)) return `${subtask}: unreadable`;
  const why = reason as CloseReason;
  const s = whole.subtasks.find((x) => x.id === subtask);
  if (s === undefined || s.kind !== "implementation") return `${subtask}: not an implementation sub-task of ${whole.ticket.id}`;
  // The address is the one noted on the sub-task, and it is a pull request of the ticket's repository (the one forge opened there).
  if (s.pr !== url) return `${subtask}: ${p(url)} is not the address noted on the sub-task`;
  const m = GH_PR.exec(url);
  if (m === null || `${m[1]}/${m[2]}`.toLowerCase() !== ownerRepo.toLowerCase()) return `${subtask}: ${p(url)} is not a pull request of ${p(ownerRepo)}`;
  if (branch !== `agent/${subtask}` || (s.branch ?? branch) !== branch) return `${subtask}: its branch is not agent/${subtask}`;
  if (why === "subtask-cancelled" ? s.status !== "cancelled" : whole.ticket.status !== "cancelled") return `${subtask}: it is not cancelled (${why})`;
  // A live sub-task of a living ticket that has the same branch or address keeps the pull request.
  if (whole.ticket.status !== "cancelled") {
    const gone = new Set(whole.subtasks.filter((x) => x.status === "cancelled").map((x) => x.id));
    const live = whole.subtasks.filter((x) => x.id !== subtask && x.status !== "cancelled" && !(x.kind === "fix" && x.fixes !== null && gone.has(x.fixes)));
    if (live.some((x) => x.branch === branch || x.pr === url)) return `${subtask}: a live sub-task has the same branch or address`;
  }
  const carried = isSubtaskId(carriedBy) && carriedBy !== subtask && whole.subtasks.some((x) => x.id === carriedBy && x.kind === "implementation" && x.status !== "cancelled") ? carriedBy : undefined;
  return { subtask, url, branch, reason: why, ...(carried === undefined ? {} : { carriedBy: carried }) };
}

// The fixed sentence, in English, written by forge. Only checked ids enter it (never a text of an agent, a ticket or a brief).
export function closeComment(a: Pick<Asked, "subtask" | "reason" | "carriedBy">, ticket: string): string {
  const why = a.reason === "ticket-cancelled" && isTicketId(ticket)
    ? `ticket ${ticket} was cancelled`
    : `sub-task ${a.subtask} was cancelled`;
  const carried = a.carriedBy !== undefined && isSubtaskId(a.carriedBy) ? ` Its content is carried by sub-task ${a.carriedBy}.` : "";
  return `Closed by forge: ${why}, so nothing is left to deliver in this pull request.${carried}`;
}

type Seen = { state: "OPEN" | "CLOSED" | "MERGED" };
// What GitHub says of the address, checked again: the same pull request, on the ticket's repository, whose head branch is the one of the
// sub-task, in that repository. Null when it holds; the reason when it does not. A failure of gh throws.
async function view(ctx: Context, root: string, ownerRepo: string, a: Asked): Promise<Seen | string> {
  const r = await ctx.exec(["gh", "pr", "view", a.url, "--repo", ownerRepo, "--json", "url,state,headRefName,isCrossRepository,mergedAt"], { cwd: root });
  if (r.code !== 0) throw new ForgeError(`gh pr view failed: ${p(r.stderr.trim().split("\n").at(-1) ?? "") || `exit code ${r.code}`}`);
  let v: unknown;
  try { v = JSON.parse(r.stdout); } catch { throw new ForgeError("gh pr view printed something unreadable"); }
  if (!isObj(v)) throw new ForgeError("gh pr view printed something unreadable");
  if (typeof v.url !== "string" || v.url.toLowerCase() !== a.url.toLowerCase()) return "GitHub answers with another address";
  if (v.headRefName !== a.branch || v.isCrossRepository !== false) return `its head branch is not ${a.branch} of ${p(ownerRepo)}`;
  if (v.state === "MERGED" || (v.mergedAt !== null && v.mergedAt !== undefined)) return { state: "MERGED" };
  if (v.state === "OPEN" || v.state === "CLOSED") return { state: v.state };
  return "GitHub says a state this forge does not know";
}

/**
 * Closes the pull requests the host asks to close for `ticket`, then tells the host what was done (`forge-host team pr-closed`).
 * `ownerRepo` is the ticket's repository on GitHub; `whole` the ticket as the host just said it (read here when absent); `capable`
 * what hostClosesPrs said (asked here when absent). Never throws for a pull request: each failure is one line by `say`, nothing is
 * noted for it, and the host asks again at the next pass. Returns what was sent to the host.
 */
export async function closePrsOfTicket(
  ctx: Context, host: LaptopHost, ticket: string, opts: { root: string; ownerRepo?: string; whole?: TicketWhole; capable?: boolean; say: (line: string) => void },
): Promise<ClosedResult[]> {
  const { root, say } = opts;
  if (!isTicketId(ticket)) return [];
  if (!(opts.capable ?? await hostClosesPrs(ctx, host))) return [];
  let whole: TicketWhole;
  try {
    whole = opts.whole ?? (await readTicketWhole(ctx, host, ticket)).reply;
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    say(`${ticket}: the pull requests to close are not read: ${p(e.message)}`);
    return [];
  }
  const asked = whole.prsToClose ?? [];
  if (asked.length === 0) return [];
  const ownerRepo = opts.ownerRepo ?? whole.repository ?? undefined;
  if (typeof ownerRepo !== "string" || !/^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/.test(ownerRepo)) {
    say(`${ticket}: the host does not say its repository: no pull request is closed`);
    return [];
  }
  const results: ClosedResult[] = [];
  for (const raw of asked.slice(0, 50)) {
    const a = checked(raw, whole, ownerRepo);
    if (typeof a === "string") { say(`${ticket}: not closed, ${p(a)}`); continue; }
    try {
      const seen = await view(ctx, root, ownerRepo, a);
      if (typeof seen === "string") { say(`${ticket}: ${a.subtask}: not closed, ${seen}`); continue; }
      if (seen.state === "OPEN") {
        const c = await ctx.exec(["gh", "pr", "close", a.url, "--repo", ownerRepo, "--comment", closeComment(a, ticket)], { cwd: root });
        if (c.code !== 0) throw new ForgeError(`gh pr close failed: ${p(c.stderr.trim().split("\n").at(-1) ?? "") || `exit code ${c.code}`}`);
        say(`${ticket}: ${a.subtask}: pull request closed (${a.reason === "ticket-cancelled" ? "the ticket is cancelled" : "the sub-task is cancelled"}).`);
      }
      results.push({ subtask: a.subtask, state: seen.state === "OPEN" ? "closed" : seen.state === "MERGED" ? "merged" : "already-closed", reason: a.reason });
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      say(`${ticket}: ${a.subtask}: not closed, ${p(e.message)}; tried again at the next pass`);
    }
  }
  if (results.length === 0) return [];
  const sent = await remoteExec(ctx, host, ["forge-host", "team", "pr-closed", ticket], JSON.stringify(results));
  if (sent.code !== 0) {
    say(`${ticket}: the closure was not noted by the host (${p(sent.stderr.trim().split("\n").at(-1) ?? "") || `exit code ${sent.code}`}); noted at the next pass`);
  }
  return results;
}

/** After a cancellation that went through (the human's gesture, from the command or the console): gh must be ready, else it waits for `forge sync`. */
export async function closeAfterCancel(ctx: Context, host: LaptopHost, ticket: string, root: string, say: (line: string) => void): Promise<void> {
  try {
    const why = await ghReady(ctx);
    if (why !== null) { say(`${ticket}: pull requests not closed now (${p(why)}): forge sync closes them`); return; }
    await closePrsOfTicket(ctx, host, ticket, { root, say });
  } catch (e) {
    // A cancellation that went through is never undone by this: one line, and forge sync tries again.
    say(`${ticket}: pull requests not closed now (${p(e instanceof Error ? e.message : String(e))}): forge sync closes them`);
  }
}
