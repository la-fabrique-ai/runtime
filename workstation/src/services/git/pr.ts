// Opens, or finds, the GitHub pull request of agent/<task> with the GitHub CLI.
// Every gh call names its repository: the developer's clone has two remotes
// (origin and the forge one), and gh guessing between them can prompt or pick
// the wrong one.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { publishedText, withAuthorLine, type PrText, type TextBy } from "./pr-text.ts";
import { ownBody } from "../../../../shared/src/safe-text/pr-check.ts";
import { tourBlock, tourBlockRoom, withTourBlock, type TourBlockInput, type TourLinks } from "../../../../shared/src/safe-text/pr-tour-block.ts";
import { composeStackHead, headBlockRoom, withHeadBlock, type StackHeadInput } from "../../../../shared/src/safe-text/pr-stack-head.ts";

// The head block a pull request of a stack starts with (T-245): the data it is composed from (never a text) and the block as the human
// was shown it. The publisher composes it again from the data and compares: a block that differs is refused.
export type HeadPublication = { input: StackHeadInput; shown: string };

// The summary of the walkthrough a pull request ends with (T-156): the data it is composed from (never a text), the block as the
// human was shown it, and what the links may point at. The block is composed here, after the checks of the text, by the one function
// of the shared folder, and compared with the one that was shown (a value).
export type TourPublication = { input: TourBlockInput; shown: string; links: TourLinks | null };

// What a pull request says of its ticket: the sub-task's place in the stack,
// and its text (from the ticket base) as a title when the branch has several
// commits.
// `carries`: the sub-tasks the pull request carries (the sub-task and its fixes).
export type PrAbout = { ticket: string; n: number; total: number; text: string; carries?: number };

const TITLE_MAX = 100;

// A pull request's title from a text of the ticket base: its first line, often
// a paragraph, without control characters; at most 100 characters, cut on a
// word boundary when there is one, with an ellipsis.
export function prTitle(text: string): string {
  const s = printable(text.split("\n", 1)[0] ?? "").trim();
  const chars = [...s];
  if (chars.length <= TITLE_MAX) return s;
  const head = chars.slice(0, TITLE_MAX - 1).join("");
  const space = head.lastIndexOf(" ");
  return `${(space > 0 ? head.slice(0, space) : head).trimEnd()}…`;
}

// gh is a laptop prerequisite checked by ship itself, before any other call here.
export async function requireGh(ctx: Context, root: string): Promise<void> {
  // A missing binary exits non-zero as well (127).
  if ((await ctx.exec(["gh", "--version"], { cwd: root })).code !== 0) {
    throw new ForgeError("forge ship needs gh: install the GitHub CLI (https://cli.github.com)");
  }
  // github.com only: a stale login on another host (GitHub Enterprise) makes
  // a bare `gh auth status` fail, yet does not matter here.
  if ((await ctx.exec(["gh", "auth", "status", "--hostname", "github.com"], { cwd: root })).code !== 0) {
    throw new ForgeError("The GitHub CLI is not logged in: run gh auth login");
  }
}

