// The ship plan: from the recorded bases and the fetched refs of the
// developer's clone, which commits of a task to replay, onto what, and the base
// of its PR. Pure planning: nothing is signed or pushed here.
//
// Every ref handed to git is a full refs/remotes/… name: git looks a short
// name up in refs/tags/ first, so a tag named origin/main would otherwise
// decide what is replayed, and onto what. And a full name only reaches git
// once refExists has seen that very ref: missing, git would fall back to
// refs/tags/<the full name>.
import { ForgeError, mustSucceed, type Context } from "../../../../shared/src/system/context.ts";

export type Base =
  | { kind: "task"; task: string }
  | { kind: "branch"; branch: string; assumed: boolean };

const MAIN: Base = { kind: "branch", branch: "main", assumed: true };

// Turns the base `forge task-base` recorded into what it designates. A tag, a
// SHA or a branch that is gone cannot be a PR base: assume main.
export function resolveBase(recorded: string | undefined, tasks: Set<string>, onGithub: (branch: string) => boolean): Base {
  if (!recorded) return MAIN;
  if (recorded.startsWith("origin/")) return { kind: "branch", branch: recorded.slice("origin/".length), assumed: false };
  const task = recorded.startsWith("agent/") ? recorded.slice("agent/".length) : undefined;
  if (task !== undefined && tasks.has(task)) return { kind: "task", task };
  return onGithub(recorded) ? { kind: "branch", branch: recorded, assumed: false } : MAIN;
}

// The tasks from the lowest of the stack up to `task`, bottom first.
export function chainFor(task: string, bases: Map<string, Base>): string[] {
  const chain = [task];
  for (let base = bases.get(task); base?.kind === "task"; base = bases.get(base.task)) {
    if (chain.includes(base.task)) {
      // chain is top first: the cycle runs from base.task down to the last entry.
      const cycle = [...chain.slice(chain.indexOf(base.task)), base.task];
      throw new ForgeError(`tasks base on each other in a cycle: ${cycle.join(" -> ")}`);
    }
    chain.push(base.task);
  }
  return chain.reverse();
}

// A task's PR base: its base branch, or the branch of the task below, unless
// that task's PR is merged: then the base that PR had.
export function prBaseFor(base: Base, below?: { prBase: string; merged: boolean }): string {
  if (base.kind === "branch") return base.branch;
  return below?.merged ? below.prBase : `agent/${base.task}`;
}

// The refs of the developer's clone: a task's branch as fetched from the
// remote, a branch as fetched from GitHub.
export const agentRef = (remote: string, task: string): string => `refs/remotes/${remote}/agent/${task}`;
export const githubRef = (branch: string): string => `refs/remotes/origin/${branch}`;

// What a task started from, in the clone.
export function limitRef(remote: string, base: Base): string {
  return base.kind === "task" ? agentRef(remote, base.task) : githubRef(base.branch);
}

export type TaskPlan = {
  task: string;
  tip: string;            // refs/remotes/<remote>/agent/<task>
  limit: string;          // what the task started from, as a full ref name
  commits: string[];      // to replay, oldest first
  onto: string;           // a full ref name; the merge-base SHA on the first ship of a branch-based task
  prBase: string;
  shipped: boolean;       // refs/remotes/origin/agent/<task> exists
  // A rewrite replaces GitHub's branch (a cascade rebased it): every own
  // commit of the task, onto the branch below, pushed under a lease.
  rewrite: boolean;
  // The commit GitHub's branch must still be at: the last ship's, recorded in
  // the clone, when it is what GitHub has. null: not a rewrite, or no lease.
  lease: string | null;
  // A rewrite without a lease: the commits of GitHub's branch it would replace,
  // all of them, never filtered for a patch-equivalent in the team's branch. They
  // may be the team's own, shipped by another clone: forge cannot tell, so it
  // treats them as someone else's and refuses to replace them (confirmRewrites).
  foreign: string[];
  // Where the lease of a rewrite comes from when this clone has no trace of its own: "host", the last signed tip a
  // delivery told the host, which is exactly what GitHub holds (T-182). Absent: this clone's own trace, or no lease.
  proof?: "host";
  // T-198.2: this clone has no trace of delivering the branch, and the host proved nothing: the commits in `foreign` may be
  // this machine's own, which only their signature can show (confirmRewrites). Absent: a trace or a proof decided.
  traceless?: true;
};

