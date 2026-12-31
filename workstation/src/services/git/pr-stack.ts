// The head block of the pull requests of a ticket that has several (T-245), on this side: the data forge ship gathers for the block
// that shared/src/safe-text/pr-stack-head.ts composes, and the one gesture that writes it into pull requests already open.
// Fichier critique : it edits pull requests under the human's name (`gh pr edit`). It touches only the pull requests that forge opened for
// the ticket, checked the way pr-close.ts checks what it closes: the address recorded for the sub-task, a pull request of the ticket's
// repository, whose head branch is the sub-task's, in that repository. Only what is between the marks is replaced; a text without the
// marks (the human removed them) is not modified, and said. The list, the links and the states are written by the program: no string of
// an agent or of the host enters the block but the goal (checked again by the composer) and the titles (cut and made inert there).
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import {
  composeStackHead, headBlockRoom, recordedPrNumber, replaceHeadBlock, withoutHeadBlock, type StackEntry, type StackHeadInput, type StackState,
} from "../../../../shared/src/safe-text/pr-stack-head.ts";
import { prLength } from "../../../../shared/src/safe-text/pr-text.ts";
import type { TicketStack } from "../host/stack.ts";

type Sub = TicketStack["subtasks"][number];

// What `forge ship` shows before it opens anything, as data: the list as it is known at that moment. A pull request not opened yet is
// "to open" with no address; one that is open or merged has the address forge noted for it. `title` is the text's title for a new one.
export type PreviewState = { subtask: string; state: StackState; url: string | null; title: string };

export function previewInput(
  t: Pick<TicketStack, "id" | "title" | "subtasks">, ownerRepo: string, goal: string | undefined, states: PreviewState[], current: string,
): StackHeadInput | null {
  const entries: StackEntry[] = [];
  let at = -1;
  for (const [i, s] of t.subtasks.entries()) {
    const st = states.find((x) => x.subtask === s.id);
    if (st === undefined) return null;
    entries.push({ title: st.title, url: st.url, state: st.state });
    if (s.id === current) at = i;
  }
  if (at < 0) return null;
  return { ticket: t.id, ownerRepo, ticketTitle: t.title, ...(goal === undefined ? {} : { goal }), entries, current: at };
}

type Viewed = { title: string; body: string; state: StackState };

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

// What GitHub says of the pull request of a sub-task, after the checks: the right repository, the head branch of the sub-task in that
// repository. A string is the reason it is not trusted; a gh failure throws.
async function viewChecked(ctx: Context, root: string, ownerRepo: string, s: Sub, url: string): Promise<Viewed | string> {
  if (recordedPrNumber(ownerRepo, url) === null) return `${s.id}: ${printable(url)} is not a pull request of ${printable(ownerRepo)}`;
  const r = await ctx.exec(["gh", "pr", "view", url, "--repo", ownerRepo, "--json", "url,state,headRefName,isCrossRepository,mergedAt,title,body"], { cwd: root });
  if (r.code !== 0) throw new ForgeError(`gh pr view failed: ${printable(r.stderr.trim().split("\n").at(-1) ?? "") || `exit code ${r.code}`}`);
  let v: unknown;
  try { v = JSON.parse(r.stdout); } catch { throw new ForgeError("gh pr view printed something unreadable"); }
  if (!isObj(v) || typeof v.title !== "string") throw new ForgeError("gh pr view printed something unreadable");
  if (typeof v.url !== "string" || v.url.toLowerCase() !== url.toLowerCase()) return `${s.id}: GitHub answers with another address`;
  if (s.branch !== `agent/${s.id}` || v.headRefName !== s.branch || v.isCrossRepository !== false) return `${s.id}: its head branch is not ${s.branch} of ${printable(ownerRepo)}`;
  const state: StackState | null = v.state === "MERGED" || (v.mergedAt !== null && v.mergedAt !== undefined) ? "merged" : v.state === "OPEN" ? "open" : v.state === "CLOSED" ? "closed" : null;
  if (state === null) return `${s.id}: GitHub says a state this forge does not know`;
  return { title: v.title, body: typeof v.body === "string" ? v.body : "", state };
}

export type HeadWrite = { subtask: string; wrote: boolean; why?: "unchanged" | "no-marks" | "marks-misplaced" };

/**
 * Writes the head block into each pull request of the ticket, now that they are all open (and again when the stack changes).
 * `urls`: the address of each sub-task's pull request as known now (what this run opened or found, else what the host recorded).
 * Returns nothing the delivery depends on: a failure is one line by `say` and the block is tried again by the next ship or sync. A
 * ticket with fewer than two pull requests has no block. Nothing is written unless every sub-task has an address that held: a list
 * with a hole would give a wrong "n of N".
 */
export async function writeHeadBlocks(
  ctx: Context, root: string, ownerRepo: string, t: Pick<TicketStack, "id" | "title" | "subtasks">, urls: ReadonlyMap<string, string>,
  opts: { goal?: string; say: (line: string) => void },
): Promise<HeadWrite[]> {
  const { say } = opts;
  if (t.subtasks.length < 2) return [];
  const viewed = new Map<string, Viewed>();
  try {
    for (const s of t.subtasks) {
      const url = urls.get(s.id) ?? s.pr;
      if (url === null || url === undefined) { say(`${t.id}: the head block is not written: ${s.id} has no pull request yet`); return []; }
      const v = await viewChecked(ctx, root, ownerRepo, s, url);
      if (typeof v === "string") { say(`${t.id}: the head block is not written: ${v}`); return []; }
      viewed.set(s.id, v);
    }
    const done: HeadWrite[] = [];
    for (const [i, s] of t.subtasks.entries()) {
      const mine = viewed.get(s.id)!;
      const entries: StackEntry[] = t.subtasks.map((x) => ({ title: viewed.get(x.id)!.title, url: urls.get(x.id) ?? x.pr ?? null, state: viewed.get(x.id)!.state }));
      const input: StackHeadInput = { ticket: t.id, ownerRepo, ticketTitle: t.title, ...(opts.goal === undefined ? {} : { goal: opts.goal }), entries, current: i };
      const composed = composeStackHead(input, headBlockRoom(prLength(withoutHeadBlock(mine.body))));
      if (!composed.ok) { say(`${t.id}: ${s.id}: the head block is not written: ${composed.problems.map((p) => printable(p)).join("; ")}`); continue; }
      const next = replaceHeadBlock(mine.body, composed.block);
      if (!next.ok) {
        if (next.reason === "bad-block") throw new ForgeError("the head block is not a block of this program");
        say(`${t.id}: ${s.id}: the pull request has ${next.reason === "no-marks" ? "no marks of the head block (removed on GitHub)" : "marks of the head block out of place"}: its text is not modified`);
        done.push({ subtask: s.id, wrote: false, why: next.reason });
        continue;
      }
      if (!next.changed) { done.push({ subtask: s.id, wrote: false, why: "unchanged" }); continue; }
      const e = await ctx.exec(["gh", "pr", "edit", urls.get(s.id) ?? s.pr!, "--repo", ownerRepo, "--body", next.text], { cwd: root });
      if (e.code !== 0) throw new ForgeError(`gh pr edit failed: ${printable(e.stderr.trim().split("\n").at(-1) ?? "") || `exit code ${e.code}`}`);
      done.push({ subtask: s.id, wrote: true });
    }
    return done;
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    say(`${t.id}: the head block is not written: ${printable(e.message)}; forge ship or forge sync tries again`);
    return [];
  }
}
