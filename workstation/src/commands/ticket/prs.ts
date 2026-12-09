// `forge ticket <id> prs`, on the human's machine (#240, lot 5, spec
// 2026-12-05-pull-request-states-design.md): the state of each pull request of
// a ticket, read with gh at the moment it is asked, kept nowhere (decision 99).
//
// Decision 100: nothing read here goes to the host or into a ticket. The only
// call to the host is the reading of the ticket, before gh is asked anything.
// Of a check, the query asks for its name and its state, never its log, title,
// summary or description; the name is shown filtered and cut.
import { homedir } from "node:os";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable, printableText } from "../../../../shared/src/safe-text/printable.ts";
import { readTicketWhole, Unreachable, type TicketWhole } from "../../services/host/reading.ts";
import { selectHost } from "../../services/host/state.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { columnWidths, formatRow } from "../../../../shared/src/system/table.ts";
import { ghReady } from "../git/sync.ts";

export type TicketPrsOptions = { host?: string; json?: boolean };

const USAGE = "forge ticket <id> prs [--json] [--host <name>]";
const NAME_MAX = 100;

type CheckState = "passing" | "failing" | "pending" | "skipped";
type Check = { name: string; state: CheckState; required: boolean | null };
type Entry = {
  subtask: string; url: string;
  state: "open" | "merged" | "closed" | null; draft: boolean | null;
  ci: "passing" | "failing" | "pending" | "none" | null; checks: Check[] | null;
  review: "approved" | "changes-requested" | "required" | "none" | null;
  merge: "ready" | "blocked" | "conflicts" | "behind" | "unknown" | null;
  error: string | null;
};