// What this clone pushed last for each branch (replayAndPush records it): the
// lease of the next rewrite.
export const shippedRef = (task: string): string => `refs/forge/shipped/agent/${task}`;

// `below`: the task this one is stacked on. `merged`: its PR is merged, the
// task then goes onto that PR's base instead. `changes`: this ship pushes it
// (it grows or is rewritten), so this task is rewritten onto it.
// `opts.spec`: the ticket and the file the ship writes its spec to, on the top
// branch: forge's own commit of that file on GitHub is not a divergence.
export async function planTask(
  ctx: Context, root: string, remote: string, task: string, base: Base,
  below?: { prBase: string; merged: boolean; changes?: boolean },
  // `hostTip`: the last signed tip the host keeps for this branch (a delivery told it), a 40-digit commit id. It stands in for
  // this clone's own trace only when there is none and GitHub's branch is exactly that commit.
  opts: { spec?: { ticket: string; path: string }; hostTip?: string } = {},
): Promise<TaskPlan> {
  const git = async (...args: string[]) =>
    (await mustSucceed(`git ${args[0]}`, ctx.exec(["git", ...args], { cwd: root }))).stdout.trim();
  const exists = (ref: string) => refExists(ctx, root, ref);

  const tip = agentRef(remote, task);
  const own = githubRef(`agent/${task}`);
  const limit = limitRef(remote, base);
  if (!(await exists(limit))) {
    throw new ForgeError(base.kind === "task"
      ? `agent/${task}: its base agent/${base.task} is gone from the team mirror`
      : `agent/${task}: its base ${base.branch} is gone from GitHub`);
  }
  const shipped = await exists(own);
  const upstream = shipped ? own : limit;

  // The task below is merged: `limit` is its old team branch, from before the merge, and the task may have been
  // rebased on the PR's base since. What that base holds is never the task's own: it is left out of everything
  // computed from `limit` (the merges looked for, the commits replayed, the rewrite list). Only a PR base that
  // refExists has seen is used.
  const mainRef = base.kind === "task" && below?.merged ? githubRef(below.prBase) : null;
  const main = mainRef !== null && await exists(mainRef) ? mainRef : null;
  const notMain = main === null ? [] : [`^${main}`];
  const inMain = async (c: string) => main !== null && await isAncestorOf(ctx, root, c, main);

  // git cherry skips merge commits, so they are looked for on their own.
  const merges = await git("rev-list", "--merges", tip, `^${upstream}`, `^${limit}`, ...notMain);
  if (merges) throw new ForgeError(`agent/${task} has a merge commit (${merges.split("\n")[0].slice(0, 12)}): rebase it, forge ship replays commits one by one`);

  const prBase = prBaseFor(base, below);
  let last = shipped ? await resolveRef(ctx, root, shippedRef(task)) : null;
  // No trace here (another clone delivered it): what the host kept counts only when GitHub's branch is that very commit.
  // Anything else (a commit more, another tip, a value of another form) is no proof: the branch is treated as before.
  let proof: "host" | undefined;
  if (shipped && last === null && opts.hostTip !== undefined && /^[0-9a-f]{40}$/.test(opts.hostTip) &&
    opts.hostTip === await resolveRef(ctx, root, own)) {
    last = opts.hostTip;
    proof = "host";
  }
  const isAncestor = async (a: string, b: string) =>
    (await ctx.exec(["git", "merge-base", "--is-ancestor", a, b], { cwd: root })).code === 0;
  const mergeBase = async (a: string, b: string): Promise<string | null> => {
    const r = await ctx.exec(["git", "merge-base", a, b], { cwd: root });
    return r.code === 0 ? r.stdout.trim() : null;
  };
  // A commit of forge's spec (its trailer, that file alone) is forge's own: it
  // is made again after a rewrite.
  const spec = opts.spec;
  const forgeOwn = async (c: string): Promise<boolean> => {
    if (!spec) return false;
    const trailer = await git("log", "-1", "--format=%(trailers:key=Forge-Spec,valueonly)", c);
    if (trailer.trim() !== spec.ticket) return false;
    return (await git("diff-tree", "--no-commit-id", "--name-only", "-r", c)) === spec.path;
  };
  // The ancestry first: a branch that holds GitHub's own (the team aligned on the signed commits, then grew)
  // was not rewritten, whatever moved under it; the comparison of changes below stays for the rest (a branch
  // replaced since its delivery, a team that was not aligned). A branch below that changes this ship still
  // makes this one a rewrite.
  const grew = shipped && !below?.changes && await isAncestor(own, tip);
  if (shipped && !grew && await needsRewrite(git, exists, { tip, own, limit, base, prBase, last, below }, isAncestor, forgeOwn, mergeBase, inMain)) {
    // Every own commit of the task, onto the branch below as this ship leaves
    // it (the bottom: onto the merge base of its base and its tip).
    const list = await git("rev-list", "--reverse", tip, `^${limit}`, ...notMain);
    const commits = list === "" ? [] : list.split("\n");
    const onto = base.kind === "task" ? githubRef(prBase) : await git("merge-base", limit, tip);
    const ontoCommit = /^[0-9a-f]{40,64}$/.test(onto) ? onto : await resolveRef(ctx, root, onto);
    const github = await resolveRef(ctx, root, own);
    const lease = last !== null && last === github ? last : null;
    let foreign: string[] = [];
    if (lease === null) {
      // Beyond the last ship of this clone when GitHub's branch still holds it
      // (what came since was not pushed by this clone); else every commit of
      // GitHub's branch above the commit the rewrite goes onto, which is also
      // what an earlier ship from another clone left there.
      const since = last !== null && await isAncestor(last, github!) ? last : ontoCommit;
      const replaced = await git("rev-list", "--reverse", own, ...(since ? [`^${since}`] : []));
      foreign = replaced === "" ? [] : replaced.split("\n");
    }
    return { task, tip, limit, commits, onto, prBase, shipped, rewrite: true, lease, foreign, ...(lease !== null && proof ? { proof } : {}),
      ...(lease === null && last === null ? { traceless: true as const } : {}) };
  }

  // "+" lines: the commits that have no equivalent patch upstream yet.
  // The base's own commits are left out, "+" and "-" lines alike.
  const cherryLines: string[] = [];
  for (const l of (await git("cherry", upstream, tip, limit)).split("\n")) if (l !== "" && !(await inMain(l.slice(2)))) cherryLines.push(l);
  const commits = cherryLines.filter((l) => l.startsWith("+ ")).map((l) => l.slice(2));

  let onto: string;
  if (base.kind === "task") {
    onto = shipped ? own : githubRef(prBase);
  } else {
    // The first ship signs in place (same parents, same content) onto the
    // merge base, unless cherry dropped a commit whose patch is already
    // upstream: replaying the others without it could conflict for no reason,
    // so they go onto the branch itself.
    const dropped = cherryLines.some((l) => l.startsWith("- "));
    onto = shipped ? own : dropped ? limit : await git("merge-base", limit, tip);
  }
  return { task, tip, limit, commits, onto, prBase, shipped, rewrite: false, lease: null, foreign: [] };
}

