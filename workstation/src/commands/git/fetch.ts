// forge fetch: in the developer's clone, fetch the agents' agent/* branches
// from the team mirror through the forge host, refresh origin, and list the tasks.
import { ForgeError, mustSucceed, type Context } from "../../../../shared/src/system/context.ts";
import { ensureForgeRemote, forgeRemoteAliases, legacyRemote, openClone, originRefusal, teamRemote } from "../../services/git/clone.ts";
import { request } from "../../services/host/answered.ts";
import { remoteExec } from "../../services/host/remote.ts";
import { checkedStartsFrom } from "../../services/git/starts-from.ts";
import { agentRef, githubRef, limitRef, refExists, resolveBase } from "../../services/git/ship-plan.ts";
import { loadHosts, selectHost, type LaptopHost } from "../../services/host/state.ts";
import { readTicket } from "../../services/host/stack.ts";
import { workingClone, type Repository } from "../../services/git/clones.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { printNextSteps } from "../../ui/next-steps.ts";
import { commandCapturesCache, readTicketCaptures } from "../../services/captures/ticket-captures.ts";
import { isTaskName } from "../../../../shared/src/safe-text/validate.ts";

export type Fetched = {
  root: string; ownerRepo: string; team: string; remote: string; host: LaptopHost;
  // task -> the ref it started from, as `forge team task-base` records it
  bases: Map<string, string>;
};

// GitHub's agent branches, whatever the clone's own refspecs fetch.
const AGENT_BRANCHES = "+refs/heads/agent/*:refs/remotes/origin/agent/*";
// What the host answers to `forge team for-repo`: a team name, checked before it
// becomes a git remote's name.
const TEAM_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

const commits = (n: number): string => `${n} commit${n === 1 ? "" : "s"}`;

// The ticket's repository, from the host: the project's only one, or the one
// its stack is in (`forge team ticket <id>`).
async function ticketRepository(ctx: Context, host: LaptopHost, ticket: string): Promise<Repository> {
  const r = await remoteExec(ctx, host, ["forge-host", "team", "repositories"]);
  let list: Repository[] = [];
  try {
    const v = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "") as { repositories?: { name?: unknown; repo?: unknown }[] };
    list = (v.repositories ?? []).filter((x): x is Repository => typeof x.name === "string" && typeof x.repo === "string");
  } catch {}
  if (r.code !== 0 || list.length === 0) {
    throw new ForgeError(`forge team repositories failed on ${host.name}: ${printable(r.stderr.trim()) || `exit code ${r.code}`}`);
  }
  if (list.length === 1) return list[0]!;
  const t = await remoteExec(ctx, host, ["forge-host", "team", "ticket", ticket]);
  let name: unknown;
  try {
    name = (JSON.parse(t.stdout) as { stacks?: { repository?: unknown }[] }).stacks?.[0]?.repository;
  } catch {}
  const found = list.find((x) => x.name === name);
  if (!found) throw new ForgeError(`${host.name} does not say which repository ${ticket} is in: ${printable(t.stderr.trim()) || "no stack yet"}`);
  return found;
}

// The host and the working clone of a ticket's repository (first install,
// decision 62): the clone configured on this machine, whatever the current
// directory; the note that says which goes to stderr.
export async function ticketClone(
  ctx: Context, ticket: string, opts: { host?: string; cwd?: string } = {},
): Promise<{ host: LaptopHost; root: string }> {
  const cwd = opts.cwd ?? process.cwd();
  let host: LaptopHost | undefined;
  if (opts.host === undefined) {
    // A host the current clone's forge remotes name, as fetchAgents does.
    const here = await openClone(ctx, cwd).catch((e) => {
      if (e instanceof ForgeError) return null;
      throw e;
    });
    if (here !== null) {
      const aliases = await forgeRemoteAliases(ctx, here.root);
      host = loadHosts().find((h) => aliases.includes(h.name));
    }
  }
  host ??= await selectHost(ctx, opts.host);
  const repository = await ticketRepository(ctx, host, ticket);
  const at = await workingClone(ctx, host, repository, cwd);
  if (at.note !== null) ctx.err(at.note);
  return { host, root: at.root };
}

