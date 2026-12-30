// A ticket's stack, as the host answers it (`forge team ticket <ticket>`): the
// laptop never reads the ticket base. The reply is checked by hand, field by
// field: its branch names and its base become git arguments.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { isTaskName } from "../../../../shared/src/safe-text/validate.ts";
import { isNotVerifiedReason, type BranchCi } from "../../../../shared/src/ticket/ci-unverified.ts";
import { readTour } from "../../../../shared/src/ticket/tour.ts";
import type { QaTour } from "../../../../shared/src/container-api/qa-tour.ts";
import { remoteExec } from "./remote.ts";
import type { LaptopHost } from "./state.ts";

export type TicketStack = {
  id: string; title: string; status: string; repository: string; base: string;
  // `carries`: the sub-tasks its pull request carries (itself and its fixes); 1 from a host that does not say.
  subtasks: { id: string; branch: string; text: string; title: string; pr: string | null; carries: number }[];
  // The title and body the team proposed for each sub-task's pull request (spec T-24); [] from a host or a
  // ticket without any: the mechanical text.
  proposals: { subtask: string; title: string; body: string }[];
  // T-23: the ticket this one starts from, and the branch of its stack's top; null: from `base`.
  startsFrom: { ticket: string; branch: string } | null;
  // The folder of the repository the ship writes the spec to, null: no copy.
  specDir: string | null;
  // T-146: the change open on the ticket (a spec or plan version to decide); null without one, and from an older host.
  changing: { file: string; revision: number } | null;
  fixes: number; unfinished: string[]; spec: string | null; answers: string | null;
  // The last QA verdict of the ticket, null without one.
  lastQa: "ok" | "ko" | null;
  // T-155: the human accepted that last refusal (who, when, which verdict); null: nobody did, or a host from before.
  accepted: { event: number; by: string; at: string } | null;
  // T-72: what the review saw, as the host reads it in the ticket. `unchanged`: a ticket the replacement sent back to dev or
  // qa still holds what the last ok verdict decided, so forge ship delivers what is left; `changed` says what moved.
  // A host from before says neither: nothing is held as seen.
  review: { unchanged: boolean; changed: string[] };
  // The last commit the human previewed in this repository (null: none), and whether this repository has a launch
  // list (an older host answers one for the project). A host older than the preview answers neither: none, and no list.
  previewed: string | null; launch: boolean;
  // T-56: how many commits the base of the first branch has gained since the QA tested it (null: the host does not say), and
  // the "nothing to do" reasons noted since that QA (a commit and the agent's words, as data). [] from a host that does not say.
  behind: number | null; nothingToDo: { tip: string; reason: string }[];
  // T-156: the walkthrough the host keeps (steps, sensitivity, the mark "not complete"), null from a host that does not say or a
  // ticket without one. Only read: a walkthrough that cannot be read is none, never a reason to refuse the ticket.
  tour: QaTour | null;
  // T-174: the CI state the host established for each branch of the stack, on a commit; null from a host that does not say.
  // Only shown (forge ship names what was not checked alone), never a reason to refuse the ticket.
  ci: BranchCi[] | null;
  // T-244: the goal and the short topic the last QA handed in (host capability `tickets.pr-head`); absent from a host that does not say.
  // Agent texts: forge ship reads them only when the host announces the capability, and replays the checks before using them.
  prGoal?: string; prTopic?: string;
};

const TICKET_ID = /^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}$/;
const SUBTASK_ID = /^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}\.[1-9][0-9]{0,8}$/;
// `origin/<branch>`: a branch name git takes as is, never an option or a range.
const SAFE_BASE = /^origin\/[A-Za-z0-9._/-]+$/;
const SPEC_DIR = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const nullableStr = (v: unknown): v is string | null => v === null || typeof v === "string";

// The walkthrough in the host's reading (`tour`: commit, complete, steps), as the data the host kept; null when absent or unreadable.
function tourOfReading(v: unknown): QaTour | null {
  if (!isObj(v)) return null;
  return readTour({ commit: v.commit, steps: v.steps, ...(v.complete === false ? { complete: false } : {}) });
}