// A branch already on GitHub only grew when (a) stacked, the branch below as
// this ship leaves it is still under it, and (b) every commit GitHub has beyond
// what the branch stands on, and that an earlier ship of this clone pushed,
// has a patch-equivalent among the task's own commits in the team mirror.
// (c) for a branch on the default branch, its base did not move: the team's
// base is still under GitHub's branch.
// Otherwise the cascade rewrote it. A commit someone else pushed on GitHub
// (never pushed by this clone) does not make a rewrite: the replay goes on
// top of it, as before. Without a record of the last ship (another clone),
// any commit without an equivalent makes a rewrite, whose foreign commits the
// human sees before anything is replaced.
async function needsRewrite(
  git: (...args: string[]) => Promise<string>, exists: (ref: string) => Promise<boolean>,
  p: { tip: string; own: string; limit: string; base: Base; prBase: string; last: string | null;
    below?: { merged: boolean; changes?: boolean } },
  isAncestor: (a: string, b: string) => Promise<boolean>,
  forgeOwn: (c: string) => Promise<boolean>,
  mergeBase: (a: string, b: string) => Promise<string | null>,
  inMain: (c: string) => Promise<boolean>,
): Promise<boolean> {
  if (p.base.kind === "task" && p.below && !p.below.merged) {
    if (p.below.changes) return true;
    const under = githubRef(p.prBase);
    if (await exists(under)) {
      const r = await git("merge-base", p.own, under);
      if (r !== (await git("rev-parse", under))) return true;
    }
  }
  // A branch on top of the default branch: its base moved when the common
  // point of the team's branch and its base is no longer under GitHub's branch
  // (the team replaced it on a newer base). Same changes on another base are
  // still a rewrite: the branch above is replayed onto what this one becomes.
  if (p.base.kind === "branch") {
    const r = await exists(p.limit) ? await mergeBase(p.limit, p.tip) : null;
    if (r !== null && !(await isAncestor(r, p.own))) return true;
  }
  // The first live branch above a merged one: its socle is the default branch
  // (the PR's base). The team replaced it on a newer one when the last common
  // commit of the team's branch and that branch is strictly above the one
  // GitHub's branch stands on. A squash leaves the team's older commits out of
  // both, so a branch that did not move gives the older point or the same.
  if (p.base.kind === "task" && p.below?.merged) {
    const main = githubRef(p.prBase);
    if (await exists(main)) {
      const team = await mergeBase(main, p.tip), github = await mergeBase(main, p.own);
      if (team !== null && github !== null && team !== github && await isAncestor(github, team)) return true;
      // A merge commit keeps the merged branch's own commits in main: GitHub's
      // common point is then that merge, whose merged side (a parent past the
      // first) a stack the team replaced no longer holds. One it did not
      // replace still holds it; a squash has no such parent.
      // The merge commit of the lived case has no such parent to find: GitHub merged the signed tip of the
      // branch below, a single-parent commit that main holds through the merge's second parent only (not on
      // main's first-parent line), and the branch above stands on it. Then the team's branch below (`limit`)
      // must hold nothing that GitHub's branch does not: a commit of it with no patch-equivalent under the
      // branch GitHub has is a base the team replaced. A common point that cannot be found is undecided: stop.
      if (github !== null && await mergedSide(git, main, github)) {
        const common = await mergeBase(p.limit, p.own);
        if (common === null) throw new ForgeError(`${shortRef(p.own)}: cannot tell whether the team replaced it (no common point with ${shortRef(p.limit)}): nothing signed`);
        if ((await git("cherry", p.own, p.limit, common)).split("\n").some((l) => l.startsWith("+ "))) return true;
      }
      if (team !== null && github !== null && team !== github) {
        const parents = (await git("rev-list", "--parents", "-n", "1", github)).split(" ").slice(2);
        for (const m of parents) if (!(await isAncestor(m, p.tip))) return true;
      }
    }
  }
  const cherry = await git("cherry", p.tip, p.own, p.limit);
  const missing: string[] = [];
  for (const l of cherry.split("\n")) if (l.startsWith("+ ") && !(await inMain(l.slice(2))) && !(await forgeOwn(l.slice(2)))) missing.push(l.slice(2));
  if (missing.length === 0) return false;
  if (p.last === null) return true;
  for (const c of missing) if (await isAncestor(c, p.last)) return true;
  return false;
}

