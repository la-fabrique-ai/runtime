// forge ship <ticket>: in the developer's clone of the ticket's repository,
// re-sign the commits of the ticket's stack not yet on GitHub, push each branch
// bottom first (a branch the cascade rebased is rewritten under a lease), open
// or find one pull request per sub-task, link them as a GitHub stack, then
// tell the host the ticket is shipped (pr-review). Nothing is signed before
// every check and question has passed. Three times, in this order: every
// commit is signed, then every branch is pushed, then the pull requests are
// opened or updated and linked. A run again takes up where the last stopped:
// what is on GitHub is not signed or pushed again.
import { selectHost } from "../../services/host/state.ts";
import { pickTicketOr2 } from "../../ui/pick-ticket.ts";
import { ForgeError, mustSucceed, type Context } from "../../../../shared/src/system/context.ts";
import { fetchAgents, ticketClone } from "./fetch.ts";
import { checkedStartsFrom } from "../../services/git/starts-from.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { writeHeadBlocks, previewInput, type PreviewState } from "../../services/git/pr-stack.ts";
import { withoutHeadBlock } from "../../../../shared/src/safe-text/pr-stack-head.ts";
import { ensurePr, linkStack, mechanicalPrText, openPrText, prState, replacePrText, requireGh } from "../../services/git/pr.ts";
import { closePrsOfTicket } from "../../services/git/pr-close.ts";
import { cleanPrText, withAuthorLine, type PrText } from "../../services/git/pr-text.ts";
import { tourInputFor, tourLinks } from "../../services/git/pr-tour.ts";
import { withoutTourBlock } from "../../../../shared/src/safe-text/pr-tour-block.ts";
import { confirmTexts, type TextChoice, type TextItem } from "./ship-texts.ts";
import type { HeadPublication, TourPublication } from "../../services/git/pr.ts";
import { notVerifiedLines, type NotVerifiedReason } from "../../../../shared/src/ticket/ci-unverified.ts";
import { remoteExec } from "../../services/host/remote.ts";
import { findReplayConflict, pushSigned, ReplayStop, signStack, type SpecFile } from "../../services/git/replay.ts";
import { agentRef, githubRef, notShipped, planTask, prBaseFor, refExists, resolveRef, shippedRef, type Base, type TaskPlan } from "../../services/git/ship-plan.ts";
import { proveOwnCommits } from "../../services/git/own-signature.ts";
import { askHostTips, hostTipCapability, hostTipOnPushCapability, tellPushedTip, TIP_SHA } from "../../services/git/host-tips.ts";
import { readTicket, type TicketStack } from "../../services/host/stack.ts";
import { pairsOf } from "../../services/git/pairs.ts";
import { hostHas, readCapabilities } from "../../services/host/capability.ts";
import { prHeadCapability, readPrHead } from "../../services/git/pr-head.ts";
import { assemblePrTitle, ticketTopic } from "../../../../shared/src/safe-text/pr-title.ts";
import { alignCount } from "../../../../shared/src/ticket/aligned.ts";
import { printNextSteps } from "../../ui/next-steps.ts";
import { chooseCaptures, publishCaptures, type CapturesChoice } from "./ship-captures.ts";
import { withoutSection } from "../../services/captures/ship-captures.ts";

import { isSubtaskId, isTicketId } from "../../../../shared/src/ticket/model.ts";

const SAID_LINES = 20;
const SAID_WIDTH = 300;

const USAGE = "Usage: forge ship <ticket> [--host <name>]";
// The spec copied into the repository: the limit of the ticket base's files.
const SPEC_MAX = 1_048_576;

const commits = (n: number) => `${n} commit${n === 1 ? "" : "s"}`;

type Step = { plan: TaskPlan; merged: boolean; open?: string; subtask: TicketStack["subtasks"][number]; n: number };

// T-174: the branches the host does not hold as green on their current tip, and why, said before anything is asked. A message
// only: nothing is refused and nothing more is asked. A host that does not say (`t.ci` null) leaves this silent.
async function sayNotVerifiedAlone(ctx: Context, root: string, remote: string, t: TicketStack): Promise<void> {
  if (t.ci === null) return;
  const items: { branch: string; reason: NotVerifiedReason }[] = [];
  for (const s of t.subtasks) {
    const c = t.ci.find((x) => x.branch === s.branch);
    if (c === undefined) continue;
    if (c.state === "green") {
      const now = await resolveRef(ctx, root, agentRef(remote, s.branch.slice("agent/".length)));
      if (c.tip === null || now === null || c.tip !== now) items.push({ branch: s.branch, reason: "other-tip" });
    } else items.push({ branch: s.branch, reason: c.reason ?? (c.state === "red" ? "red" : "not-run") });
  }
  if (items.length === 0) return;
  ctx.out(`Not every branch of ${t.id} was checked alone by the repository's CI command (GitHub runs its CI on each pull request):`);
  for (const l of notVerifiedLines(items)) ctx.out(`  ${l}`);
}

// What is shipped is what the human saw (spec of the host preview, §6.3): the top of the stack, as the agents
// pushed it, against the last commit previewed. Another one, or none while the project can preview, asks; a no
// ships nothing.
async function confirmPreviewed(ctx: Context, root: string, remote: string, t: TicketStack): Promise<void> {
  const ref = (s: TicketStack["subtasks"][number]) => agentRef(remote, s.branch.slice("agent/".length));
  const top = await resolveRef(ctx, root, ref(t.subtasks.at(-1)!));
  if (top === null || (t.previewed === null && !t.launch)) return;
  let what: string;
  if (t.previewed === null) what = `${t.id} was never previewed (its top is ${top.slice(0, 12)})`;
  else if (top !== t.previewed) what = `what you ship is not what was previewed: ${t.previewed.slice(0, 12)} previewed, ${top.slice(0, 12)} now`;
  else {
    // The same top, and every branch below inside it: a lower branch that moved since is not what was seen.
    const moved: string[] = [];
    for (const s of t.subtasks.slice(0, -1)) {
      const r = await ctx.exec(["git", "merge-base", "--is-ancestor", ref(s), top], { cwd: root });
      if (r.code !== 0) moved.push(s.branch);
    }
    if (moved.length === 0) return;
    what = `${moved.join(", ")} moved since the preview of ${top.slice(0, 12)}`;
  }
  const yes = await ctx.prompt.pick(`${what}: ship it anyway?`, ["yes", "no"]);
  if (yes !== 1) throw new ForgeError(`nothing shipped: ${t.id} is not what was previewed, and shipping it was not confirmed`);
}