// The open PR of `branch`, if any, and whether one was merged (`mergedUrl`: the first gh lists).
// `mergedInto`: the branch each merged PR went into, `mergeCommits` their merge
// commits. A stacked PR merged before GitHub retargeted it lands in the branch
// below, not in the repository's base: merged for GitHub, yet its work reaches
// the base only if that merge commit does (reachedBase).
// `openInto`: the branch the open PR goes into (a stacked one: the branch below it, until GitHub retargets it).
export type PrState = { open?: string; openInto?: string; merged: boolean; mergedUrl?: string; closedUrl?: string; mergedInto: string[]; mergeCommits: string[]; merges: { into?: string; oid: string }[] };
export async function prState(
  ctx: Context, root: string, ownerRepo: string, branch: string,
): Promise<PrState> {
  const r = await ctx.exec(
    ["gh", "pr", "list", "--repo", ownerRepo, "--head", branch, "--state", "all", "--json", "url,state,baseRefName,mergeCommit"],
    { cwd: root },
  );
  if (r.code !== 0) throw new ForgeError(`gh pr list failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
  let prs: { url: string; state: string; baseRefName?: string; mergeCommit?: { oid?: unknown } | null }[];
  try { prs = JSON.parse(r.stdout || "[]"); } catch { throw new ForgeError(`gh pr list printed something unreadable: ${r.stdout.trim()}`); }
  const mergedUrl = prs.find((p) => p.state === "MERGED")?.url;
  const mergedInto = prs.filter((p) => p.state === "MERGED" && typeof p.baseRefName === "string").map((p) => p.baseRefName as string);
  const mergeCommits = prs.filter((p) => p.state === "MERGED").map((p) => p.mergeCommit?.oid)
    .filter((o): o is string => typeof o === "string" && /^[0-9a-f]{40}$/.test(o));
  // Chaque commit de fusion avec la branche où sa pull request est entrée : seuls ceux qui sont dans la base comptent (baseCommits).
  const merges = prs.filter((p) => p.state === "MERGED" && typeof p.mergeCommit?.oid === "string" && /^[0-9a-f]{40}$/.test(p.mergeCommit.oid))
    .map((p) => ({ into: typeof p.baseRefName === "string" ? p.baseRefName : undefined, oid: p.mergeCommit!.oid as string }));
  const open = prs.find((p) => p.state === "OPEN");
  const closedUrl = prs.find((p) => p.state === "CLOSED")?.url;
  return { open: open?.url, closedUrl, openInto: open?.baseRefName, merged: mergedUrl !== undefined, mergedUrl, mergedInto, mergeCommits, merges };
}

// Whether a merged PR of the branch reached the repository's base: merged into
// it, or merged into another branch whose merge commit the base holds (a stack
// merged at once by GitHub: every PR shares the bottom one's merge commit).
export async function reachedBase(ctx: Context, root: string, ownerRepo: string, pr: PrState, base: string): Promise<boolean> {
  if (!pr.merged) return false;
  if (pr.mergedInto.includes(base)) return true;
  for (const oid of pr.mergeCommits) {
    const r = await ctx.exec(["gh", "api", `repos/${ownerRepo}/compare/${base}...${oid}`, "--jq", ".status"], { cwd: root });
    if (r.code !== 0) throw new ForgeError(`gh api compare failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
    const status = r.stdout.trim();
    if (status === "identical" || status === "behind") return true;
  }
  return false;
}