export async function fetchAgents(ctx: Context, opts: { host?: string; cwd?: string } = {}): Promise<Fetched> {
  const at = await openClone(ctx, opts.cwd);
  const { root, ownerRepo } = at;
  // --host wins; else a host this clone's forge remotes already name, when
  // hosts.json still lists it; else the usual selection.
  const aliases = opts.host === undefined ? await forgeRemoteAliases(ctx, root) : [];
  const known = loadHosts().find((h) => aliases.includes(h.name));
  const host = known ?? (await selectHost(ctx, opts.host));

  const asked = await remoteExec(ctx, host, ["forge-host", "team", "for-repo", ownerRepo]);
  const team = asked.stdout.trim();
  if (asked.code !== 0 || team === "") {
    // Exit 1 and no output: the host answered, and its project does not hold this repository.
    if (asked.code === 1 && team === "") {
      // A project of one repository: that is the one origin should name.
      let only: string | null = null;
      try {
        const repos = Object.values((await request(ctx, host, "project.read", {}))?.project?.repositories ?? {});
        if (repos.length === 1 && typeof repos[0]?.repo === "string") only = repos[0].repo;
      } catch (e) {
        if (!(e instanceof ForgeError)) throw e;
      }
      throw new ForgeError(`${host.name} has no repository ${ownerRepo}: ${originRefusal(at, only)}`);
    }
    throw new ForgeError(`forge team for-repo ${ownerRepo} failed on ${host.name}: ${asked.stderr.trim() || `exit code ${asked.code}`}`);
  }
  if (!TEAM_NAME.test(team)) throw new ForgeError(`${host.name} answered a team name that is not one: ${printable(team)}`);
  const remote = teamRemote(team);

  const legacy = await legacyRemote(ctx, root, ownerRepo);
  if (legacy !== null) ctx.out(`Remote ${legacy} is a single-agent remote, no longer fetched: left in place.`);
  // A change to the developer's clone is said.
  const ensured = await ensureForgeRemote(ctx, root, team, host.name);
  // Ce qu'est le remote, pas son URL technique (#191).
  if (ensured === "added") ctx.out(`Added remote ${remote} (the agents' mirror of ${team} on ${host.name}) to this clone.`);
  if (ensured === "fixed") ctx.out(`Fixed remote ${remote} (the agents' mirror of ${team} on ${host.name}) in this clone.`);

  // git's output is captured: an SSH key's touch prompt would go unseen, so a
  // line says which fetch is waiting.
  ctx.out(`Fetching ${remote}…`);
  // The agent's tags never land in the clone: --no-tags on top of the remote's
  // tagOpt, and --no-prune-tags on top of its pruneTags, since the developer's
  // fetch.pruneTags turns a pruning fetch into one of refs/tags/* as well.
  await mustSucceed(`git fetch ${remote}`,
    ctx.exec(["git", "fetch", "--prune", "--no-tags", "--no-prune-tags", remote], { cwd: root }));
  ctx.out("Fetching origin…");
  // --prune: a branch merged and deleted on GitHub must disappear. Refspecs on
  // the command line replace the configured ones, so those are passed too; the
  // agent branches are added because a single-branch clone never fetches them.
  // --no-prune-tags: forge's own --prune never deletes the developer's tags.
  const configured = (await ctx.exec(["git", "config", "--get-all", "remote.origin.fetch"], { cwd: root })).stdout
    .split("\n").map((s) => s.trim()).filter(Boolean);
  await mustSucceed("git fetch origin",
    ctx.exec(["git", "fetch", "--prune", "--no-prune-tags", "origin", ...configured, AGENT_BRANCHES], { cwd: root }));

  const listed = await remoteExec(ctx, host, ["forge-host", "team", "task-base", team]);
  if (listed.code !== 0) {
    throw new ForgeError(`forge team task-base ${team} failed on ${host.name}: ${listed.stderr.trim() || `exit code ${listed.code}`}`);
  }
  const bases = new Map<string, string>();
  for (const line of listed.stdout.split("\n")) {
    const [task, base] = line.split("\t");
    if (task && base) bases.set(task, base.trim());
  }
  return { root, ownerRepo, team, remote, host, bases };
}

// The agent's tasks in the clone: the branches refs/remotes/<remote>/agent/*.
// The agent picks those names, and git takes C1 controls in a ref name (U+009B
// is the 8-bit CSI), so only names forge itself could have given are kept; the
// others are said once, filtered, and neither listed nor offered to ship.
export async function agentTasks(
  ctx: Context, git: (...args: string[]) => Promise<string>, remote: string,
): Promise<string[]> {
  const prefix = `refs/remotes/${remote}/agent/`;
  const all = (await git("for-each-ref", "--format=%(refname)", prefix)).split("\n").filter(Boolean)
    .map((r) => r.slice(prefix.length));
  for (const name of all.filter((n) => !isTaskName(n))) {
    ctx.out(`skipped an agent branch whose task name is not [A-Za-z0-9._-]: agent/${printable(name)}`);
  }
  return all.filter(isTaskName);
}