// Whether `commit`, under `main`, is on a branch main merged (not on main's first-parent line): the first
// parent of the oldest first-parent commit of main past it is not `commit` itself.
async function mergedSide(git: (...args: string[]) => Promise<string>, main: string, commit: string): Promise<boolean> {
  const list = await git("rev-list", "--first-parent", `${commit}..${main}`);
  if (list === "") return false;
  const oldest = list.split("\n").at(-1)!;
  return (await git("rev-parse", `${oldest}^`)) !== commit;
}

// How many commits of a merged task GitHub has no patch-equivalent of: on its
// own branch while it is there, else on the branch its PR went into. null when
// that cannot be told (a branch gone). A PR squash-merged from several commits
// and its branch deleted counts them all: the squash matches none of them.
export async function notShipped(
  ctx: Context, root: string, remote: string, task: string, base: Base,
  below?: { prBase: string; merged: boolean },
): Promise<number | null> {
  const own = githubRef(`agent/${task}`);
  const upstream = (await refExists(ctx, root, own)) ? own : githubRef(prBaseFor(base, below));
  const limit = limitRef(remote, base);
  if (!(await refExists(ctx, root, upstream)) || !(await refExists(ctx, root, limit))) return null;
  // Merged is read from the ancestry first: the tip of the team's branch is in the branch its PR went into.
  const prBase = githubRef(prBaseFor(base, below));
  const tip = agentRef(remote, task);
  if ((await refExists(ctx, root, prBase)) &&
    (await ctx.exec(["git", "merge-base", "--is-ancestor", tip, prBase], { cwd: root })).code === 0) return 0;
  const r = await ctx.exec(["git", "cherry", upstream, tip, limit], { cwd: root });
  if (r.code !== 0) return null;
  // A task rebased on the PR's base after the one below merged: that base's commits are not the task's.
  const main = base.kind === "task" && below?.merged && (await refExists(ctx, root, prBase)) ? prBase : null;
  let n = 0;
  for (const l of r.stdout.split("\n")) {
    if (l.startsWith("+ ") && !(main !== null && await isAncestorOf(ctx, root, l.slice(2), main))) n++;
  }
  return n;
}

