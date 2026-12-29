// T-180.2: the engine reads a ticket's code in the maintainer's clone (actions `code.fetch` and `code.read`). Everything that runs git is in git-read.ts (critical file);
// this file decides WHAT to ask it, from what the host said (the ticket's reading), and shapes the answer. A ref or a path given here has been through git-read's checks:
// a branch is exactly `agent/<sub-task id>`, a ref is a full `refs/remotes/…` name resolved to a commit id, a path comes from git and goes after `--`.
// The step-by-step reading: a request is one sub-task, its branch against the one below it in the stack (or against the base), never the whole ticket at once.
import { realpathSync } from "node:fs";
import { parsePatch, type BranchState, type CodeFetchReply, type FetchWhy, type CodeReadReply, type FileState, type FileView, LINE_MAX, visible } from "../../../shared/src/console-engine/code-diff.ts";
import { parseGithubUrl } from "../../src/services/git/clone.ts";
import type { TicketWhole } from "./forge.ts";
import { baseIsSafe, declareTeamRemote, fetchReviewRefs, hostAliasIsSafe, teamNameIsSafe, knownTeamRemote, LIMITS, mergeBase, numstat, originAddress, patchOf, pathIsSafe, refIsSafe, resolveRef, runGit, SUBTASK_BRANCH, teamRef } from "./git-read.ts";

/** What the host says of the team of a repository: its name, or nothing (`unsaid`: it did not answer or gave nothing usable; `unknown`: its project does not hold the repository). */
export type TeamAnswer = { team: string } | { none: "unsaid" | "unknown" };

export type CodeDeps = {
  /** The working clone set for a repository on this machine (`hosts.json`, `clones`), or undefined. */
  clonePath(host: string, repository: string): string | undefined;
  /** T-238.1: whether the connection to the host is open now, asked of ssh's own check (it opens nothing and asks for no signature). A closed one: no fetch, no read of the host. */
  connected(host: string): Promise<boolean>;
  /** T-238.1: the team of a GitHub repository (`owner/repo`, the one the clone's `origin` names), as the host's project says it (what `forge team for-repo` answers). Only asked of an open connection. */
  teamOf(host: string, ownerRepo: string): Promise<TeamAnswer>;
  /** Test seam: what `fetchReviewRefs` is given besides its checked arguments (a local address and its protocol); never reached by a request. */
  fetchOptions?: { address?: (team: string) => string; uploadPack?: string; protocols?: readonly string[]; timeoutMs?: number };
};

type Sub = TicketWhole["subtasks"][number];
const GENERATED = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|go\.sum|poetry\.lock|composer\.lock)$|\.min\.(js|css)$|\.map$|(^|\/)(dist|build|node_modules|vendor)\//;

/** The live sub-tasks of one repository, in the order of the stack. A fix has no branch of its own (it is the branch of what it fixes): it is no step. */
function stackOf(whole: TicketWhole, repository: string): Sub[] {
  return whole.subtasks.filter((s) => s.repository === repository && s.status !== "cancelled" && s.kind !== "fix").sort((a, b) => a.position - b.position || a.rank - b.rank);
}

/** The repository asked for, checked against the ticket's own: one the ticket does not have is refused by the caller. */
export function repositoryOf(whole: TicketWhole, asked: unknown): string | null {
  const names = whole.ticket.repositories.map((r) => r.name);
  if (asked === undefined) return names.length === 1 ? names[0]! : null;
  return typeof asked === "string" && names.includes(asked) ? asked : null;
}

async function cloneOf(host: string, repository: string, deps: CodeDeps): Promise<{ root: string } | { state: "no-clone"; why: "not-set" | "not-a-clone"; repository: string }> {
  const set = deps.clonePath(host, repository);
  if (set === undefined) return { state: "no-clone", why: "not-set", repository };
  try {
    const top = await runGit(set, ["rev-parse", "--show-toplevel"]);
    if (top.code === 0 && realpathSync(top.stdout.trim()) === realpathSync(set)) return { root: set };
  } catch { /* a path that is gone is no clone */ }
  return { state: "no-clone", why: "not-a-clone", repository };
}