// The CI state of each branch in the host's reading; null when absent or of a form this side does not know.
function ciOfReading(v: unknown, branches: Set<string>): BranchCi[] | null {
  if (!Array.isArray(v)) return null;
  const out: BranchCi[] = [];
  for (const x of v) {
    if (!isObj(x) || !isStr(x.branch) || (x.state !== "green" && x.state !== "red" && x.state !== "unverified")) return null;
    if (!(x.tip === null || (isStr(x.tip) && /^[0-9a-f]{40,64}$/.test(x.tip))) || !(x.reason === null || isNotVerifiedReason(x.reason))) return null;
    if (branches.has(x.branch)) out.push({ branch: x.branch, state: x.state, tip: x.tip, reason: x.reason });
  }
  return out;
}

// The stack of `repository` in the host's reply, or why not.
export function parseTicket(raw: unknown, repository: string, hostName: string): TicketStack {
  const bad = (): never => {
    throw new ForgeError(`${hostName} answered something that is not a ticket`);
  };
  if (!isObj(raw) || !isStr(raw.id) || !TICKET_ID.test(raw.id) || !isStr(raw.title) || !isStr(raw.status)) return bad();
  if (!Array.isArray(raw.stacks) || !Number.isSafeInteger(raw.fixes) || !Array.isArray(raw.unfinished)) return bad();
  if (!raw.unfinished.every((u) => isStr(u) && SUBTASK_ID.test(u)) || !nullableStr(raw.spec) || !nullableStr(raw.answers)) return bad();
  // Absent ou inconnu, le dernier verdict est illisible : jamais « aucune QA ».
  if (raw.lastQa !== "ok" && raw.lastQa !== "ko" && raw.lastQa !== null) return bad();
  const acc = raw.accepted;
  const accepted = isObj(acc) && Number.isSafeInteger(acc.event) && isStr(acc.by) && isStr(acc.at) ? { event: acc.event as number, by: acc.by, at: acc.at } : null;
  const review = raw.review ?? { unchanged: false, changed: [] };
  if (!isObj(review) || typeof review.unchanged !== "boolean" || !Array.isArray(review.changed) || !review.changed.every(isStr)) return bad();
  const c = raw.changing ?? null;
  if (c !== null && (!isObj(c) || !isStr(c.file) || !Number.isSafeInteger(c.revision))) return bad();
  const launch = raw.launch ?? false;
  if (typeof launch !== "boolean") return bad();
  const id = raw.id;
  // Absent from an older host: none. Only shown, never a reason to refuse the ticket.
  // Absent from an older host: no proposal. Never a reason to refuse the ticket: the pull requests get the mechanical text.
  const proposals = !Array.isArray(raw.prProposals) ? [] : raw.prProposals.flatMap((p: unknown) =>
    isObj(p) && isStr(p.subtask) && SUBTASK_ID.test(p.subtask) && p.subtask.startsWith(`${id}.`) && isStr(p.title) && isStr(p.body)
      ? [{ subtask: p.subtask, title: p.title, body: p.body }] : []);
  const stacks = raw.stacks.map((s): { repository: string; base: string; specDir: string | null; startsFrom: TicketStack["startsFrom"]; subtasks: TicketStack["subtasks"]; previewed: string | null; launch: boolean; behind: number | null } => {
    if (!isObj(s) || !isStr(s.repository) || !isStr(s.base) || !SAFE_BASE.test(s.base) || s.base.includes("..")) return bad();
    const previewed = s.previewed ?? null;
    const own = s.launch ?? launch;
    if (typeof own !== "boolean") return bad();
    if (!(previewed === null || (isStr(previewed) && /^[0-9a-f]{40}$/.test(previewed)))) return bad();
    if (!(s.specDir === null || (isStr(s.specDir) && SPEC_DIR.test(s.specDir) && !s.specDir.split("/").some((x) => x === "." || x === "..")))) {
      return bad();
    }
    // Optional (a host from before T-23 does not say): absent is null. The branch becomes a git argument too.
    let startsFrom: TicketStack["startsFrom"] = null;
    if (s.startsFrom !== undefined && s.startsFrom !== null) {
      const f = s.startsFrom;
      if (!isObj(f) || !isStr(f.ticket) || !TICKET_ID.test(f.ticket) || f.ticket === id) return bad();
      if (!isStr(f.branch) || !f.branch.startsWith("agent/") || !isTaskName(f.branch.slice("agent/".length))) return bad();
      startsFrom = { ticket: f.ticket, branch: f.branch };
    }
    if (!Array.isArray(s.subtasks)) return bad();
    const subtasks = s.subtasks.map((t) => {
      if (!isObj(t) || !isStr(t.id) || !SUBTASK_ID.test(t.id) || !t.id.startsWith(`${id}.`) || !isStr(t.text) || !nullableStr(t.pr)) {
        return bad();
      }
      // The branch becomes a git argument: agent/ and a task name, nothing else.
      if (!isStr(t.branch) || !t.branch.startsWith("agent/") || !isTaskName(t.branch.slice("agent/".length))) return bad();
      const carries = t.carries === undefined ? 1 : Number.isSafeInteger(t.carries) && (t.carries as number) >= 1 ? (t.carries as number) : bad();
      // `title` is optional (a host without it): the first line of the text then.
      const title = isStr(t.title) && t.title.trim() !== "" ? t.title : t.text.split("\n", 1)[0] ?? "";
      return { id: t.id, branch: t.branch, text: t.text, title, pr: t.pr, carries };
    });
    // Absent from an older host, or not a count: not said. Only shown, never a reason to refuse the ticket.
    const behind = Number.isSafeInteger(s.behind) && (s.behind as number) >= 0 ? (s.behind as number) : null;
    return { repository: s.repository, base: s.base, startsFrom, specDir: s.specDir as string | null, subtasks, previewed, launch: own, behind };
  });
  const mine = stacks.find((s) => s.repository === repository);
  if (!mine) {
    const others = stacks.map((s) => printable(s.repository)).join(", ");
    throw new ForgeError(others === ""
      ? `${id} has no sub-task yet`
      : `${id} has no sub-task in ${repository}: its stack is in ${others}`);
  }
  return {
    id, title: raw.title, status: raw.status, repository, base: mine.base, startsFrom: mine.startsFrom, subtasks: mine.subtasks, specDir: mine.specDir, proposals,
    changing: c === null ? null : { file: (c as Obj).file as string, revision: (c as Obj).revision as number },
    fixes: raw.fixes as number, unfinished: raw.unfinished as string[], spec: raw.spec, answers: raw.answers,
    lastQa: raw.lastQa as "ok" | "ko" | null, accepted, review: { unchanged: review.unchanged, changed: review.changed as string[] }, previewed: mine.previewed, launch: mine.launch,
    behind: mine.behind,
    ...(isStr(raw.prGoal) ? { prGoal: raw.prGoal } : {}), ...(isStr(raw.prTopic) ? { prTopic: raw.prTopic } : {}),
    tour: tourOfReading(raw.tour),
    ci: ciOfReading(raw.ci, new Set(mine.subtasks.map((t) => t.branch))),
    nothingToDo: !Array.isArray(raw.nothingToDo) ? [] : raw.nothingToDo.flatMap((n: unknown) => (isObj(n) && isStr(n.tip) && isStr(n.reason) ? [{ tip: n.tip, reason: n.reason }] : [])),
  };
}

// Asks the host, then picks the stack of `repository` (this clone's).
export async function readTicket(ctx: Context, host: LaptopHost, id: string, repository: string): Promise<TicketStack> {
  const r = await remoteExec(ctx, host, ["forge-host", "team", "ticket", id]);
  if (r.code !== 0) {
    throw new ForgeError(`forge team ticket ${id} failed on ${host.name}: ${printable(r.stderr.trim()) || `exit code ${r.code}`}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(r.stdout);
  } catch {
    throw new ForgeError(`${host.name} answered something that is not a ticket`);
  }
  return parseTicket(raw, repository, host.name);
}