// The query is fixed: gh receives the repository and the number as variables.
// Of a check: its name (a CheckRun's `name`, a commit status's `context`), its
// state, and whether the branch's rules require it. Nothing else.
const QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      state isDraft mergeable mergeStateStatus reviewDecision
      commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
        __typename
        ... on CheckRun { name status conclusion isRequired(pullRequestNumber: $number) }
        ... on StatusContext { context state isRequired(pullRequestNumber: $number) }
      } } } } } }
    }
  }
}`;

// GitHub's owner and repository names; the number of a pull request.
const OWNER_REPO = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/;
const PR_URL = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})\/pull\/([1-9][0-9]{0,9})$/;

// A pull request of the ticket's own repository, from a URL read on the host;
// null for any other text.
export function pullRequestOf(url: string, owner: string, name: string): { owner: string; name: string; number: number } | null {
  const m = PR_URL.exec(url);
  if (m === null || m[1]!.toLowerCase() !== owner.toLowerCase() || m[2]!.toLowerCase() !== name.toLowerCase()) return null;
  return { owner, name, number: Number(m[3]) };
}

// A check's name, as the human sees it: no control character, one line, 100 characters at most.
const checkName = (s: string): string => [...printableText(s).replace(/[\n\t]+/g, " ")].slice(0, NAME_MAX).join("");

// GitHub's states, each to the nearest word of the spec (docs/reading.md).
function checkRunState(status: unknown, conclusion: unknown): CheckState {
  if (status !== "COMPLETED") return "pending";
  if (conclusion === "SUCCESS" || conclusion === "NEUTRAL") return "passing";
  if (conclusion === "SKIPPED") return "skipped";
  if (conclusion === null || conclusion === undefined) return "pending";
  // FAILURE, TIMED_OUT, CANCELLED, ACTION_REQUIRED, STARTUP_FAILURE, STALE, or a newer one.
  return "failing";
}
function statusState(state: unknown): CheckState {
  if (state === "SUCCESS") return "passing";
  if (state === "PENDING" || state === "EXPECTED") return "pending";
  return "failing"; // FAILURE, ERROR
}
function ciOf(checks: Check[]): Entry["ci"] {
  if (checks.length === 0) return "none";
  if (checks.some((c) => c.state === "failing")) return "failing";
  if (checks.some((c) => c.state === "pending")) return "pending";
  return "passing";
}
function reviewOf(d: unknown): Entry["review"] {
  if (d === "APPROVED") return "approved";
  if (d === "CHANGES_REQUESTED") return "changes-requested";
  if (d === "REVIEW_REQUIRED") return "required";
  return "none";
}
function mergeOf(mergeable: unknown, status: unknown): Entry["merge"] {
  if (mergeable === "CONFLICTING" || status === "DIRTY") return "conflicts";
  switch (status) {
    case "CLEAN": case "HAS_HOOKS": case "UNSTABLE": return "ready";
    case "BLOCKED": case "DRAFT": return "blocked";
    case "BEHIND": return "behind";
    default: return "unknown";
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const unread = (subtask: string, url: string, error: string): Entry =>
  ({ subtask, url, state: null, draft: null, ci: null, checks: null, review: null, merge: null, error });

// gh's answer for one pull request, read into an entry; null when it is not one.
function entryOf(subtask: string, url: string, out: string): Entry | null {
  let v: unknown;
  try { v = JSON.parse(out); } catch { return null; }
  const pr = isObj(v) && isObj(v.data) && isObj(v.data.repository) ? v.data.repository.pullRequest : undefined;
  if (!isObj(pr) || !["OPEN", "MERGED", "CLOSED"].includes(pr.state as string) || typeof pr.isDraft !== "boolean") return null;
  const nodes = isObj(pr.commits) && Array.isArray(pr.commits.nodes) ? pr.commits.nodes : [];
  const last = nodes.at(-1) as unknown;
  const rollup = isObj(last) && isObj(last.commit) ? last.commit.statusCheckRollup : null;
  const contexts = isObj(rollup) && isObj(rollup.contexts) && Array.isArray(rollup.contexts.nodes) ? rollup.contexts.nodes : [];
  const checks: Check[] = [];
  for (const c of contexts as unknown[]) {
    if (!isObj(c)) return null;
    const required = typeof c.isRequired === "boolean" ? c.isRequired : null;
    if (c.__typename === "CheckRun" && typeof c.name === "string") checks.push({ name: checkName(c.name), state: checkRunState(c.status, c.conclusion), required });
    else if (c.__typename === "StatusContext" && typeof c.context === "string") checks.push({ name: checkName(c.context), state: statusState(c.state), required });
    else return null;
  }
  const state = (pr.state as string).toLowerCase() as "open" | "merged" | "closed";
  return {
    subtask, url, state, draft: pr.isDraft, ci: ciOf(checks), checks, review: reviewOf(pr.reviewDecision),
    merge: state === "open" ? mergeOf(pr.mergeable, pr.mergeStateStatus) : null, error: null,
  };
}

async function readPr(ctx: Context, subtask: string, url: string, owner: string, name: string): Promise<Entry> {
  const pr = pullRequestOf(url, owner, name);
  if (pr === null) return unread(subtask, url, `not a pull request of ${owner}/${name}`);
  const r = await ctx.exec([
    "gh", "api", "graphql", "-H", "Accept: application/vnd.github.merge-info-preview+json",
    "-f", `owner=${pr.owner}`, "-f", `name=${pr.name}`, "-F", `number=${pr.number}`, "-f", `query=${QUERY}`,
  ], { cwd: homedir() });
  if (r.code !== 0) return unread(subtask, url, printableText(r.stderr.trim().split("\n")[0] ?? "") || `gh exited with code ${r.code}`);
  return entryOf(subtask, url, r.stdout) ?? unread(subtask, url, "gh answered something that is not a pull request");
}

// The implementation sub-tasks with a pull request, not cancelled, in the order of the stack.
const withPr = (t: TicketWhole) => t.subtasks
  .filter((s) => s.kind === "implementation" && s.status !== "cancelled" && s.pr !== null)
  .sort((a, b) => a.position - b.position || a.rank - b.rank);

export async function cmdTicketPrs(ctx: Context, id: string | undefined, opts: TicketPrsOptions = {}): Promise<number> {
  if (id === undefined || !isTicketId(id)) throw new ForgeError(USAGE);
  // Before any call, to the host or to gh.
  const gh = await ghReady(ctx);
  if (gh !== null) throw new ForgeError(gh);
  const host = await selectHost(ctx, opts.host);
  let t: TicketWhole;
  try {
    t = (await readTicketWhole(ctx, host, id)).reply;
  } catch (e) {
    if (!(e instanceof Unreachable)) throw e;
    ctx.err(e.message);
    return 2;
  }
  const subs = withPr(t);
  const entries: Entry[] = [];
  if (subs.length > 0) {
    const m = typeof t.repository === "string" ? OWNER_REPO.exec(t.repository) : null;
    if (m === null) throw new ForgeError(`${host.name} does not say the repository of ${id}: update forge on ${host.name}`);
    for (const s of subs) entries.push(await readPr(ctx, s.id, printableText(s.pr!), m[1]!, m[2]!));
  }
  if (opts.json) {
    ctx.out(JSON.stringify({ version: 1, ticket: id, pullRequests: entries }));
    return 0;
  }
  print(ctx, id, entries);
  return 0;
}

// The table, then under a pull request whose checks do not all pass, one line
// per check that fails or has not ended.
function print(ctx: Context, id: string, entries: Entry[]): void {
  if (entries.length === 0) {
    ctx.out(`${id} has no pull request.`);
    return;
  }
  const rows = entries.map((e) => e.error !== null
    ? [e.subtask, "unread", "-", "-", "-", printable(e.url)]
    : [e.subtask, e.draft ? "draft" : e.state!, e.ci!, e.review!, e.merge ?? "-", printable(e.url)]);
  const head = ["SUB-TASK", "STATE", "CHECKS", "REVIEW", "MERGE", "URL"];
  const widths = columnWidths([head, ...rows]);
  ctx.out(formatRow(head, widths));
  entries.forEach((e, i) => {
    ctx.out(formatRow(rows[i]!, widths));
    if (e.error !== null) ctx.out(`    ${e.error}`);
    for (const c of e.checks ?? []) {
      if (c.state === "failing" || c.state === "pending") ctx.out(`    ${c.name}: ${c.state}${c.required === true ? " (required)" : ""}`);
    }
  });
}