async function isAncestorOf(ctx: Context, root: string, a: string, b: string): Promise<boolean> {
  return (await ctx.exec(["git", "merge-base", "--is-ancestor", a, b], { cwd: root })).code === 0;
}

// show-ref --verify takes the exact ref only: rev-parse --verify would, for a
// missing refs/remotes/origin/agent/<t>, answer with a tag of that name.
export async function refExists(ctx: Context, root: string, ref: string): Promise<boolean> {
  return (await resolveRef(ctx, root, ref)) !== null;
}

// The commit a full ref name points at, or null when that very ref is missing.
export async function resolveRef(ctx: Context, root: string, ref: string): Promise<string | null> {
  const r = await ctx.exec(["git", "show-ref", "--verify", "--hash", ref], { cwd: root });
  return r.code === 0 ? r.stdout.trim() : null;
}

// A short name for messages: refs/remotes/origin/main reads origin/main.
export const shortRef = (ref: string): string =>
  /^[0-9a-f]{40,64}$/.test(ref) ? ref.slice(0, 12) : ref.replace(/^refs\/remotes\//, "");

// Where a ticket really starts (T-23). The host says which ticket's branch a ticket starts from once that
// ticket's stack is merged too, whether the ticket stands on it or not (it began from the default branch because
// the other was done, or was replaced on the base after the merge). The facts decide here, in this clone, by one
// rule for ship, fetch and review: the ticket stands on the awaited branch when the common point of that branch and
// the bottom branch of the ticket is not already reachable from the repository's base (`baseRef`, a full ref
// name); otherwise the limit is the base (null), and none of the base's commits are the ticket's. A fix added
// under the awaited ticket, or a merge, a squash or a rebase of it, leaves that common point where the ticket
// left the awaited branch, which the base does not have; a ticket replaced on the base, or begun from it, has the
// base's own history for common point. An awaited branch or a base missing from the clone is kept: the
// caller's own check says what to fetch.
export async function realStartsFrom<T extends { branch: string }>(
  ctx: Context, root: string, remote: string, from: T | null, bottom: { branch: string } | undefined, baseRef: string,
): Promise<T | null> {
  if (from === null || bottom === undefined) return from;
  const awaited = agentRef(remote, from.branch.slice("agent/".length));
  const low = agentRef(remote, bottom.branch.slice("agent/".length));
  for (const ref of [awaited, low, baseRef]) if (!(await refExists(ctx, root, ref))) return from;
  const mb = await ctx.exec(["git", "merge-base", awaited, low], { cwd: root });
  // No common point at all: the ticket does not stand on that branch.
  if (mb.code === 1) return null;
  if (mb.code !== 0) throw new ForgeError(`git merge-base failed (exit ${mb.code}): cannot tell whether ${from.branch} is under ${bottom.branch}`);
  const r = await ctx.exec(["git", "merge-base", "--is-ancestor", mb.stdout.trim(), baseRef], { cwd: root });
  if (r.code === 0) return null;
  if (r.code === 1) return from;
  throw new ForgeError(`git merge-base --is-ancestor failed (exit ${r.code}): cannot tell whether ${from.branch} is under ${bottom.branch}`);
}