// The merge commits of a branch that are in the repository's base (T-28): a pull request merged into
// the base, or into another branch whose merge commit the base holds. A commit merged elsewhere only
// (a stacked PR merged into the one below, then a second PR opened into the base) never reaches the
// base: it must not be noted, or the ticket that waits would be held forever.
export async function baseCommits(ctx: Context, root: string, ownerRepo: string, pr: PrState, base: string): Promise<string[]> {
  const out: string[] = [];
  for (const m of pr.merges) {
    if (m.into !== base) {
      const r = await ctx.exec(["gh", "api", `repos/${ownerRepo}/compare/${base}...${m.oid}`, "--jq", ".status"], { cwd: root });
      if (r.code !== 0) throw new ForgeError(`gh api compare failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
      const status = r.stdout.trim();
      if (status !== "identical" && status !== "behind") continue;
    }
    if (!out.includes(m.oid)) out.push(m.oid);
  }
  return out;
}

// What to tell the human when a branch's PR was merged but did not reach the base.
export function mergedElsewhere(pr: PrState, base: string): string {
  const into = pr.mergedInto.length ? pr.mergedInto.join(", ") : "another branch";
  return `merged into ${into}, not into ${base}: its work is not in ${base}; open a pull request of that branch into ${base}`;
}

// The text that leaves, or the first reason it may not (a string: a secret is never in it). It is the text
// that was shown: a text that the checks change here was not the one the human saw, and is refused.
// The block of the walkthrough, when there is one, is added after the checks, to the checked text, the author line staying last.
function leaving(shown: PrText, by: TextBy, tour?: TourPublication, head?: HeadPublication): PrText | string {
  const r = publishedText(shown, by);
  if (!r.ok) return r.problems[0]!;
  const was = withAuthorLine(shown), now = withAuthorLine(r.text);
  if (!(was.title === now.title && was.body === now.body)) return "it is not the text that was shown";
  if (tour === undefined && head === undefined) return r.text;
  const own = ownBody(r.text.body);
  // The order of a text: the head block, the description, the summary of the walkthrough, the author line (added by the caller).
  let body = own;
  if (head !== undefined) {
    const composed = composeStackHead(head.input, headBlockRoom([...own].length));
    if (!composed.ok) return composed.problems[0]!;
    if (composed.block !== head.shown) return "the head block is not the one that was shown";
    body = withHeadBlock(own, composed.block);
  }
  if (tour === undefined) return { title: r.text.title, body };
  const block = tourBlock(tour.input, tour.shown, tour.links, tourBlockRoom([...body].length));
  if (!block.ok) return block.problem;
  return { title: r.text.title, body: withTourBlock(body, block.text) };
}

// `proposed`: the title and body the human saw and accepted (shown and checked
// by forge ship, ship-texts.ts). A pull request is never created with a text
// that was not shown: without it, or with one that fails the checks, nothing is
// created.
export async function ensurePr(
  ctx: Context, root: string, ownerRepo: string, branch: string, base: string, proposed?: PrText, by: TextBy = "agent", tour?: TourPublication, head?: HeadPublication,
): Promise<{ url: string; created: boolean }> {
  const { open } = await prState(ctx, root, ownerRepo, branch);
  if (open) return { url: open, created: false };

  if (proposed === undefined) throw new ForgeError(`no text was shown for ${branch}'s pull request: no PR opened`);
  // The checks run again on what leaves (T-140): the text kept or edited since it was shown does not go unchecked.
  const text = leaving(proposed, by, tour, head);
  if (typeof text === "string") throw new ForgeError(`the text of ${branch}'s pull request is refused (${text}): no PR opened`);
  // The author line closes every text forge publishes (once: a text that carries it is not doubled).
  const { title, body } = withAuthorLine(text);
  // No --fill: gh would derive its defaults from a LOCAL branch, which
  // the developer's clone does not have (only origin/<branch>).
  const r = await ctx.exec([
    "gh", "pr", "create", "--repo", ownerRepo, "--base", base, "--head", branch, "--title", title, "--body", body,
  ], { cwd: root });
  if (r.code !== 0) throw new ForgeError(`gh pr create failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
  const url = r.stdout.split("\n").map((l) => l.trim()).filter((l) => /^https?:\/\/\S+$/.test(l)).at(-1);
  if (!url) throw new ForgeError(`gh pr create printed no PR URL: ${r.stdout.trim()}`);
  return { url, created: true };
}

// The title and body an open pull request has on GitHub now.
export async function openPrText(ctx: Context, root: string, ownerRepo: string, url: string): Promise<PrText> {
  const r = await ctx.exec(["gh", "pr", "view", url, "--repo", ownerRepo, "--json", "title,body"], { cwd: root });
  if (r.code !== 0) throw new ForgeError(`gh pr view failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
  try {
    const v = JSON.parse(r.stdout) as { title?: unknown; body?: unknown };
    if (typeof v.title !== "string") throw new Error("no title");
    return { title: v.title, body: typeof v.body === "string" ? v.body : "" };
  } catch {
    throw new ForgeError(`gh pr view printed something unreadable: ${r.stdout.trim()}`);
  }
}

// Replaces the title and body of an open pull request, once the human said yes.
export async function replacePrText(ctx: Context, root: string, ownerRepo: string, url: string, shown: PrText, by: TextBy = "agent", tour?: TourPublication, head?: HeadPublication): Promise<void> {
  const text = leaving(shown, by, tour, head);
  if (typeof text === "string") throw new ForgeError(`the text of ${url} is refused (${text}): the pull request keeps its text`);
  const { title, body } = withAuthorLine(text);
  const r = await ctx.exec(["gh", "pr", "edit", url, "--repo", ownerRepo, "--title", title, "--body", body], { cwd: root });
  if (r.code !== 0) throw new ForgeError(`gh pr edit failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
}

type CommitText = { subject: string; body: string };
function formatCommits(branch: string, commits: CommitText[]): { title: string; body: string } {
  // Without a sub-task title (no `about`), a lone commit gives its own subject.
  if (commits.length === 1) return { title: printable(commits[0].subject), body: commits[0].body };
  return { title: branch.replace(/^agent\//, ""), body: commits.map((c) => `- ${printable(c.subject)}`).join("\n") };
}

// The ticket line the mechanical text ends with, and its title: the sub-task's
// (T-49), with the commits' subjects as the body; never a line of a report or a
// path of the mission.
function withAbout(d: { title: string; body: string }, about?: PrAbout, commits: CommitText[] = []): PrText {
  let { title, body } = d;
  if (about) {
    const text = prTitle(about.text);
    if (text !== "") {
      title = text;
      if (commits.length > 0) body = commits.map((c) => `- ${printable(c.subject)}`).join("\n");
    }
    const carries = about.carries ?? 1;
    body = `${body}${body === "" ? "" : "\n\n"}Ticket ${about.ticket}, pull request ${about.n} of ${about.total}, ` +
      `carrying ${carries} sub-task${carries === 1 ? "" : "s"}.`;
  }
  return { title, body };
}

// The mechanical text of a task's pull request, known before anything is
// signed: the task's own commits (limit..tip) in the team's clone. They are the
// ones the pull request will carry, so forge ship can show it and check it
// like the proposal (spec T-24, second review).
export async function mechanicalPrText(
  ctx: Context, root: string, branch: string, limit: string, tip: string, about?: PrAbout,
): Promise<PrText> {
  const r = await ctx.exec(["git", "log", "--no-merges", "--reverse", "--format=%s%x1f%b%x1e", `${limit}..${tip}`], { cwd: root });
  if (r.code !== 0) throw new ForgeError(`git log failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
  const commits = r.stdout.split("\x1e").filter((c) => c.trim() !== "").map((c) => {
    const [subject, body = ""] = c.split("\x1f");
    return { subject: subject.trim(), body: body.trim() };
  });
  if (commits.length === 0) return withAbout({ title: branch.replace(/^agent\//, ""), body: "" }, about);
  return withAbout(formatCommits(branch, commits), about, commits);
}

// Links open pull requests as a GitHub stack, bottom first, with the optional
// gh-stack extension (docs/superpowers/spikes/2026-11-28-gh-stack-link.md).
// Their URLs, never branch names: a branch argument would make the extension
// push it. null when linked; otherwise why not, and the ship goes on.
export async function linkStack(ctx: Context, root: string, base: string, urls: string[]): Promise<string | null> {
  if ((await ctx.exec(["gh", "stack", "--help"], { cwd: root })).code !== 0) {
    return "the gh-stack extension is not installed (gh extension install github/gh-stack)";
  }
  const r = await ctx.exec(["gh", "stack", "link", "--base", base, ...urls], { cwd: root });
  if (r.code === 0) return null;
  const why = printable(r.stderr.trim().split("\n")[0] ?? "") || `exit code ${r.code}`;
  return r.code === 9 ? `stacked pull requests are not enabled for this repository (${why})` : `gh stack link failed: ${why}`;
}