// `ticket`: fetch as always, then show that ticket's stack instead of every
// branch, with the one command that reads the whole ticket.
export async function cmdFetch(ctx: Context, opts: { host?: string; cwd?: string; ticket?: string; json?: boolean } = {}): Promise<number> {
  // --json (#240) : what the fetch says goes to stderr, stdout gets one line.
  if (opts.json === true) {
    if (opts.ticket === undefined) throw new ForgeError("forge fetch --json needs a ticket: forge fetch <ticket> --json");
    const quiet: Context = { ...ctx, exec: (a, o) => ctx.exec(a, o), attach: (a, o) => ctx.attach(a, o), out: (l) => ctx.err(l), err: (l) => ctx.err(l) };
    const at = await ticketClone(quiet, opts.ticket, opts);
    const fetched = await fetchAgents(quiet, { ...opts, host: at.host.name, cwd: at.root });
    const git = async (...args: string[]) =>
      (await mustSucceed(`git ${args[0]}`, ctx.exec(["git", ...args], { cwd: fetched.root }))).stdout;
    return showTicket(quiet, fetched.root, fetched.remote, fetched.host, fetched.team, opts.ticket, git, (line) => ctx.out(line));
  }
  // With a ticket, in its repository's working clone (decision 62); without one, here, as before.
  if (opts.ticket !== undefined) return (await fetchTicket(ctx, opts.ticket, opts)).code;
  const { root, remote, bases: recorded } = await fetchAgents(ctx, opts);
  const git = async (...args: string[]) =>
    (await mustSucceed(`git ${args[0]}`, ctx.exec(["git", ...args], { cwd: root }))).stdout;
  const names = async (prefix: string) =>
    (await git("for-each-ref", "--format=%(refname)", prefix)).split("\n").filter(Boolean).map((r) => r.slice(prefix.length));

  // A review by hand (git log -p origin/main..<remote>/agent/<task>, or
  // main..) uses short names, which git looks up in refs/tags/ first. And a
  // full name (refs/remotes/…) that does not exist yet, say origin/agent/<t>
  // before its first ship, falls back to refs/tags/<that name>.
  const shadowing = await git("for-each-ref", "--format=%(refname:strip=2)",
    "refs/tags/origin", `refs/tags/${remote}`, "refs/tags/main", "refs/tags/refs");
  for (const tag of shadowing.split("\n").filter(Boolean)) {
    // Not a name the clone's own tags would have: shown filtered, with no
    // command to paste.
    if (printable(tag) !== tag) {
      ctx.err(`WARNING: tag ${printable(tag)} hides the branch ${printable(tag)} in git commands: delete it with git tag -d, unless you made it (its name holds control characters)`);
      continue;
    }
    ctx.err(`WARNING: tag ${tag} hides the branch ${tag} in git commands: delete it (git tag -d ${tag}) unless you made it`);
  }

  const tasks = await agentTasks(ctx, git, remote);
  if (tasks.length === 0) ctx.out("no agent branches yet");
  // The base as ship reads it: a tag, a SHA or a branch gone from GitHub is main, assumed.
  const known = new Set(tasks);
  const github = new Set((await names("refs/remotes/origin/")).filter((b) => b !== "HEAD"));
  for (const task of tasks) {
    const head = agentRef(remote, task);
    const given = recorded.get(task);
    const base = resolveBase(given, known, (b) => github.has(b));
    const limit = limitRef(remote, base);
    const label = base.kind === "task" ? `agent/${base.task}`
      : !base.assumed ? `origin/${base.branch}`
      : given ? `main (assumed, started from ${given})` : "main (assumed)";
    // A base can vanish: a merged GitHub branch deleted, then pruned above.
    const baseGone = !(await refExists(ctx, root, limit));
    let line = baseGone
      ? `agent/${task}  base ${label} is gone`
      : `agent/${task}  ${commits(Number((await git("rev-list", "--count", head, `^${limit}`)).trim()))} on ${label}`;
    // Shipped = a patch-equivalent commit is already on origin/agent/<task>.
    const shipped = githubRef(`agent/${task}`);
    if (await refExists(ctx, root, shipped)) {
      const cherry = await git("cherry", shipped, head, ...(baseGone ? [] : [limit]));
      line += `, ${cherry.split("\n").filter((l) => l.startsWith("+")).length} not shipped`;
    }
    ctx.out(line);
  }
  return 0;
}