export async function cmdShip(
  ctx: Context, ticket: string | undefined, opts: { host?: string; cwd?: string; sign?: boolean; captures?: CapturesChoice } = {},
): Promise<number> {
  if (ticket !== undefined && isSubtaskId(ticket)) throw new ForgeError(`forge ship takes a ticket: forge ship ${ticket.slice(0, ticket.indexOf("."))}`);
  // Sans ticket : ceux qui attendent la revue de l'humain, proposés (décision 60).
  if (ticket === undefined) {
    const h = await selectHost(ctx, opts.host);
    const picked = await pickTicketOr2(ctx, h, { statuses: ["human-review"], verb: "ship", usage: USAGE });
    if (picked === null) return 2;
    ticket = picked;
    opts = { ...opts, host: h.name };
  }
  if (!isTicketId(ticket)) throw new ForgeError(USAGE);
  const sign = opts.sign ?? true;
  await requireGh(ctx, opts.cwd ?? process.cwd());
  const { root, ownerRepo, remote, team, host } = await fetchAgents(ctx, await (async () => {
    // In the ticket's working clone, whatever the current directory (decision 62).
    const at = await ticketClone(ctx, ticket, opts);
    return { host: at.host.name, cwd: at.root };
  })());
  const t = await readTicket(ctx, host, ticket, team);

  // T-146: a change open on the ticket holds it; nothing is signed, pushed or opened until the human has decided it.
  if (t.changing !== null) {
    throw new ForgeError(`${t.id} has a change open (${printable(t.changing.file)}, version ${t.changing.revision}): nothing shipped until you decide it`);
  }

  // 2. A stack that still moves is not shipped.
  // A ticket the replacement sent back to dev or qa, half delivered (the bottom merged, a branch never pushed), is shipped
  // too while what the review saw has not changed: the host reads that in the ticket (T-72). Otherwise it says what changed.
  if (!t.review.unchanged && ((t.status !== "human-review" && t.status !== "pr-review") || t.unfinished.length > 0)) {
    const moved = t.review.changed.length > 0 ? `; since the review: ${t.review.changed.map((c) => printable(c)).join("; ")}` : "";
    throw new ForgeError(`${t.id} is ${printable(t.status)}: its stack still moves, nothing shipped${moved}`);
  }
  if (t.subtasks.length === 0) throw new ForgeError(`${t.id} has no sub-task in ${team}: nothing shipped`);
  // T-56: what is shipped may be behind its base: forge left it where it was because what arrived does not touch it, or an
  // agent read it and found nothing to do. Said, with the reasons noted since the last QA; nothing is refused (GitHub
  // merges a pull request without a text conflict, and its CI tests the merged result).
  if (t.behind !== null && t.behind > 0) {
    ctx.out(`${t.id} is ${commits(t.behind)} behind ${printable(t.base)} since its last QA${t.nothingToDo.length === 0 ? "" : `; nothing to do was found for it (${t.nothingToDo.length}):`}`);
  } else if (t.nothingToDo.length > 0) {
    ctx.out(`Nothing to do was found for ${t.id} since its last QA (${t.nothingToDo.length}):`);
  }
  // The reasons are an agent's words: their number and length are bounded, and no control character reaches the terminal.
  for (const n of t.nothingToDo.slice(0, SAID_LINES)) ctx.out(`  ${printable(n.tip)}: ${printable(n.reason).slice(0, SAID_WIDTH)}`);
  if (t.nothingToDo.length > SAID_LINES) ctx.out(`  ... and ${t.nothingToDo.length - SAID_LINES} more`);
  // The bound of the QA loop (T-155): a last verdict that is a refusal ships only once the human accepted it with the gesture
  // `forge ticket <id> accept`, which names the defects, asks, and keeps who accepted on the ticket. There is no second way to
  // accept: this command asks nothing here. It applies to a ticket in human-review or pr-review (or a replaced one whose review
  // is unchanged, which carries an ok); an acceptance of an earlier verdict does not cover a later one.
  if (t.lastQa === "ko" && t.accepted === null) {
    // A host that does not answer hello is one without the gesture.
    const can = await readCapabilities(ctx, host).then((h) => hostHas(h, "ticket.accept"), () => false);
    throw new ForgeError(`nothing shipped: ${t.id}'s last QA is ko and nobody accepted it. ` +
      (can ? `Accept it with forge ticket ${t.id} accept (it names the defects and asks), or send it back to work` : `This host does not have the gesture that accepts it: forge update --host ${host.name}`));
  }
  for (const s of t.subtasks) {
    if (!(await refExists(ctx, root, agentRef(remote, s.branch.slice("agent/".length))))) {
      throw new ForgeError(`${s.branch} is not in the team mirror: nothing shipped (forge fetch ${t.id})`);
    }
  }
  await sayNotVerifiedAlone(ctx, root, remote, t);
  // T-23: a ticket that starts from another ticket's branch ships after it, whatever the order of the clicks.
  const from = await startingPoint(ctx, root, remote, ownerRepo, host, team, t);
  await confirmPreviewed(ctx, root, remote, t);
  // T-182: a branch on GitHub that this clone has no trace of delivering may have been delivered from another machine of the
  // human's: the host says which signed tip it was told, and the plan compares it with what GitHub holds.
  const hostTipOk = hostTipCapability(ctx, host);
  const hostTips = await askHostTips(ctx, host, await branchesWithoutTrace(ctx, root, t), hostTipOk);
  const spec = specFile(t);
  if (spec) await requireSpecPath(ctx, root, agentRef(remote, t.subtasks.at(-1)!.branch.slice("agent/".length)), spec);

  // 3. The plans, bottom first. A sub-task whose pull request is merged is
  // skipped, and the one above goes onto that pull request's base.
  const steps: Step[] = [];
  const total = t.subtasks.length;
  const urls = new Map<string, string>();
  let below: { prBase: string; merged: boolean; changes?: boolean } | undefined = from?.below;
  let base: Base = from?.base ?? { kind: "branch", branch: t.base.slice("origin/".length), assumed: false };
  for (const [i, s] of t.subtasks.entries()) {
    const task = s.branch.slice("agent/".length);
    const pr = await prState(ctx, root, ownerRepo, s.branch);
    const merged = pr.merged && pr.open === undefined;
    const top = i === t.subtasks.length - 1;
    if (merged && !top) {
      const left = await notShipped(ctx, root, remote, task, base, below);
      ctx.out(left ? `${s.branch}: merged, skipped (${commits(left)} not shipped)` : `${s.branch}: merged, skipped`);
      if (pr.mergedUrl) urls.set(s.id, pr.mergedUrl);
      below = { prBase: prBaseFor(base, below), merged: true };
      base = { kind: "task", task };
      continue;
    }
    const hostTip = hostTips.get(s.branch);
    const plan = await planTask(ctx, root, remote, task, base, below, {
      ...(top && spec ? { spec: { ticket: t.id, path: spec.path } } : {}), ...(hostTip !== undefined ? { hostTip } : {}),
    });
    if (merged && plan.commits.length > 0) await confirmNewPr(ctx, task, pr.mergedUrl!, plan.commits.length);
    if (merged && pr.mergedUrl) urls.set(s.id, pr.mergedUrl);
    steps.push({ plan, merged, subtask: s, n: i + 1, ...(pr.open ? { open: pr.open } : {}) });
    below = { prBase: plan.prBase, merged: false, changes: plan.commits.length > 0 || plan.rewrite };
    base = { kind: "task", task };
  }

  // 4. What will be signed and replaced, then the one question.
  const specCommit = spec !== null && !(await specThere(ctx, root, steps.at(-1)?.plan, spec));
  // Nothing is asked, signed or pushed for a replay known to conflict.
  const conflict = await findReplayConflict(ctx, root, steps.map((s) => s.plan));
  if (conflict) {
    const files = conflict.files.slice(0, 10).map((f) => printable(f)).join(", ");
    throw new ForgeError(`${conflict.branch}: replaying ${conflict.commit.slice(0, 7)} would conflict${files ? ` in ${files}` : ""}, ` +
      `so nothing was signed or pushed. ${await conflictAdvice(ctx, root, t.id, steps.map((s) => s.plan), conflict.branch)}`);
  }
  await confirmRewrites(ctx, root, steps.map((s) => s.plan));
  for (const { plan } of steps) {
    if (plan.proof === "host") ctx.out(`agent/${plan.task}: GitHub holds the previous delivery, kept by the host: replaced under that lease`);
  }
  // The proposed texts of the pull requests, shown before anything is signed.
  // T-244: the topic of the ticket's titles (the QA's, read only from a host that announces it; else the ticket's title cut).
  const head = await readPrHead(t, prHeadCapability(ctx, host));
  for (const why of head.refused) ctx.out(`the ${why}: the ticket's title is used for the topic instead`);
  const topic = head.topic ?? ticketTopic(t.title);
  const texts = await confirmTexts(ctx, await textItems(ctx, root, ownerRepo, t, steps, specCommit, topic, { ...(head.goal === undefined ? {} : { goal: head.goal }), urls }));
  // Said before the question: what is already on GitHub as the team's branch is not touched (spec T-74, point 4).
  for (const [i, { plan }] of steps.entries()) {
    if (plan.shipped && !plan.rewrite && plan.commits.length === 0 && !(specCommit && i === steps.length - 1)) {
      ctx.out(`agent/${plan.task}: already on GitHub, nothing to sign or push`);
    }
  }
  // T-181.3: what of the QA's captures would go to GitHub is said and asked before anything is signed or pushed; a no (or any doubt)
  // ships without them, and nothing is uploaded.
  const lastStep = steps.at(-1);
  const captureTargets = await chooseCaptures(ctx, {
    host, ticket: t.id, ownerRepo, root, choice: opts.captures,
    prs: new Map(steps.filter((s) => !s.merged).map((s) => [s.subtask.id, `agent/${s.plan.task}`])),
    top: lastStep !== undefined && !lastStep.merged ? `agent/${lastStep.plan.task}` : null,
  });
  await confirmSigning(ctx, root, steps.map((s) => s.plan), specCommit ? spec : null, sign);

  // 5. (a) every commit is signed in one run, and only then does anything leave the clone.
  const branches = t.subtasks.map((s) => s.branch);
  let tips: Awaited<ReturnType<typeof signStack>>;
  try {
    tips = await signStack(ctx, root, steps.map((s) => s.plan), { sign, ticket: { id: t.id, branches }, ...(spec ? { spec } : {}) });
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    // The signed commits stay in the clone's objects, not on any branch: a new run signs them again.
    const advice = e instanceof ReplayStop && e.kind === "conflict" ? ` ${await conflictAdvice(ctx, root, t.id, steps.map((s) => s.plan), e.branch)}` : "";
    throw new ForgeError(`${e.message}. Nothing was pushed: nothing is before the last signature. ` +
      `forge ship ${t.id} again signs everything again (what was signed is not kept).${advice}`);
  }
  // (b) every branch is pushed, bottom first, before any pull request is opened or updated: no pull
  // request is merged while the next branch is still on its way, and a stop here leaves no half-opened stack.
  const sentOut: string[] = [];
  // T-198.2: each branch's signed tip is told to the host as soon as the branch is on GitHub, whatever happens next.
  const tipOnPush = hostTipOnPushCapability(ctx, host);
  for (const [i, { plan }] of steps.entries()) {
    const tip = tips.get(`agent/${plan.task}`);
    if (tip === undefined) continue;
    try {
      await pushSigned(ctx, root, plan, tip, { ticket: { id: t.id } });
      await tellPushedTip(ctx, host, t.id, `agent/${plan.task}`, tip, tipOnPush);
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      if (e instanceof ReplayStop && e.kind === "after-push") {
        sentOut.push(`agent/${plan.task}`);
        await tellPushedTip(ctx, host, t.id, `agent/${plan.task}`, tip, tipOnPush);
      }
      const left = leftOver(steps, i, sentOut);
      // What was signed is not kept: the branches that did not leave are signed again, the ones that left are not.
      throw new ForgeError(`${e.message}. ${saidLeft(t.id, left)}${left.pushed.length > 0 ? " (the branches that did not leave are signed again; the pushed ones are not touched)" : ""}. No pull request was opened or updated`);
    }
    sentOut.push(`agent/${plan.task}`);
  }

  // (c) only now the pull requests, bottom first.
  // The links of the summary of the walkthrough (T-156) point at the published top, and only if its files are the tested ones.
  const topBranch = t.subtasks.at(-1)!.branch;
  const tourPaths = [...texts.values()].flatMap((c) => c?.tour?.input.steps.flatMap((x) => x.files) ?? []);
  const links = t.tour === null || tourPaths.length === 0 ? null
    : await tourLinks(ctx, root, t.tour.commit, tips.get(topBranch) ?? await resolveRef(ctx, root, githubRef(topBranch)), specCommit, tourPaths);
  const withPr: string[] = [];
  const prUrls = new Map<string, string>();
  for (const { plan, merged, subtask, open: openPr } of steps) {
    const branch = `agent/${plan.task}`;
    const pushed = tips.has(branch);
    const what = pushed ? (plan.rewrite ? "rewritten" : "pushed") : "nothing new";
    if (!pushed && merged) { ctx.out(`${branch}: nothing new, PR merged`); continue; }
    if (!pushed && !plan.shipped) { ctx.out(`${branch}: nothing to ship`); continue; }
    try {
      // The explicit refspec creates origin/agent/<t> even with a narrower
      // fetch refspec: the PR's description reads it.
      // --no-prune-tags: the developer's fetch.prune and fetch.pruneTags would
      // otherwise delete their own tags here.
      if (pushed) {
        ctx.out(`Fetching ${branch} from origin…`);
        await mustSucceed(`git fetch origin ${branch}`, ctx.exec(
          ["git", "fetch", "--no-prune-tags", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { cwd: root }));
      }
      const pr = await ensurePr(ctx, root, ownerRepo, branch, plan.prBase, texts.get(branch)?.text, texts.get(branch)?.by, tourOf(texts.get(branch), links), headOf(texts.get(branch)));
      // An open pull request whose text the human chose to replace.
      const chosen = texts.get(branch);
      // Only a pull request the human was shown as open: one opened since is not replaced unseen.
      if (!pr.created && chosen && openPr) await replacePrText(ctx, root, ownerRepo, pr.url, chosen.text, chosen.by, tourOf(chosen, links), headOf(chosen));
      urls.set(subtask.id, pr.url);
      prUrls.set(branch, pr.url);
      withPr.push(branch);
      ctx.out(`${branch}: ${what}, ${pr.created ? "created" : "existing"} PR ${pr.url}`);
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      const without = steps.filter((s) => !s.merged && (tips.has(`agent/${s.plan.task}`) || s.plan.shipped) && !withPr.includes(`agent/${s.plan.task}`)).map((s) => `agent/${s.plan.task}`);
      throw new ForgeError(`${e.message}. Every branch is on GitHub; ` +
        `pull requests: ${withPr.length > 0 ? withPr.join(", ") : "none yet"}${without.length > 0 ? `, still to open: ${without.join(", ")}` : ""}. ` +
        `forge ship ${t.id} again resumes there: nothing is signed or pushed again`);
    }
  }

  // T-181.3: the captures go now that every pull request has its text, in a section the program adds after the checks. A failure here
  // never stops the delivery: it is said, and the pull request stays open without the image.
  await publishCaptures(ctx, ownerRepo, captureTargets, prUrls);

  // T-245: every pull request of the ticket is open now: the head block is written into each, with the links the next ones did not
  // have when the first was opened. Only what is between the marks; a failure never stops the delivery.
  await writeHeadBlocks(ctx, root, ownerRepo, t, urls, { ...(head.goal === undefined ? {} : { goal: head.goal }), say: (l) => ctx.out(l) });

  // 6. The GitHub stack, when there are at least two open pull requests.
  const open = steps.filter((s) => !s.merged && urls.has(s.subtask.id)).map((s) => urls.get(s.subtask.id)!);
  if (open.length >= 2) {
    // The first open pull request's own base: the awaited ticket's branch while it is not merged.
    const linkBase = steps.find((s) => !s.merged && urls.has(s.subtask.id))?.plan.prBase ?? t.base.slice("origin/".length);
    const why = await linkStack(ctx, root, linkBase, open);
    ctx.out(why === null
      ? `The ${open.length} pull requests are linked as a stack on GitHub.`
      : `the pull requests are not linked as a stack: ${why}`);
  }

  // 7. The host marks the ticket shipped, with every pull request and, for each branch, which signed commit replaces
  // which commit of the team (the team then takes the signed commits back, once the host has checked every pair).
  const prs = t.subtasks.filter((s) => urls.has(s.id)).map((s) => ({ subtask: s.id, url: urls.get(s.id)! }));
  const alignments = await alignmentsOf(ctx, root, host, team, steps.filter((s) => !s.merged).map((s) => s.plan));
  // T-182: the signed tip each branch is at on GitHub after this run, so that another machine of the human's can deliver it again.
  const tipClaims = await hostTipOk() ? await shippedTipClaims(ctx, root, steps, tips) : [];
  const told = await remoteExec(ctx, host, ["forge-host", "team", "shipped", t.id], JSON.stringify(
    alignments.length > 0 || tipClaims.length > 0 ? { prs, ...(alignments.length > 0 ? { alignments } : {}), ...(tipClaims.length > 0 ? { tips: tipClaims } : {}) } : prs));
  if (told.code !== 0) {
    for (const p of prs) ctx.out(`  ${p.subtask}  ${p.url}`);
    ctx.err(`${t.id} was not marked shipped: ${printable(told.stderr.trim()) || `exit code ${told.code}`}.`);
    printNextSteps(ctx, [{
      todo: "mark the ticket shipped", command: `forge ship ${t.id} --host ${host.name}`,
      why: ["the pull requests are open, the host does not know it"], cost: "signs nothing new", canWait: true,
    }]);
    return 1;
  }
  ctx.out(`${t.id}: shipped, in pr-review. ${prs.length} pull request${prs.length === 1 ? "" : "s"}.`);
  // T-221: the pull requests of a cancelled sub-task have no object; closed here too, as a pass of forge sync would. Nothing here fails the delivery.
  try {
    await closePrsOfTicket(ctx, host, t.id, { root, ownerRepo, say: (l) => ctx.out(l) });
  } catch (e) {
    ctx.err(`${t.id}: pull requests without object not closed: ${printable(e instanceof Error ? e.message : String(e))}`);
  }
  return 0;
}

// The branches of the stack that are on GitHub and of which this clone has no trace of its own: the ones the host may know.
async function branchesWithoutTrace(ctx: Context, root: string, t: TicketStack): Promise<string[]> {
  const out: string[] = [];
  for (const s of t.subtasks) {
    const task = s.branch.slice("agent/".length);
    if ((await refExists(ctx, root, githubRef(s.branch))) && (await resolveRef(ctx, root, shippedRef(task))) === null) out.push(s.branch);
  }
  return out;
}

// What the host is told this clone pushed: for each branch of this run, the signed tip it pushed; for a branch with nothing new,
// this clone's own trace when GitHub still holds exactly it (a delivery from before the host kept it). Never a commit this
// clone did not push.
async function shippedTipClaims(
  ctx: Context, root: string, steps: Step[], tips: Map<string, string>,
): Promise<{ branch: string; tip: string }[]> {
  const out: { branch: string; tip: string }[] = [];
  for (const { plan, merged } of steps) {
    if (merged) continue;
    const branch = `agent/${plan.task}`;
    let tip = tips.get(branch);
    if (tip === undefined) {
      const own = await resolveRef(ctx, root, shippedRef(plan.task));
      if (own !== null && own === (await resolveRef(ctx, root, githubRef(branch)))) tip = own;
    }
    if (tip !== undefined && TIP_SHA.test(tip)) out.push({ branch, tip });
  }
  return out;
}

// The one-for-one list of each branch on GitHub, shown (how many commits, how many signed) and sent to the host
// only when it can check it (the capability `git.align`). A branch whose commits do not pair, or already are the
// team's, sends nothing: the team keeps its own commits and the comparison of changes stays the fallback.
async function alignmentsOf(
  ctx: Context, root: string, host: Parameters<typeof readCapabilities>[1], repository: string, plans: TaskPlan[],
): Promise<{ repository: string; branch: string; pairs: [string, string][] }[]> {
  const out: { repository: string; branch: string; pairs: [string, string][] }[] = [];
  for (const plan of plans) {
    const found = await pairsOf(ctx, root, plan);
    if (found.kind === "unmatched") ctx.out(`${found.branch}: its commits do not pair one for one with GitHub's (${printable(found.why)}): the team keeps its own`);
    else if (found.kind === "pairs") out.push({ repository, branch: found.branch, pairs: found.pairs });
  }
  if (out.length === 0) return out;
  let can = false;
  try {
    can = hostHas(await readCapabilities(ctx, host), "git.align");
  } catch {
    // An host that does not answer hello is treated as one without the capability: the delivery is not held for it.
  }
  for (const a of out) ctx.out(`${a.branch}: ${alignCount(a)}${can ? ", the team takes them back" : ""}`);
  if (!can) {
    ctx.out("the host cannot take the signed commits back yet (forge update): the team keeps its own commits");
    return [];
  }
  return out;
}

// What to say after a stop, from leftOver: what left, what did not (nothing
// is written for an empty list), and that running again takes up there.
export function saidLeft(ticket: string, left: { pushed: string[]; notPushed: string[] }): string {
  if (left.pushed.length === 0) return "Nothing was pushed";
  return [`Pushed: ${left.pushed.join(", ")}.`, left.notPushed.length > 0 ? `Not pushed: ${left.notPushed.join(", ")}.` : "",
    `forge ship ${ticket} again resumes there`].filter(Boolean).join(" ");
}

// What to do after a replay that conflicts. The commits GitHub's branch has
// that the team's does not (someone else's) are never replaced: restacking
// the team's branches does not take them away, so that advice is not given.
async function conflictAdvice(ctx: Context, root: string, ticket: string, plans: TaskPlan[], branch: string): Promise<string> {
  // The branch that conflicts, or the one below it that it is replayed onto.
  const own = plans.find((p) => `agent/${p.task}` === branch);
  let plan: TaskPlan | undefined;
  let foreign = 0;
  for (const p of [own, plans.find((q) => `agent/${q.task}` === own?.prBase)]) {
    if (!p?.shipped) continue;
    foreign = await foreignOnGithub(ctx, root, p);
    if (foreign > 0) { plan = p; break; }
  }
  if (plan && foreign > 0) {
    return `GitHub's agent/${plan.task} holds ${commits(foreign)} that are not the team's, and forge ship never replaces them: ` +
      `see them with git log ${githubRef(`agent/${plan.task}`).replace("refs/remotes/", "")}, ` +
      `ship from the machine that shipped it before, or have what they change taken into the team's branch (a fix on the sub-task) ` +
      `(removing the branch from GitHub would close its pull request), then forge fetch ${ticket} and forge ship ${ticket} again`;
  }
  return `The team's stack does not sit on GitHub's: ask for ${ticket} to be restacked ` +
    `(the orchestrator replaces its branches, not you), then forge fetch ${ticket} and forge ship ${ticket} again`;
}

// How many commits of GitHub's branch have no patch-equivalent in the team's.
async function foreignOnGithub(ctx: Context, root: string, plan: TaskPlan): Promise<number> {
  const r = await ctx.exec(["git", "cherry", plan.tip, githubRef(`agent/${plan.task}`), plan.limit], { cwd: root });
  return r.code === 0 ? r.stdout.split("\n").filter((l) => l.startsWith("+ ")).length : 0;
}

// After a push stopped at steps[i] (or after it, for the branch that stopped): what already went to GitHub in this run and what did not. Running
// the command again takes up from the branch that did not leave.
export function leftOver(steps: { plan: TaskPlan }[], i: number, sentOut: string[]): { pushed: string[]; notPushed: string[] } {
  const notPushed = steps.slice(i).map((s) => `agent/${s.plan.task}`)
    .filter((b, k) => !sentOut.includes(b) && (steps[i + k].plan.commits.length > 0 || steps[i + k].plan.rewrite));
  return { pushed: [...sentOut], notPushed };
}

// The summary of the walkthrough of a chosen text, with what its links may point at; undefined: none.
function tourOf(c: ReturnType<Map<string, TextChoice>["get"]>, links: Awaited<ReturnType<typeof tourLinks>>): TourPublication | undefined {
  return c?.tour === undefined ? undefined : { input: c.tour.input, shown: c.tour.shown, links };
}

// The head block of the stack of a chosen text, as it was shown; undefined: none.
function headOf(c: ReturnType<Map<string, TextChoice>["get"]>): HeadPublication | undefined {
  return c?.head === undefined ? undefined : { input: c.head.input, shown: c.head.shown };
}

// The pull requests that have a text to show: a new one (the proposal, or the
// mechanical text when there is none), or an
// open one whose text on GitHub is not the proposal. An open pull request
// without a proposal keeps what GitHub has. Nothing is created unseen.
export async function textItems(
  ctx: Context, root: string, ownerRepo: string, t: TicketStack, steps: Step[], specCommit: boolean, topic: string,
  // T-245: the goal of the ticket (the QA's, checked) and the addresses forge knows (this run's merged ones).
  headCtx: { goal?: string; urls?: ReadonlyMap<string, string> } = {},
): Promise<TextItem[]> {
  const items: TextItem[] = [];
  for (const [i, step] of steps.entries()) {
    const { plan } = step;
    // T-244: the title of a ticket with several pull requests is assembled here: the ticket's topic, the step, the place. One pull
    // request keeps its title. The place counts the ticket's pull requests (cancelled left out, merged counted): `total`.
    const assemble = (x: PrText): PrText => t.subtasks.length < 2 || topic === "" ? x
      : { title: assemblePrTitle({ stepTitle: x.title, topic, n: step.n, total: t.subtasks.length }), body: x.body };
    const given = t.proposals.find((p) => p.subtask === step.subtask.id);
    const proposal = given === undefined ? undefined : assemble(given);
    const branch = `agent/${plan.task}`;
    const about = { ticket: t.id, n: step.n, total: t.subtasks.length, text: step.subtask.title, carries: step.subtask.carries };
    const mechanical = async () => assemble(await mechanicalPrText(ctx, root, branch, plan.limit, plan.tip, about));
    const tour = tourInputFor(t.tour, t.id, ownerRepo, step.subtask.id) ?? undefined;
    // The list as it is known now: the open and merged ones with their address, the others "to open" without one.
    const states: PreviewState[] = t.subtasks.map((s, k) => {
      const st = steps.find((x) => x.subtask.id === s.id);
      // Each line of the list carries its own place, not the place of the pull request that is read.
      const title = t.subtasks.length < 2 || topic === "" ? s.title : assemblePrTitle({ stepTitle: s.title, topic, n: k + 1, total: t.subtasks.length });
      const url = st?.open ?? headCtx.urls?.get(s.id) ?? s.pr;
      if (st === undefined) return { subtask: s.id, state: "merged", url: url ?? null, title };
      if (st.open !== undefined) return { subtask: s.id, state: "open", url: st.open, title };
      return st.merged ? { subtask: s.id, state: "merged", url: url ?? null, title } : { subtask: s.id, state: "to-open", url: null, title };
    });
    const headInput = previewInput(t, ownerRepo, headCtx.goal, states, step.subtask.id);
    const base = { branch, n: step.n, total: t.subtasks.length, proposal, mechanical, ...(tour ? { tour } : {}), ...(headInput ? { head: headInput } : {}) };
    if (step.open) {
      // Without a proposal an open pull request keeps the text GitHub has.
      if (!proposal) continue;
      const text = await openPrText(ctx, root, ownerRepo, step.open);
      // What GitHub holds is the text that was published, author line included: the proposal is compared as it would be published.
      // The proposal is the assembled text: an open pull request whose text (title included) differs is only asked about, never rewritten unasked,
      // and `Keep the text on GitHub` leaves a title the human changed. The place of an open title is kept up to date by T-245, not here.
      const a = cleanPrText({ title: text.title, body: withoutHeadBlock(withoutSection(withoutTourBlock(text.body))) }), b = withAuthorLine(cleanPrText(proposal));
      if (a.title !== b.title || a.body !== b.body) items.push({ ...base, open: { url: step.open, text } });
    } else if (plan.commits.length > 0 || plan.rewrite || plan.shipped || (specCommit && i === steps.length - 1)) {
      items.push(base);
    }
  }
  return items;
}

// Where a ticket that starts from another ticket's branch begins (T-23): nothing is signed or pushed
// before the ticket it waits for is shipped (pr-review, or done). Its first pull request aims at that
// ticket's top branch while it is not merged, then at the repository's base, as a merged sub-task does.
async function startingPoint(
  ctx: Context, root: string, remote: string, ownerRepo: string, host: Parameters<typeof readTicket>[1], team: string, t: TicketStack,
): Promise<{ base: Base; below?: { prBase: string; merged: boolean } } | null> {
  // Only when the ticket stands on that branch, as this clone sees it (the host's reading says "merged" too).
  const from = await checkedStartsFrom(ctx, root, remote, host, team, t, "refuse");
  if (from === null) return null;
  const { ticket, branch, stack: waited } = from;
  if (waited.status === "cancelled") {
    throw new ForgeError(`${t.id} starts from ${ticket}'s branch (${branch}), and ${ticket} is cancelled: ${t.id} waits for your answer (start from ${t.base}, wait for another ticket, or cancel), nothing shipped`);
  }
  if (waited.status !== "pr-review" && waited.status !== "done") {
    throw new ForgeError(`${t.id} starts from ${ticket}'s branch (${branch}), and ${ticket} is ${printable(waited.status)}, not shipped: ` +
      `ship ${ticket} first, nothing shipped`);
  }
  const base: Base = { kind: "task", task: branch.slice("agent/".length) };
  const pr = await prState(ctx, root, ownerRepo, branch);
  const merged = waited.status === "done" || (pr.merged && pr.open === undefined);
  if (!merged && pr.open === undefined && pr.closedUrl !== undefined) {
    throw new ForgeError(`${ticket}'s pull request for ${branch} was closed without being merged (${printable(pr.closedUrl)}): ${t.id} stands on a branch that will not land, and nothing in forge moves a started ticket off it (undepend is refused once a ticket is started); reopen the pull request, or cancel ${t.id} and create it again on ${t.base}, nothing shipped`);
  }
  // Said before anything is signed: the commits of the awaited ticket are never this ship's, however it was merged.
  ctx.out(`${t.id} starts from ${ticket}'s ${branch}${merged ? ", merged" : ""}: only ${t.id}'s own commits are signed and pushed, not ${ticket}'s.`);
  if (merged) return { base, below: { prBase: t.base.slice("origin/".length), merged: true } };
  // Not merged: the awaited ticket's branch is the PR base, and `below` says so, so that a re-ship checks the
  // branch it stands on is still under the ticket's own (a rewrite of the awaited ticket is seen, not skipped).
  if (!(await refExists(ctx, root, githubRef(branch)))) {
    throw new ForgeError(`${branch} (the top of ${ticket}) is not in your clone's refs of origin: run forge fetch ${ticket}, nothing shipped`);
  }
  return { base, below: { prBase: branch, merged: false } };
}

// The spec file of a ticket whose repository has a specDir: the spec, then its
// answers under `## Answers`. null: no copy.
function specFile(t: TicketStack): SpecFile | null {
  if (t.specDir === null || t.spec === null) return null;
  const sep = t.spec.endsWith("\n") ? "" : "\n";
  const text = t.answers === null ? t.spec : `${t.spec}${sep}\n## Answers\n\n${t.answers}`;
  if (Buffer.byteLength(text, "utf8") > SPEC_MAX) {
    throw new ForgeError(`${t.id}'s spec is longer than ${SPEC_MAX} bytes: nothing shipped`);
  }
  return { ticket: t.id, path: `${t.specDir}/${t.id}.md`, text };
}

// Before anything is signed: no folder of the spec's path is a file of the
// top branch's tree.
async function requireSpecPath(ctx: Context, root: string, tip: string, spec: SpecFile): Promise<void> {
  const parts = spec.path.split("/");
  for (let i = 1; i < parts.length; i++) {
    const rel = parts.slice(0, i).join("/");
    const r = await ctx.exec(["git", "cat-file", "-t", `${tip}:${rel}`], { cwd: root });
    if (r.code === 0 && r.stdout.trim() !== "tree") {
      throw new ForgeError(`${rel} is a file in the top branch's tree: the spec cannot go to ${spec.path}, nothing shipped`);
    }
  }
}

// The spec already holds that text where the top branch goes, so no commit.
async function specThere(ctx: Context, root: string, plan: TaskPlan | undefined, spec: SpecFile): Promise<boolean> {
  if (!plan || plan.rewrite || !plan.shipped) return false;
  const r = await ctx.exec(["git", "cat-file", "blob", `${plan.onto}:${spec.path}`], { cwd: root });
  return r.code === 0 && r.stdout === spec.text;
}

// A rewrite without a lease (another clone shipped it, or someone pushed on
// GitHub): a commit GitHub's branch holds that this clone did not push is never
// replaced, whatever the answer would be (decision of the human). It may be the
// team's own, shipped by another clone: with no record of the last ship, forge
// cannot tell, so it refuses and names it. Nothing is signed or pushed: the
// commits are named and what to do is said. No such commit: the lease is
// what GitHub has now.
async function confirmRewrites(ctx: Context, root: string, plans: TaskPlan[]): Promise<void> {
  // T-198.2: the commits of GitHub that this clone has no trace of may be this machine's own: only a valid signature of its
  // key shows it, and only when no trace and no tip of the host decided (`traceless`). Every branch is judged before anything
  // is asked: one commit without proof refuses the whole ship, as before.
  const own: { plan: TaskPlan; by: string }[] = [];
  for (const plan of plans) {
    if (!plan.rewrite || plan.lease !== null) continue;
    const branch = `agent/${plan.task}`;
    if (plan.foreign.length > 0) {
      const proof = plan.traceless ? await proveOwnCommits(ctx, root, plan.foreign) : null;
      if (proof?.proved) { own.push({ plan, by: proof.by }); continue; }
      const log = await mustSucceed("git log", ctx.exec(["git", "log", "--no-walk=unsorted", "--format=%h %an %s", ...plan.foreign], { cwd: root }));
      ctx.out(`GitHub's ${branch} has ${commits(plan.foreign.length)} that ${plan.foreign.length === 1 ? "is" : "are"} not the team's, and this ship would replace ${plan.foreign.length === 1 ? "it" : "them"}:`);
      for (const line of log.stdout.split("\n").filter(Boolean)) ctx.out(`  ${printable(line)}`);
      if (proof && !proof.proved) {
        const named = proof.unproven.length === plan.foreign.length ? "none of them" : `${commits(proof.unproven.length)} of them`;
        ctx.out(`No proof that they are yours: ${named} could be shown to carry a valid signature of this machine's key (${proof.reason}).`);
      }
      throw new ForgeError(`nothing shipped: GitHub's ${branch} holds ${commits(plan.foreign.length)} of someone else, and forge never replaces them. ` +
        `If this ticket was shipped before, ship it again from the machine that shipped it. Otherwise have them in the sub-task's branch ` +
        `(forge fix, then forge fetch), then run forge ship again. Removing ${branch} from GitHub would also close its pull request`);
    }
    plan.lease = await resolveRef(ctx, root, githubRef(branch));
  }
  if (own.length === 0) return;
  for (const { plan, by } of own) {
    const branch = `agent/${plan.task}`;
    const log = await mustSucceed("git log", ctx.exec(["git", "log", "--no-walk=unsorted", "--format=%h %an %s", ...plan.foreign], { cwd: root }));
    ctx.out(`GitHub's ${branch} has ${commits(plan.foreign.length)} that this clone has no record of delivering, and that ${plan.foreign.length === 1 ? "is" : "are"} yours (${by}):`);
    for (const line of log.stdout.split("\n").filter(Boolean)) ctx.out(`  ${printable(line)}`);
  }
  // The answer is no unless it is a yes (the question opens on no); no terminal: no answer, nothing replaced.
  const n = own.reduce((k, o) => k + o.plan.foreign.length, 0);
  if ((await ctx.prompt.pick(`Replace ${commits(n)} of yours on GitHub with this ship's signed commits?`, ["no", "yes"], 1)) !== 2) {
    throw new ForgeError("nothing shipped: replacing your own commits on GitHub was not confirmed");
  }
  // The push keeps its lease: the value GitHub has now, read here; if it moves before the push, nothing is overwritten.
  for (const { plan } of own) plan.lease = await resolveRef(ctx, root, githubRef(`agent/${plan.task}`));
}

// Every commit about to be signed is listed, per branch and oldest first, a
// rewritten branch marked, the spec on its own line, then one question for the
// whole stack. Nothing to sign: no question. No terminal to ask: nothing is
// signed. The subjects are the agent's: printed without control characters, so
// an escape sequence cannot erase a line of the list. The question carries the
// count, which no subject can change.
async function confirmSigning(ctx: Context, root: string, plans: TaskPlan[], spec: SpecFile | null, sign: boolean): Promise<void> {
  const signing = plans.filter((plan) => plan.commits.length > 0 || plan.rewrite);
  const total = signing.reduce((n, plan) => n + plan.commits.length, 0) + (spec ? 1 : 0);
  if (total === 0) {
    ctx.out("Nothing new to sign.");
    return;
  }
  for (const plan of signing) {
    ctx.out(`agent/${plan.task}${plan.rewrite ? " (rewritten)" : ""}:`);
    if (plan.commits.length === 0) continue;
    // Full SHAs: git takes them as object names, never as ref names. A
    // subject never holds a newline: one line per commit.
    const log = await mustSucceed("git log",
      ctx.exec(["git", "log", "--no-walk=unsorted", "--format=%h %s", ...plan.commits], { cwd: root }));
    for (const line of log.stdout.split("\n").filter(Boolean)) ctx.out(`  ${printable(line)}`);
  }
  if (spec) ctx.out(`  the spec, as ${spec.path}`);
  // pick numbers its answers from 1.
  if ((await ctx.prompt.pick(`Sign and push ${commits(total)}?`, ["yes", "no"])) !== 1) {
    throw new ForgeError("nothing shipped: signing was not confirmed");
  }
  // Said before the first signature: the key is asked once per commit, in one run.
  if (sign) ctx.out(`Signing ${commits(total)} now: touch your key when it asks. Nothing is pushed before the last one is signed.`);
}

async function confirmNewPr(ctx: Context, task: string, url: string, n: number): Promise<void> {
  const yes = await ctx.prompt.pick(`agent/${task}'s PR ${url} is merged: push ${commits(n)} as a new PR?`, ["yes", "no"]);
  if (yes !== 1) throw new ForgeError(`nothing shipped: agent/${task}'s PR is merged, and a new one was not confirmed`);
}