/** The ref the first sub-task of the stack stands on, or null when there is none to name (said `base-unknown`, with no git call). The branch the ticket starts from
 * (a team ref) comes first; else the base the host gives: a branch name (`main`), which `origin/main` also means, the same ref `refs/remotes/origin/main`. */
function baseRef(whole: TicketWhole, repository: string, remote: string): { ref: string; label: string; origin: string | null } | null {
  const from = whole.startsFrom?.branch;
  if (from !== undefined && from !== null) {
    const id = typeof from === "string" ? SUBTASK_BRANCH.exec(from)?.[1] : undefined;
    const ref = id === undefined ? null : teamRef(remote, id, from);
    return ref === null ? null : { ref, label: from, origin: null };
  }
  const base = whole.ticket.repositories.find((r) => r.name === repository)?.base ?? "";
  const branch = base.startsWith("origin/") ? base.slice("origin/".length) : base;
  if (!baseIsSafe(branch)) return null;
  const ref = `refs/remotes/origin/${branch}`;
  return refIsSafe(ref) ? { ref, label: `origin/${branch}`, origin: branch } : null;
}

const tourOf = (whole: TicketWhole): string | null => (typeof whole.tour?.commit === "string" && /^[0-9a-f]{7,64}$/.test(whole.tour.commit) ? whole.tour.commit : null);

/** Whether the top of the stack is the commit the QA validated: false when the ticket moved, null when there is nothing to compare. */
async function atTour(root: string, whole: TicketWhole, stack: Sub[], remote: string): Promise<boolean | null> {
  const tour = tourOf(whole);
  const top = stack.at(-1);
  if (tour === null || top === undefined) return null;
  const ref = teamRef(remote, top.id, top.branch);
  const tip = ref === null ? null : await resolveRef(root, ref);
  return tip === null ? false : tip.startsWith(tour) || tour.startsWith(tip);
}

/** What `project.read` gives (`project.repositories`, each with its `repo`) said as a team: the name of the entry whose `repo` is `ownerRepo` (case apart), as `forge team for-repo` answers. */
export function teamInProject(project: unknown, ownerRepo: string): TeamAnswer {
  const repositories = (project as { repositories?: unknown } | null | undefined)?.repositories;
  if (typeof repositories !== "object" || repositories === null) return { none: "unsaid" };
  const found = Object.entries(repositories).find(([, r]) => typeof (r as { repo?: unknown } | null)?.repo === "string" && ((r as { repo: string }).repo).toLowerCase() === ownerRepo.toLowerCase());
  return found === undefined ? { none: "unknown" } : { team: found[0] };
}

const failure = (why: string | undefined): FetchWhy => (why === "timeout" ? "timeout" : "failed");