/** A ticket's stack fetched into its repository's working clone and shown (`forge fetch <ticket>`); what it was fetched into. */
export async function fetchTicket(ctx: Context, ticket: string, opts: { host?: string; cwd?: string } = {}): Promise<Fetched & { code: number }> {
  const at = await ticketClone(ctx, ticket, opts);
  const fetched = await fetchAgents(ctx, { ...opts, host: at.host.name, cwd: at.root });
  const git = async (...args: string[]) =>
    (await mustSucceed(`git ${args[0]}`, ctx.exec(["git", ...args], { cwd: fetched.root }))).stdout;
  return { ...fetched, code: await showTicket(ctx, fetched.root, fetched.remote, fetched.host, fetched.team, ticket, git) };
}

// The stack of a ticket, bottom first: each branch with its commits on the one
// below (the bottom: on the ticket's base), and what GitHub does not have yet.
async function showTicket(
  ctx: Context, root: string, remote: string, host: LaptopHost, repository: string, id: string,
  git: (...args: string[]) => Promise<string>,
  json?: (line: string) => void,
): Promise<number> {
  const t = await readTicket(ctx, host, id, repository);
  ctx.out(`${t.id}  ${printable(t.status)}  ${printable(t.title)}`);
  // T-23: a ticket that starts from another ticket's branch is read from that branch's top, not from the base.
  const from = await checkedStartsFrom(ctx, root, remote, host, repository, t, "base");
  const base = from === null ? githubRef(t.base.slice("origin/".length)) : agentRef(remote, from.branch.slice("agent/".length));
  let below: { ref: string; label: string } = { ref: base, label: from === null ? t.base : `${from.branch} (${from.ticket})` };
  for (const s of t.subtasks) {
    const task = s.branch.slice("agent/".length);
    const head = agentRef(remote, task);
    if (!(await refExists(ctx, root, head))) {
      ctx.out(`  ${s.branch}  not in the team mirror`);
      below = { ref: head, label: s.branch };
      continue;
    }
    const known = await refExists(ctx, root, below.ref);
    let line = known
      ? `  ${s.branch}  ${commits(Number((await git("rev-list", "--count", head, `^${below.ref}`)).trim()))} on ${below.label}`
      : `  ${s.branch}  ${below.label} is gone`;
    const shipped = githubRef(s.branch);
    if (await refExists(ctx, root, shipped)) {
      const cherry = await git("cherry", shipped, head, ...(known ? [below.ref] : []));
      line += `, ${cherry.split("\n").filter((l) => l.startsWith("+")).length} not shipped`;
    }
    ctx.out(line);
    below = { ref: head, label: s.branch };
  }
  if (t.unfinished.length > 0) ctx.out(`${t.id} is still moving: ${t.unfinished.join(", ")} not done`);
  // T-181.3: the QA's captures come to this machine with the ticket (the cache of the commands). One that does not come, or a host
  // that cannot read them, is said and stops nothing.
  const caps = await readTicketCaptures(ctx, host, id, commandCapturesCache(host));
  if (caps.state === "shown") {
    ctx.out(`QA captures: ${caps.items.length - caps.missing} of ${caps.items.length} in the cache of this machine${caps.missing > 0 ? `; ${caps.missing} did not come (run forge fetch ${id} again)` : ""}`);
  } else if (caps.state === "unread") {
    ctx.out(`QA captures: not read (${caps.why === "old-host" ? `${host.name} does not read them: forge update` : caps.why === "unreadable" ? "the host's list is not one this forge reads" : printable(caps.message ?? "the host did not answer")})`);
  }
  const top = t.subtasks.at(-1);
  const topRef = top === undefined ? null : agentRef(remote, top.branch.slice("agent/".length));
  if (topRef !== null) {
    printNextSteps(ctx, [{ todo: "review the stack", command: `git log -p ${base}..${topRef}`, canWait: true }],
      { json: json !== undefined });
  }
  if (json !== undefined) {
    // The two commits the review reads: the base's, and the top of the stack's;
    // null when the ref is not in this clone.
    const sha = async (ref: string | null) => ref !== null && (await refExists(ctx, root, ref)) ? (await git("rev-parse", "--verify", `${ref}^{commit}`)).trim() : null;
    json(JSON.stringify({ version: 1, ticket: t.id, clonePath: root, baseSha: await sha(base), headSha: await sha(topRef), unfinished: t.unfinished }));
  }
  return 0;
}
