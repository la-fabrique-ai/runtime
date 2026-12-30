// What GitHub says of the pull requests forge opened, read BY NUMBER (T-239), not by the name of the branch: the number is the one
// `forge ship` recorded in the sub-task's link, so a newer or older pull request of the same branch name is never taken for it.
// One call for a whole ticket: a GraphQL query with one aliased `pullRequest(number: N)` per pull request (one request, whatever
// the number of sub-tasks; GitHub counts a query of single nodes as one point of its hourly budget, not one per pull request).
// Nothing of GitHub reaches the host but numbers, branch names and commit ids checked here (`forge sync` sends them in `pr-states`);
// no credential, no title, no text. A pull request from a fork is read, said, and never sent: it does not count.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isGitRef } from "../../../../shared/src/ticket/model.ts";

/** The capability of the host (hello) that takes what is read here in `pr-states`; without it the old form is sent. */
export const PR_READ_CAPABILITY = "replace.pr-merged";

export type PrLink = { repository: string; number: number };
const LINK = /^https:\/\/github\.com\/([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})\/pull\/([1-9][0-9]{0,8})$/;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** The repository and the number of a pull request link forge recorded; null for anything else. */
export function parsePrLink(url: string | null): PrLink | null {
  const m = url === null ? null : LINK.exec(url);
  return m === null ? null : { repository: `${m[1]}/${m[2]}`, number: Number(m[3]) };
}

/** What GitHub says of one pull request. `merge` and `tip` are null when GitHub gives none (a pull request not merged). */
export type PrRead = { number: number; state: "OPEN" | "CLOSED" | "MERGED"; base: string; merge: string | null; tip: string | null; fork: boolean };

/** What is sent to the host for a merged pull request of the same repository: the shape `pr-states` takes under `prs`. */
export type PrSent = { number: number; repository: string; base: string; merge: string; tip: string; sameRepo: true };

/** The read as sent to the host, or null when it is not to be sent (not merged, from a fork, an unusable value). */
export function sentOf(repository: string, r: PrRead): PrSent | null {
  if (r.state !== "MERGED" || r.fork || r.merge === null || r.tip === null) return null;
  if (!isGitRef(r.base) || !COMMIT.test(r.merge) || !COMMIT.test(r.tip)) return null;
  return { number: r.number, repository, base: r.base, merge: r.merge, tip: r.tip, sameRepo: true };
}

const FIELDS = "number state baseRefName headRefOid isCrossRepository mergeCommit { oid }";

/** The pull requests of one repository by number, in one call. Throws a ForgeError when GitHub does not answer or lacks one. */
export async function readPrsByNumber(ctx: Context, root: string, repository: string, numbers: number[]): Promise<Map<number, PrRead>> {
  const out = new Map<number, PrRead>();
  const wanted = [...new Set(numbers)];
  const m = /^([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})$/.exec(repository);
  if (wanted.length === 0) return out;
  // Only a validated owner, name and integers enter the query text: nothing a ticket or GitHub wrote.
  if (m === null || !wanted.every((n) => Number.isInteger(n) && n > 0 && n < 1e9)) throw new ForgeError("the pull request links of the ticket are not the ones forge records");
  const query = `query { repository(owner: "${m[1]}", name: "${m[2]}") { ${wanted.map((n) => `p${n}: pullRequest(number: ${n}) { ${FIELDS} }`).join(" ")} } }`;
  const r = await ctx.exec(["gh", "api", "graphql", "-f", `query=${query}`], { cwd: root });
  if (r.code !== 0) throw new ForgeError(`gh api graphql failed: ${r.stderr.trim().split("\n")[0] || `exit code ${r.code}`}`);
  let repo: Record<string, unknown> | undefined;
  try {
    repo = (JSON.parse(r.stdout) as { data?: { repository?: Record<string, unknown> } }).data?.repository;
  } catch { /* said below */ }
  if (repo === undefined || repo === null) throw new ForgeError("gh api graphql printed something unreadable");
  for (const n of wanted) {
    const v = repo[`p${n}`] as { number?: unknown; state?: unknown; baseRefName?: unknown; headRefOid?: unknown; isCrossRepository?: unknown; mergeCommit?: { oid?: unknown } | null } | null | undefined;
    if (v === null || v === undefined || typeof v !== "object") throw new ForgeError(`GitHub has no pull request ${n} in ${repository}`);
    if (v.number !== n || (v.state !== "OPEN" && v.state !== "CLOSED" && v.state !== "MERGED") || typeof v.baseRefName !== "string") {
      throw new ForgeError(`GitHub answered something unreadable for pull request ${n}`);
    }
    out.set(n, {
      number: n, state: v.state, base: v.baseRefName, fork: v.isCrossRepository !== false,
      merge: typeof v.mergeCommit?.oid === "string" ? v.mergeCommit.oid : null, tip: typeof v.headRefOid === "string" ? v.headRefOid : null,
    });
  }
  return out;
}