/** Fetches the branches of the ticket's stack (and the base) as review references, then says which are there. A clone that has no source of the team gets it first (`declareTeamRemote`); nothing else is written in the clone. */
export async function codeFetch(host: string, whole: TicketWhole, repository: string, deps: CodeDeps): Promise<CodeFetchReply> {
  // A host alias that is not one of this machine's inventory's has no clone: refused before any call to git.
  if (!hostAliasIsSafe(host)) return { state: "no-clone", why: "not-set", repository };
  const clone = await cloneOf(host, repository, deps);
  if ("state" in clone) return clone;
  // A closed connection: nothing is fetched, nothing is asked of the host, no signature is asked of the agent. Only the human's « Rouvrir » opens it.
  if (!(await deps.connected(host))) return { state: "connection-closed", repository };
  let known = await knownTeamRemote(clone.root, host);
  if (known === null) {
    const origin = await originAddress(clone.root, parseGithubUrl);
    const ownerRepo = origin === null ? null : parseGithubUrl(origin);
    const said = ownerRepo === null ? null : await deps.teamOf(host, ownerRepo);
    // The team is the repository's own name on the host: a clone that names another repository is not this one's.
    if (said === null || !("team" in said) || said.team !== repository || !teamNameIsSafe(said.team)) return { state: "no-remote", repository, why: "team-unknown" };
    if (!(await declareTeamRemote(clone.root, host, said.team))) return { state: "fetched", repository, fetchError: "failed", branches: [], tourCommit: tourOf(whole), atTour: null };
    known = await knownTeamRemote(clone.root, host);
    if (known === null) return { state: "fetched", repository, fetchError: "failed", branches: [], tourCommit: tourOf(whole), atTour: null };
  }
  const stack = stackOf(whole, repository);
  const refspec = (s: Sub): string | null => {
    const ref = teamRef(known.remote, s.id, s.branch);
    return ref === null || s.status !== "done" ? null : `+refs/heads/${s.branch}:${ref}`;
  };
  const specs = stack.flatMap((s) => refspec(s) ?? []);
  const address = deps.fetchOptions?.address?.(known.team) ?? `${host}:team-${known.team}`;
  const options = { uploadPack: deps.fetchOptions?.uploadPack ?? `forge-host team upload-pack ${known.team}`, ...(deps.fetchOptions?.protocols ? { protocols: deps.fetchOptions.protocols } : {}), ...(deps.fetchOptions?.timeoutMs ? { timeoutMs: deps.fetchOptions.timeoutMs } : {}) };
  let fetchError: FetchWhy | null = null;
  if (specs.length > 0) {
    let r = await fetchReviewRefs(clone.root, address, specs, options);
    // One branch the mirror does not hold (not published yet) must not hide the others: each is then asked alone.
    if (!r.ok && r.why === "failed" && specs.length > 1) {
      let any = false;
      for (const one of specs) any = (await fetchReviewRefs(clone.root, address, [one], options)).ok || any;
      r = any ? { ok: true, why: "" } : r;
    }
    if (!r.ok) fetchError = failure(r.why);
  }
  const base = baseRef(whole, repository, known.remote);
  if (base?.origin != null) {
    const url = await originAddress(clone.root, parseGithubUrl);
    if (url !== null) {
      const b = await fetchReviewRefs(clone.root, url, [`+refs/heads/${base.origin}:${base.ref}`], {});
      if (!b.ok && fetchError === null) fetchError = failure(b.why);
    }
  }
  const branches: BranchState[] = [];
  for (const s of stack) {
    const ref = teamRef(known.remote, s.id, s.branch);
    branches.push({ subtask: s.id, branch: ref === null ? null : s.branch, present: ref !== null && (await resolveRef(clone.root, ref)) !== null });
  }
  return { state: "fetched", repository, fetchError, branches, tourCommit: tourOf(whole), atTour: await atTour(clone.root, whole, stack, known.remote) };
}

/** One step of the stack: the sub-task's branch against the one below (or the base), from what the clone holds. `only`: the paths of one step of the tour (the others are not read). */
export async function codeRead(host: string, whole: TicketWhole, repository: string, subtask: string, only: readonly string[] | undefined, deps: CodeDeps): Promise<CodeReadReply> {
  const clone = await cloneOf(host, repository, deps);
  if ("state" in clone) return clone;
  const known = await knownTeamRemote(clone.root, host);
  if (known === null) return { state: "no-remote", repository };
  const stack = stackOf(whole, repository);
  const at = stack.findIndex((s) => s.id === subtask);
  if (at < 0) return { state: "not-fetched", repository, subtask, missing: "subtask" };
  const own = stack[at]!;
  const tipRef = teamRef(known.remote, own.id, own.branch);
  const tip = tipRef === null ? null : await resolveRef(clone.root, tipRef);
  if (tip === null) return { state: "not-fetched", repository, subtask, missing: "branch" };
  // Below: the previous sub-task of the stack with a branch in this clone, else the base. A branch that is not there is said, not skipped.
  let belowSha: string | null = null, belowLabel = "";
  if (at > 0) {
    const prev = stack[at - 1]!;
    const ref = teamRef(known.remote, prev.id, prev.branch);
    belowSha = ref === null ? null : await resolveRef(clone.root, ref);
    belowLabel = prev.branch ?? prev.id;
    if (belowSha === null) return { state: "not-fetched", repository, subtask, missing: "below" };
  } else {
    const base = baseRef(whole, repository, known.remote);
    // A base the console cannot name (empty, refused) is not "not in your clone": no git call is made for it.
    if (base === null) return { state: "not-fetched", repository, subtask, missing: "base-unknown" };
    belowSha = await resolveRef(clone.root, base.ref);
    belowLabel = base.label;
    if (belowSha === null) return { state: "not-fetched", repository, subtask, missing: "base" };
  }
  // The step is what the branch added since it left the one below: from their merge-base, so a base that moved on does not show up as removed lines.
  const from = await mergeBase(clone.root, belowSha, tip);
  if (from === null) return { state: "not-fetched", repository, subtask, missing: "below" };
  const tour = tourOf(whole);
  const moved = await atTour(clone.root, whole, stack, known.remote);
  const listed = await numstat(clone.root, from, tip);
  if (listed === null) return { state: "not-fetched", repository, subtask, missing: "diff" };
  const wanted = only === undefined ? null : new Set(only);
  const hit = new Set<"files" | "lines" | "output">();
  const views: (FileView & { chosen?: true })[] = [];
  let rendered = 0, lines = 0;
  for (const f of listed) {
    if (wanted !== null && !wanted.has(f.path) && !(f.oldPath !== null && wanted.has(f.oldPath))) continue;
    const shown = (state: FileState): FileView & { chosen?: true } => ({
      path: visible(f.path).text, oldPath: f.oldPath === null ? null : visible(f.oldPath).text, status: f.oldPath === null ? "modified" : "renamed",
      added: f.added, removed: f.removed, state, lines: [],
    });
    const size = (f.added ?? 0) + (f.removed ?? 0);
    if (!pathIsSafe(f.path) || (f.oldPath !== null && !pathIsSafe(f.oldPath))) views.push(shown("refused"));
    else if (f.added === null) views.push(shown("binary"));
    else if (GENERATED.test(f.path)) views.push(shown("generated"));
    else if (size > LIMITS.fileLines) views.push(shown("too-big"));
    else if (rendered >= LIMITS.files) { hit.add("files"); views.push(shown("over-limit")); }
    else if (lines + size > LIMITS.lines) { hit.add("lines"); views.push(shown("over-limit")); }
    else { rendered++; lines += size; views.push({ ...shown("shown"), chosen: true }); }
  }
  const chosen = views.filter((v) => v.chosen === true);
  if (chosen.length > 0) {
    const raw = listed.filter((f) => chosen.some((v) => v.path === visible(f.path).text));
    const paths = raw.flatMap((f) => (f.oldPath === null ? [f.path] : [f.oldPath, f.path]));
    const patch = await patchOf(clone.root, from, tip, paths);
    const parsed = patch === null ? null : parsePatch(patch);
    if (parsed === null || parsed.length !== chosen.length) {
      // Git's output went over its bound (or could not be cut): the files are named, none is drawn, and the reply says why.
      hit.add("output");
      for (const v of chosen) v.state = "over-limit";
    } else {
      chosen.forEach((v, i) => { v.lines = parsed[i]!.lines; v.status = parsed[i]!.status; if (parsed[i]!.binary) { v.state = "binary"; v.lines = []; } });
    }
  }
  const files: FileView[] = views.map(({ chosen: _c, ...v }) => v);
  return {
    state: "read", repository, subtask, branch: own.branch ?? own.id, below: belowLabel, atTour: tour === null ? null : moved, tourCommit: tour, files,
    totals: { files: files.length, added: files.reduce((n, f) => n + (f.added ?? 0), 0), removed: files.reduce((n, f) => n + (f.removed ?? 0), 0) },
    hit: [...hit], limits: { files: LIMITS.files, lines: LIMITS.lines, fileLines: LIMITS.fileLines, lineChars: LINE_MAX },
  };
}
