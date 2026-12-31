// What the screen shows, from what the runtime says. The runtime holds the
// state: its Pilot writes the spec and the split, its orchestrator hands each
// sub-task to an executor, its QA tests the stack. Nothing is invented here;
// what the runtime does not say yet stays empty.
import { machineName } from "../../src/services/herdr/machines.ts";
import { CONSOLIDATION_BLOCKS } from "../../../shared/src/ticket/subjects.ts";
import { replacementOf } from "../../../shared/src/ticket/replacement.ts";
import { INVISIBLE, stripHidden } from "../../../shared/src/safe-text/title.ts";
import { threadText } from "../../../shared/src/safe-text/thread-text.ts";
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import { marksOf, subtaskLinesOf } from "./subtask-lines.ts";
import { qaFolderOf } from "./qa-folder.ts";
import { stageFieldsOk, type NotebookReply } from "../../src/services/host/reading.ts";
import { verdictsOf } from "../../../shared/src/ticket/verdicts.ts";
import { isBriefPath } from "../../../shared/src/ticket/brief-links.ts";
import { isCommentId, isSubtaskId, OPTION_NAMES } from "../../../shared/src/ticket/model.ts";
import { changeLine } from "../../../shared/src/ticket/preparation.ts";
import { fateOf, itemFateLine, summaryLines } from "../../../shared/src/ticket/plan-summary.ts";
import { planView } from "../../src/services/host/plan-view.ts";
import type { CancellableSubtask, Development, LastVersion, PlanChange, TicketGestures, VersionApproval, IssueSummary, TicketOption, NotebookConsolidationView, NotebookEntryView, NotebookSetAsideView, NotebookSubjectView, MissionDetail, Plan, RoundView, PreparedFile, QaRun, Question, Request, Spec, Stage, Results, TicketRun, TicketStep } from "./contract.ts";
import type { Member, Subtask, TicketLine, TicketWhole } from "./forge.ts";
import { replacementsOf } from "../../../shared/src/ticket/replacement.ts";
import type { PrLine } from "../../src/services/git/sync-notes.ts";

const STATUS: Record<string, string> = {
  todo: "À faire", spec: "Préparation", dev: "Développement", qa: "Test",
  "human-review": "À relire", "pr-review": "PR à fusionner", done: "Terminé", cancelled: "Annulé",
};
const STAGE: Record<string, Stage> = { spec: "prepare", dev: "develop", qa: "test", "human-review": "validate", "pr-review": "validate", done: "validate" };

// The stage of the host's own word (T-131) in the screen's four; a word it does not know (a newer host) gives none, and the local calculation stands.
const HOST_STAGE: Record<string, Stage> = {
  need: "prepare", spec: "prepare", plan: "prepare", ready: "prepare", development: "develop", qa: "test", review: "validate", "pull-request": "validate", done: "validate",
};
// The reasons of the state "you" that are an `awaits` word: the screen's `waits` is that word. The others (a review refused, a problem, a Pilot that gave up) are not one.
const NOT_AWAITS = new Set(["refused-review", "problem", "pilot-silent", "pilot-stuck"]);

/** What the host says of the stage and the state, kept only when its form is the one forge checks (the console does not go through `reading.ts`): else, as if it said nothing. */
export function hostStageOf(line: { stage?: unknown; state?: unknown; stateReason?: unknown; stateSince?: unknown }): Pick<IssueSummary, "ticketStage" | "ticketState" | "stateReason" | "stateSince"> {
  if (!stageFieldsOk(line)) return {};
  const { stage, state, stateReason, stateSince } = line as { stage?: string; state?: string | null; stateReason?: { code: string; id?: string } | null; stateSince?: string | null };
  return {
    ...(typeof stage === "string" ? { ticketStage: stage } : {}), ...(typeof state === "string" ? { ticketState: state } : {}),
    ...(typeof state === "string" && stateReason ? { stateReason } : {}), ...(typeof stateSince === "string" ? { stateSince } : {}),
  };
}

/** `opened`: the operator handed the ticket to Pilot, and the runtime has not moved it out of `todo` yet. */
export function stageOf(status: string, opened = false): Stage | undefined {
  return STAGE[status] ?? (status === "todo" && opened ? "prepare" : undefined);
}

/** What a deposited review waits for (T-26), as the console says it. */
const CREATED_AFTER: Record<string, string> = {
  replacement: "le replacement", development: "le développement en cours", qa: "le délai de la QA",
  answer: "votre réponse", creation: "le prochain tour",
};

/** What waits for the human comes first, in the order of docs/reading.md: held, then a question without an answer. */
function statusOf(line: Pick<TicketLine, "status"> & Partial<Pick<TicketLine, "held" | "waiting" | "retained" | "dependsOn" | "pendingFixes" | "pendingWait" | "refusedFixes" | "paused">>): string {
  if (line.held) return "Retenu : le test a échoué";
  if (line.waiting) return "Attend votre réponse";
  // Ready but held back by the tickets it waits for: not a ticket that waits for an executor.
  // Everything it waited for is done: only the repository mirror holds it (T-28.2), not another ticket.
  if (line.retained) return (line.dependsOn ?? []).every((x) => x.satisfied) ? "Retenu : le miroir du dépôt se met à jour" : "Retenu : attend d’autres tickets";
  // Une revue refusée reste visible jusqu'à ce qu'elle soit redéposée ou écartée (T-45).
  if (line.refusedFixes) return "Revue refusée : à redéposer ou à écarter";
  // Une mission qui attend derrière la pause d'un exécuteur (T-30) : rien n'avance, et le ticket le dit.
  if (line.paused?.length) return `Mission en pause : ${line.paused.map((x) => x.executor).join(", ")}`;
  // Les correctifs d'une revue déposés, pas encore créés (T-26).
  if (line.pendingFixes) return `Correctifs de la revue déposés, créés après ${CREATED_AFTER[line.pendingWait ?? ""] ?? "le premier moment sûr"}`;
  return STATUS[line.status] ?? line.status;
}

/**
 * What the ticket waits for from the human, by forge's own rule: held first, then its `awaits`. A host older than
 * `awaits` says it by what it does give: answers awaited, then the review and the merge of its status.
 */
export function waitsOf(line: Pick<TicketLine, "status"> & Partial<Pick<TicketLine, "held" | "waiting" | "awaits">>): string | undefined {
  if (line.held) return "held";
  // forge's precedence (`waitsFor`): a reason of the preparation or a newer word as it is; the answers, the review
  // and the merge are read from the answers awaited and the status, whatever `awaits` says of them.
  if (typeof line.awaits === "string" && line.awaits && !["answer", "review", "merge"].includes(line.awaits)) return line.awaits;
  if (line.waiting) return "answer";
  return line.status === "human-review" ? "review" : line.status === "pr-review" ? "merge" : undefined;
}

export function issueOf(line: Pick<TicketLine, "id" | "title" | "status" | "problems"> & Partial<Pick<TicketLine, "stage" | "state" | "stateReason" | "stateSince" | "priority" | "held" | "waiting" | "awaits" | "waitingSince" | "sprint" | "rank" | "working" | "subtasks" | "pilot" | "dependsOn" | "retained" | "pendingFixes" | "pendingWait" | "refusedFixes" | "startsFrom" | "paused" | "updatedAt" | "prs">>, opened = false): IssueSummary {
  const host = hostStageOf(line);
  const origin = briefsOf((line as { briefs?: unknown }).briefs);
  const sensitivity = sensitivityOf((line as { sensitivity?: unknown }).sensitivity);
  // The state "you" of the host, with its reason, says what the human waits for; an older host, or a state it does not give, leaves forge's own rule.
  const said = host.ticketState === "you" && host.stateReason && !NOT_AWAITS.has(host.stateReason.code) ? host.stateReason.code : undefined;
  const waits = said ?? waitsOf(line);
  // The title is cleaned here, where it enters the screen data: the screen is installed as one file and imports nothing of the repo.
  return { key: line.id, title: stripHidden(line.title), status: statusOf(line), phase: line.status, missionStage: (host.ticketStage === undefined ? undefined : HOST_STAGE[host.ticketStage]) ?? stageOf(line.status, opened), ...host, problems: screenProblems(line.problems),
    // Who works on it and its sub-tasks, as forge says: absent from an older host.
    ...(Array.isArray(line.working) ? { working: line.working.map(({ subtask, executor, kind }) => ({ subtask, executor, kind })) } : {}),
    ...(line.subtasks ? { subtasks: { ready: line.subtasks.ready, inDev: line.subtasks.inDev, done: line.subtasks.done, cancelled: line.subtasks.cancelled } } : {}),
    ...(line.pilot ? { pilot: { state: line.pilot.state, on: line.pilot.on, since: line.pilot.since, ...(line.pilot.queued === true && line.pilot.rank !== undefined ? { queued: true as const, rank: line.pilot.rank } : {}) } } : {}),
    ...(line.sprint ? { sprint: { name: line.sprint.name, state: line.sprint.state } } : {}), ...(line.rank ? { rank: line.rank } : {}),
    ...(line.dependsOn?.length ? { dependsOn: line.dependsOn.map((x) => ({ key: x.id, status: STATUS[x.status] ?? x.status, satisfied: x.satisfied })), retained: line.retained === true, ...(line.startsFrom ? { startsFrom: line.startsFrom.ticket } : {}) } : {}),
    ...(typeof line.priority === "number" ? { priority: line.priority } : {}),
    ...(origin !== undefined ? { briefs: origin } : {}), ...((line as { screenUnseen?: unknown }).screenUnseen === true ? { screenUnseen: true as const } : {}), ...(sensitivity !== undefined ? { sensitivity } : {}),
    // What the host's list says of a ticket's age and pull requests, kept as the host gives it: a bad date is no date, a missing list no count.
    ...(typeof line.updatedAt === "string" && !Number.isNaN(Date.parse(line.updatedAt)) ? { updatedAt: line.updatedAt } : {}),
    ...(Array.isArray(line.prs) ? { pullRequests: line.prs.length } : {}),
    // forge's time is the one of its own `awaits`: kept only when that is the reason given here (a held ticket's is its verdict's).
    ...(waits ? { waits, ...(waits === said && host.stateSince ? { waitingSince: host.stateSince } : line.waitingSince && (waits === line.awaits || waits === "held") ? { waitingSince: line.waitingSince } : {}) } : {}) };
}

/** The brief files of a ticket, as `<set>/<file>` paths the host gave: only those of the closed form; undefined when the host does not say (not the same as none). */
export function briefsOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((path): path is string => typeof path === "string" && isBriefPath(path)).slice(0, 50);
}
/** The sensitivity in the host's own word, one line, bounded (a word of a newer host is kept as it is). */
export function sensitivityOf(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const word = stripHidden(value.replace(/\s+/g, " ")).trim().slice(0, 40);
  return word === "" ? undefined : word;
}

/**
 * A ticket in `pr-review` whose pull request forge sync saw merged into another branch than the base: GitHub says
 * merged, forge waits, and only this machine knows why. Said as a problem of the ticket, after the runtime's own.
 */
export function withElsewhere<T extends { status: string; problems?: TicketLine["problems"] }>(t: T, notes: PrLine[] | undefined): T {
  const elsewhere = notes?.filter((n) => n.state === "elsewhere") ?? [];
  if (t.status !== "pr-review" || !elsewhere.length) return t;
  const said = elsewhere.map(({ subtask, branch, mergedInto, base }) => ({
    text: `${subtask} : sa pull request a été fusionnée dans ${mergedInto.join(", ") || "une autre branche"}, pas dans ${base} : `
      + `son travail n'est pas dans ${base}. Ouvrez une pull request de ${branch} vers ${base}, puis fusionnez-la.`,
    retryAt: null,
  }));
  return { ...t, problems: [...(t.problems ?? []), ...said] };
}

function screenProblems(problems: TicketLine["problems"]) {
  return problems?.map(({ text, retryAt }) => ({ text, retryAt }));
}

/** A long text an agent wrote, for the screen (which cleans nothing): no control, bidi or invisible character; lines kept. */
export const agentText = (t: unknown): string => printableText(String(t ?? "")).replace(INVISIBLE, "");

/** A Markdown text as sections of passages: a heading opens a section, a blank line ends a passage. */
export function sections(text: string, source: string): Spec["sections"] {
  const out: Spec["sections"] = [];
  for (const block of agentText(text).split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean)) {
    const heading = /^#{1,6}\s+(.*)$/.exec(block.split("\n")[0]!);
    const body = heading ? block.split("\n").slice(1).join("\n").trim() : block;
    if (heading) out.push({ title: heading[1]!.trim(), passages: [] });
    if (!body) continue;
    if (!out.length) out.push({ title: "", passages: [] });
    out.at(-1)!.passages.push({ text: body, source });
  }
  return out;
}

function titleOf(text: string): { title: string; rest: string } {
  const lines = text.trim().split("\n");
  return { title: (lines[0] ?? "").replace(/^#{1,6}\s+/, "").trim(), rest: lines.slice(1).join("\n").trim() };
}

type LiveSubtask = Subtask & { status: Exclude<Subtask["status"], "cancelled"> };

function planOf(subtasks: LiveSubtask[]): Plan {
  const last = new Map<string, string>();
  return {
    found: [], testMinutes: 0, validationMinutes: 0, advice: "", team: ["claude"], launched: true,
    tickets: subtasks.map((subtask, index) => {
      const { title, rest } = subtask.title === undefined ? titleOf(subtask.text)
        : { title: subtask.title, rest: subtask.text };
      // A fix shares the position of what it fixes: it never stands between two sub-tasks of the stack.
      const fixes = subtask.kind === "fix" ? subtask.fixes ?? undefined : undefined;
      const before = subtask.kind === "fix" ? fixes : last.get(subtask.repository);
      if (subtask.kind === "implementation") last.set(subtask.repository, subtask.id);
      return {
        id: subtask.id, key: subtask.id, status: subtask.status, kind: subtask.kind, fixes,
        title: stripHidden(String(title ?? "")).replace(/\s+/g, " ").trim() || subtask.id, change: agentText(rest), how: "", covers: [],
        after: before ? [before] : [], minutes: 0, sensitive: false, parallel: { dev: 1, step: index + 1 },
        ...(subtask.repository ? { repository: subtask.repository } : {}),
        ...(subtask.kind === "implementation" && subtask.pr ? { pr: subtask.pr } : {}),
        ...(subtask.repairsMerged ? { repairsMerged: { repairs: stripHidden(subtask.repairsMerged.repairs).slice(0, 80), branch: stripHidden(subtask.repairsMerged.branch).slice(0, 200) } } : {}),
      };
    }),
  };
}

/**
 * When this machine first saw a sub-task in development, then done (the screen's local observations).
 * A sub-task handed back (`ready` again, a question or a rebase) loses its times; one taken again is no longer ended.
 */
export type Seen = Record<string, { startedAt?: string; endedAt?: string }>;

export function observe(seen: Seen, subtasks: Subtask[], now: string): Seen {
  const next: Seen = { ...seen };
  for (const { id, status } of subtasks) {
    if (status !== "in-dev" && status !== "done") {
      delete next[id];
      continue;
    }
    const at = { ...next[id] };
    at.startedAt ??= now;
    if (status === "done") at.endedAt ??= now;
    else delete at.endedAt;
    next[id] = at;
  }
  return next;
}

function runOf(subtask: LiveSubtask, seen: Seen, team: Member[]): TicketRun | undefined {
  const at = seen[subtask.id];
  if (!at?.startedAt) return undefined;
  const work: TicketStep = { kind: subtask.kind === "fix" ? "fix" : "build", tool: "claude", startedAt: at.startedAt, endedAt: at.endedAt };
  const url = subtask.kind === "implementation" ? subtask.pr : null;
  const number = Number(/\/pull\/([1-9][0-9]*)$/.exec(url ?? "")?.[1]);
  const executor = subtask.status === "in-dev"
    ? team.find((m) => m.kind === "executor" && m.mission?.subtask === subtask.id && m.mission.kind !== "qa")?.name
    : undefined;
  return { id: subtask.id, branch: subtask.branch ?? "", steps: [work], executor, ...(url && number ? { pr: { number, url } } : {}) };
}

// The last round of a held ticket (T-173): the host's reading, copied; its texts are agents', cleaned here (the screen cleans nothing)
// and bounded again, whatever the host did. "unread": a held ticket whose host sends no field. Nothing recomputed.
const ROUND_TEXT = 1_000, ROUND_DEFECTS = 30, ROUND_FIXES = 10, ROUND_EARLIER = 20;
const roundText = (t: unknown, max: number): string => printableText(String(t)).replace(INVISIBLE, "").replace(/\r\n?/g, "\n").trim().slice(0, max);
const roundOf = (r: NonNullable<TicketWhole["lastRound"]>["last"]): RoundView => ({
  event: r.event, commit: r.commit === null ? null : roundText(r.commit, 64), omitted: r.omitted + Math.max(0, r.defects.length - ROUND_DEFECTS),
  defects: r.defects.slice(0, ROUND_DEFECTS).map((d) => ({
    subtask: d.subtask === null ? null : roundText(d.subtask, 40), text: roundText(d.text, ROUND_TEXT),
    ...(d.security ? { security: true as const } : {}),
    ...(d.fixDelivered && d.fixDelivered.length > 0 ? { fixDelivered: d.fixDelivered.slice(0, ROUND_FIXES).map((id) => roundText(id, 40)) } : {}),
  })),
});
export function lastRoundOf(whole: Pick<TicketWhole, "lastRound">, held: boolean): MissionDetail["lastRound"] {
  if (!held) return undefined;
  if (whole.lastRound === undefined) return "unread";
  if (whole.lastRound === null) return undefined;
  return { last: roundOf(whole.lastRound.last), earlier: whole.lastRound.earlier.slice(0, ROUND_EARLIER).map(roundOf) };
}

function qaRunsOf({ ticket, comments, qa }: TicketWhole): QaRun[] {
  const reportIds = new Map<number, string | null>();
  for (const pass of qa ?? []) {
    if (Number.isSafeInteger(pass?.event) && pass.event >= 0 && (pass.reportId === null || isCommentId(pass.reportId))) {
      reportIds.set(pass.event, pass.reportId);
    }
  }
  const reports = new Map<string, string>();
  const runs = new Map<string, QaRun>();
  let lastReport: string | undefined;
  for (const comment of comments) {
    const { at, text } = comment;
    if (comment.kind === "qa-report") {
      lastReport = comment.id;
      reports.set(comment.id, agentText(text));
      runs.set(comment.id, { at, report: agentText(text) });
    } else if (comment.kind === "note") {
      const [decision] = verdictsOf([{
        ...comment, kind: "note", ticket: ticket.id, subtask: comment.subtask ?? null, gesture: null, by: null,
      }]);
      if (!decision) continue;
      // Older hosts omit reportId. An explicit null means this pass has no report.
      const published = reportIds.get(decision.event);
      const id = published === undefined ? lastReport : published;
      const run: QaRun = { at, verdict: decision.verdict, note: agentText(text) };
      if (id != null && reports.has(id)) {
        run.report = reports.get(id);
        runs.delete(id);
      }
      runs.set(comment.id, run);
      lastReport = undefined;
    }
  }
  return [...runs.values()];
}

// A question of the Pilot, as ticket.read gives it under `preparation.questions` (docs/reading.md).
const question = (q: NonNullable<TicketWhole["preparation"]>["questions"][number]): Question => ({
  id: q.id, text: agentText(q.text), context: agentText(q.context), proposals: q.recommended !== null ? [agentText(q.recommended)] : [], replies: [],
  ...(q.answer !== null ? { answer: agentText(q.answer) } : {}), revision: q.revision,
});
const request = (r: TicketWhole["requests"][number]): Request => ({
  id: r.id, from: "dev", ticketId: r.subtask!, text: agentText(r.text), context: "", choices: r.recommended ? [agentText(r.recommended)] : [],
  ...(r.answer !== null ? { answer: agentText(r.answer) } : {}),
});

type Preparation = NonNullable<TicketWhole["preparation"]>;

// The step a preparation is at, from its phase: what the human reads, or waits for, now.
const STEP: Record<string, NonNullable<MissionDetail["preparing"]>> = {
  interview: "questions", "spec-writing": "spec", "spec-review": "spec", splitting: "plan", "split-review": "plan",
};
const BUSY: Record<string, NonNullable<MissionDetail["pilotBusy"]>> = { questions: "questions", spec: "spec", split: "split" };

/** The change the human asked on a version, while the Pilot has not written the next one: the comment forge wrote. */
function changeAsked(comments: TicketWhole["comments"], file: PreparedFile, revision: number): string | undefined {
  const head = `${changeLine(file, revision)}\n`;
  const asked = comments.filter((c) => c.kind === "change-request" && c.text.startsWith(head)).at(-1);
  return asked === undefined ? undefined : agentText(asked.text.slice(head.length)).trim();
}

/** The last version of a file of the preparation: its number, approved or not, and the change asked on it. */
function versionOf(prep: Preparation, file: PreparedFile, comments: TicketWhole["comments"]) {
  const last = prep[file].revisions.at(-1);
  if (last === undefined) return undefined;
  const asked = last.approvedAt === null ? changeAsked(comments, file, last.revision) : undefined;
  return { version: last.revision, note: agentText(last.note), validated: last.approvedAt !== null, ...(asked !== undefined ? { changeAsked: asked } : {}),
    ...(last.depositedInReview === true ? { depositedInReview: true } : {}) };
}

/** The split under review as the plan of the screen: an item per sub-task to be, each after the one before it in its repository. */
function splitPlan(items: NonNullable<Preparation["split"]["items"]>, version: NonNullable<ReturnType<typeof versionOf>>): Plan {
  const last = new Map<string, string>();
  return {
    found: [], testMinutes: 0, validationMinutes: 0, advice: "", team: ["claude"], launched: false,
    version: version.version, validated: version.validated, ...(version.changeAsked !== undefined ? { changeAsked: version.changeAsked } : {}),
    ...(version.depositedInReview === true ? { depositedInReview: true, note: version.note } : {}),
    tickets: items.map((item, index) => {
      const id = String(index + 1);
      const before = last.get(item.repository);
      last.set(item.repository, id);
      return { id, title: stripHidden(String(item.title)).replace(/\s+/g, " ").trim(), change: agentText(item.text), how: "", covers: item.covers.map((c) => agentText(c)), after: before ? [before] : [], minutes: 0, sensitive: false,
        parallel: { dev: 1, step: index + 1 }, ...(item.repository ? { repository: item.repository } : {}) };
    }),
  };
}

/** What the host offers now on the preparation (`actions`): approve, or ask a change, of the spec or the split, at a version. */
function offersOf(actions: TicketWhole["actions"]): NonNullable<MissionDetail["offers"]> {
  const offers: NonNullable<MissionDetail["offers"]> = { approve: {}, change: {} };
  for (const action of actions ?? []) {
    if (action?.verb === "ticket.launch") offers.launch = true;
    const { file, revision } = (action?.params ?? {}) as { file?: unknown; revision?: unknown };
    if ((file !== "spec" && file !== "split") || !Number.isSafeInteger(revision) || (revision as number) < 1) continue;
    if (action.verb === "ticket.approve") offers.approve[file] = revision as number;
    if (action.verb === "ticket.request-change") offers.change[file] = revision as number;
  }
  return offers;
}

/** What the host offers on any ticket now (`actions`): pause, resume, comment. Only what it offers; the console tries no verb of its own. */
function ticketOffersOf(actions: TicketWhole["actions"]): NonNullable<MissionDetail["ticketOffers"]> {
  const offers: NonNullable<MissionDetail["ticketOffers"]> = {};
  for (const action of actions ?? []) {
    if (action?.verb === "ticket.pause") offers.pause = true;
    if (action?.verb === "ticket.resume") offers.resume = true;
    if (action?.verb === "ticket.comment") offers.comment = true;
    const subtask = (action?.params as { subtask?: unknown } | undefined)?.subtask;
    if (action?.verb === "ticket.cancel-subtask" && typeof subtask === "string") (offers.cancelSubtasks ??= []).push(subtask);
  }
  return offers;
}

/**
 * Every gesture the host lists in `actions` (T-171), as keys: nothing the host did not list, and a verb this screen does not know is ignored.
 * Numbers, ids and flags only: a sub-task's id is the host's, bounded to the form of an id. The screen draws the words.
 */
const SUBTASK_ID = /^[A-Za-z0-9._-]{1,40}$/;
const ids = (value: unknown): string[] | undefined => {
  if (typeof value !== "string") return undefined;
  const list = value.split(",").map((x) => x.trim()).filter((x) => SUBTASK_ID.test(x)).slice(0, 20);
  return list.length > 0 ? list : undefined;
};
export function gesturesOf(actions: TicketWhole["actions"]): TicketGestures {
  const out: TicketGestures = {};
  for (const action of actions ?? []) {
    const params = (action?.params ?? {}) as Record<string, unknown>;
    const { file, revision } = params;
    const versioned = (file === "spec" || file === "split") && Number.isSafeInteger(revision) && (revision as number) >= 1;
    switch (action?.verb) {
      case "ticket.approve": if (versioned) out.approve = { ...out.approve, [file as PreparedFile]: revision as number }; break;
      case "ticket.request-change": if (versioned) out.change = { ...out.change, [file as PreparedFile]: revision as number }; break;
      case "ticket.withdraw-change": out.withdrawChange = true; break;
      case "ticket.decide-brief": out.decideBrief = true; break;
      case "request.answer": out.answer = true; break;
      case "ticket.retry": out.retry = true; break;
      case "ticket.replace": out.replace = true; break;
      case "ticket.cancel": out.cancel = true; break;
      case "ticket.pause": out.pause = true; break;
      case "ticket.resume": out.resume = true; break;
      case "ticket.comment": out.comment = true; break;
      case "ticket.merged": out.merged = true; break;
      case "ticket.launch": out.launch = true; break;
      case "ticket.chain": if (typeof params.on === "boolean") out.chain = { on: params.on }; break;
      case "ticket.pass": if (typeof params.on === "boolean") out.pass = { on: params.on }; break;
      case "ticket.cancel-subtask": {
        const subtask = typeof params.subtask === "string" && SUBTASK_ID.test(params.subtask) ? params.subtask : undefined;
        if (subtask === undefined) break;
        const stacked = ids(params.stacked), partial = ids(params.partial);
        const one: CancellableSubtask = { subtask, ...(params.confirm === true ? { confirm: true as const } : {}), ...(stacked ? { stacked } : {}),
          ...(typeof params.pr === "string" && /^[0-9]{1,9}$/.test(params.pr) ? { pr: params.pr } : {}), ...(partial ? { partial } : {}) };
        out.cancelSubtasks = [...(out.cancelSubtasks ?? []), one];
        break;
      }
    }
  }
  return out;
}

/** How a version was approved, from the host's `approval`: its words are cleaned and bounded here; absent (not approved, an older host): nothing. */
function approvalOfLine(line: { approval?: { kind: string; by?: string | null; at?: string } | null } | undefined): VersionApproval | undefined {
  const a = line?.approval;
  if (a === undefined || a === null || (a.kind !== "gesture" && a.kind !== "automatic")) return undefined;
  const said = (text: unknown) => stripHidden(String(text ?? "").replace(/\s+/g, " ")).trim().slice(0, 80);
  return { kind: a.kind, by: typeof a.by === "string" ? said(a.by) : null, at: said(a.at) };
}
/** The last version of the spec and of the plan as the host numbers them; undefined for a file with no revision. */
function lastVersionsOf(prep: Preparation | null): MissionDetail["versions"] {
  if (prep === null) return undefined;
  const one = (file: "spec" | "split"): LastVersion | undefined => {
    const last = prep[file].revisions.at(-1);
    if (last === undefined) return undefined;
    const approval = approvalOfLine(last);
    return { version: last.revision, ...(approval !== undefined ? { approval } : {}), ...(typeof last.writtenAt === "string" && last.writtenAt !== "" ? { writtenAt: stripHidden(last.writtenAt).slice(0, 40) } : {}) };
  };
  const spec = one("spec"), plan = one("split");
  return spec === undefined && plan === undefined ? undefined : { ...(spec ? { spec } : {}), ...(plan ? { plan } : {}) };
}

// The thread: the words people put on the ticket (the human's comments and messages, a change asked, a note of a peer), not the
// QA's reports, the links or the orchestrator's own notes (those have a place of their own). Texts are data: cleaned here,
// as the screen cleans nothing, and bounded; the last THREAD_MAX are kept, so a comment just sent is always among them.
const THREAD_KINDS = new Set(["detail", "message", "change-request", "note"]);
const THREAD_MAX = 100;
function threadOf(comments: TicketWhole["comments"]): NonNullable<MissionDetail["comments"]> {
  return comments.filter((c) => THREAD_KINDS.has(c.kind) && !(c.kind === "note" && c.author === "orchestrator"))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || 0).slice(-THREAD_MAX)
    .map((c) => ({ id: String(c.id), author: stripHidden(String(c.author).replace(/\s+/g, " ")).trim().slice(0, 80), at: String(c.at).slice(0, 40),
      text: threadText(String(c.text)) }));
}

const approvalOfSplit = (whole: TicketWhole) => (whole.actions ?? []).find((a) => a?.verb === "ticket.approve" && (a.params as { file?: unknown })?.file === "split");
/** The host offers the approval of a version of the split now (before `hello` is asked for the capability). */
export const offersSplitApproval = (whole: TicketWhole): boolean => approvalOfSplit(whole) !== undefined;

/**
 * The pending version of the plan of a launched ticket that changes (T-164.2): the one `ticket.approve` is offered at, read
 * from the host's `actions`, with the sub-task and the fate of each item and the summary of what approving does. Only numbers,
 * identifiers and the words of shared/ come from the calculation; the titles are the Pilot's and are cleaned here. Undefined
 * when the host does not announce `ticket.plan-fates` (`capable`), or offers no approval of the split, or says no fate.
 */
export function planChangeOf(whole: TicketWhole, capable: boolean): PlanChange | undefined {
  if (!capable) return undefined;
  const offered = approvalOfSplit(whole);
  const revision = (offered?.params as { revision?: unknown } | undefined)?.revision;
  const last = whole.preparation?.split.revisions.at(-1);
  const items = whole.preparation?.split.items;
  if (offered === undefined || last === undefined || last.revision !== revision || last.approvedAt !== null || !items) return undefined;
  const view = planView(whole, items, true);
  if (!view.fates || view.summary === null) return undefined;
  return {
    version: last.revision,
    items: items.map((it) => {
      const code = fateOf(it, view.changeOpen);
      return {
        title: stripHidden(it.title).replace(/\s+/g, " ").trim().slice(0, 300), fate: itemFateLine("console", it, view.changeOpen) ?? "",
        ...(it.subtask !== undefined && isSubtaskId(it.subtask) ? { subtask: it.subtask } : {}), ...(code === null ? {} : { code }),
      };
    }),
    summary: summaryLines("console", view.summary), confirm: view.summary.needsConfirmation, stopped: [...view.summary.stopped],
  };
}

export function missionOf(whole: TicketWhole, stage: Stage, seen: Seen, team: Member[], host?: string): MissionDetail {
  const { ticket, mission } = whole;
  const subtasks = whole.subtasks.filter((s): s is LiveSubtask => s.status !== "cancelled").sort((a, b) => a.position - b.position || a.rank - b.rank);
  // The executors' requests, each tied to a sub-task (even one later cancelled); the Pilot's questions are the preparation's.
  const ofSubtask = (r: TicketWhole["requests"][number]) => r.subtask !== null;
  const control = team.find((m) => m.kind === "control" && m.present);
  const detail: MissionDetail = {
    issueKey: ticket.id, title: ticket.title, stage, host, details: [], questions: (whole.preparation?.questions ?? []).map(question),
    qaRuns: qaRunsOf(whole), replacements: replacementsOf(whole.comments), problems: screenProblems(whole.problems),
  };
  const qaFolder = qaFolderOf(whole);
  if (qaFolder !== undefined) detail.qaFolder = qaFolder;
  detail.ticketOffers = ticketOffersOf(whole.actions);
  detail.gestures = gesturesOf(whole.actions);
  const versions = lastVersionsOf(whole.preparation ?? null);
  if (versions !== undefined) detail.versions = versions;
  detail.comments = threadOf(whole.comments);
  detail.subtaskLines = subtaskLinesOf(whole);
  const marks = marksOf(whole);
  if (marks !== undefined) detail.marks = marks;
  if (ticket.status === "human-review") detail.delivery = whole.held ? "held" : "human-review";
  if (detail.delivery === "held") detail.lastRound = lastRoundOf(whole, true);
  if (detail.delivery === "held" || detail.delivery === "human-review") {
    // Only the two words the engine knows, from the host's own list: a text of an agent never says a gesture is offered. « relaunch » stays offered after the human accepted the refusal.
    const offered = (whole as { offered?: unknown }).offered;
    const words = Array.isArray(offered) ? offered : [];
    const heldOffers = { ...(words.includes("accept") && detail.delivery === "held" ? { accept: true as const } : {}), ...(words.includes("relaunch") ? { relaunch: true as const } : {}) };
    if (Object.keys(heldOffers).length > 0) detail.heldOffers = heldOffers;
  }
  // T-237.2: a refusal the human accepted: who, when, how many defects: never the text of a defect.
  const accepted = detail.delivery === "human-review" ? (whole as { accepted?: { by?: unknown; at?: unknown; defects?: unknown } | null }).accepted : null;
  if (accepted != null && typeof accepted.by === "string" && typeof accepted.at === "string") {
    const short = (x: string, max: number) => stripHidden(x.replace(/\s+/g, " ")).trim().slice(0, max);
    detail.acceptedRefusal = { by: short(accepted.by, 80), at: short(accepted.at, 40), defects: Array.isArray(accepted.defects) ? accepted.defects.length : 0 };
  }
  if (ticket.status === "pr-review") detail.delivery = "pr-review";
  if (detail.delivery !== undefined && whole.reviewReport != null) detail.reviewReport = agentText(whole.reviewReport.text);
  if (detail.delivery !== undefined && (whole.prProposals ?? []).length > 0) {
    detail.prProposals = (whole.prProposals ?? []).map((x) => ({ subtask: x.subtask, title: stripHidden(String(x.title)).replace(/\s+/g, " ").trim(), body: agentText(x.body) }));
  }
  if (host && control && ["idle", "working", "blocked", "done"].includes(control.session)) {
    detail.pilotTerminal = { machine: machineName(host, control.name), name: "agent" };
  }
  // A ticket prepared on a screen, before its launch: the spec and the split are versions of the ticket, not mission files yet.
  const prep = whole.preparation ?? null;
  const preparing = prep !== null && prep.phase !== "launched" && !subtasks.length ? prep : null;
  if (preparing !== null) {
    const spec = versionOf(preparing, "spec", whole.comments);
    if (spec !== undefined && preparing.spec.text !== null) {
      // T-152 : la ligne de forge (jamais celle du Pilote) dit que la spec est venue sans question ni demande.
      const withoutQuestion = preparing.spec.withoutQuestion === true ? "Écrite sans aucune question et sans votre demande (note de forge). " : "";
      detail.spec = { version: spec.version, note: `${withoutQuestion}${spec.note}`, sections: sections(preparing.spec.text, "Pilot"), requests: [],
        ...(spec.validated ? { validated: true } : {}), ...(spec.changeAsked !== undefined ? { changeAsked: spec.changeAsked } : {}),
        ...(spec.depositedInReview === true ? { depositedInReview: true } : {}) };
    }
    const split = versionOf(preparing, "split", whole.comments);
    if (split !== undefined && preparing.split.items !== null) detail.plan = splitPlan(preparing.split.items, split);
    const step = STEP[preparing.phase];
    if (step) detail.preparing = step;
    detail.offers = offersOf(whole.actions);
    if (ticket.options !== undefined) {
      // Who ticked and when are host texts: cleaned here, as the screen cleans nothing.
      const said = (text: string) => stripHidden(String(text).replace(/\s+/g, " ")).trim().slice(0, 80);
      detail.options = ticket.options.filter((o) => (OPTION_NAMES as readonly string[]).includes(o.option))
        .map((o) => ({ option: o.option as TicketOption, by: said(o.by), at: said(o.at) }));
      if (whole.chain) detail.chain = { by: said(whole.chain.by), at: said(whole.chain.at) };
    }
    // Who owes the next step is the host's reading (`preparation.pilot`), not the control's session.
    if (preparing.pilot.state === "working" && preparing.pilot.on !== null && BUSY[preparing.pilot.on]) detail.pilotBusy = BUSY[preparing.pilot.on];
  } else {
    if (mission.spec !== null) {
      detail.spec = { version: 1, note: "", sections: sections(mission.spec, "Pilot"), requests: [], ...(subtasks.length || stage !== "prepare" ? { validated: true } : {}) };
    }
    if (subtasks.length) detail.plan = planOf(subtasks);
    // What each sub-task waits for while the ticket is replaced on its base, from the fields `ticket.read` already gives.
    const { waits, replacement } = replacementOf(ticket.status, whole.subtasks);
    if (detail.plan) for (const t of detail.plan.tickets) { const w = waits.get(t.id); if (w) t.waits = w; }
    if (replacement.state !== "none") detail.replacement = replacement;
    if (stage === "prepare" && control?.session === "working" && !subtasks.length) detail.pilotBusy = mission.spec === null ? "questions" : mission.split === null ? "spec" : "split";
  }
  if (subtasks.length && (stage !== "prepare" || subtasks.some((s) => s.status !== "ready"))) {
    const development: Development = { tickets: subtasks.flatMap((s) => runOf(s, seen, team) ?? []), requests: whole.requests.filter(ofSubtask).map(request) };
    detail.development = development;
  }
  return detail;
}

// The notebook as the screen reads it (T-113). Every text is an agent's: the screen is installed alone and cleans nothing, so
// the control and invisible characters go here (a terminal escape, a hidden mention), the title is one line, and the files and
// the texts keep the bounds the host wrote them with. Urgent entries first, then the most recent, whatever order the host used.
const ENTRY_TITLE = 300, ENTRY_TEXT = 8_192, ENTRY_FILES = 10, ENTRY_FILE = 500;
export function notebookOf(reply: NotebookReply): Omit<Results["notebook.read"], "host" | "canPage"> {
  const line = (t: string, max: number) => stripHidden(t.replace(/\s+/g, " ")).trim().slice(0, max);
  const entries = reply.entries.map((e): NotebookEntryView => ({
    id: line(e.id, 80), ticket: line(e.ticket, 40), event: e.event === null ? null : line(e.event, 80), at: line(e.at, 40), kind: line(e.kind, 40),
    files: e.files.slice(0, ENTRY_FILES).map((f) => line(f, ENTRY_FILE)).filter((f) => f !== ""),
    title: line(e.title, ENTRY_TITLE), text: printableText(e.text.replace(/\r\n?/g, "\n")).replace(INVISIBLE, "").trim().slice(0, ENTRY_TEXT), urgent: e.urgent, author: line(e.author, 40),
  }));
  entries.sort((a, b) => Number(b.urgent) - Number(a.urgent) || (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out: Omit<Results["notebook.read"], "host" | "canPage"> = { entries, truncated: reply.truncated };
  if (reply.notReturned !== undefined) out.notReturned = reply.notReturned;
  // The second floor (T-128): the subjects are agents' texts as well, cleaned here with the same bounds; the order is the screen's.
  if (reply.subjects !== undefined) {
    out.subjects = reply.subjects.map((x): NotebookSubjectView => ({
      id: line(x.id, 80), title: line(x.title, ENTRY_TITLE), kind: line(x.kind, 40),
      files: x.files.slice(0, ENTRY_FILES).map((f) => line(f, ENTRY_FILE)).filter((f) => f !== ""),
      text: printableText(x.text.replace(/\r\n?/g, "\n")).replace(INVISIBLE, "").trim().slice(0, ENTRY_TEXT),
      importance: x.importance === "high" || x.importance === "medium" ? x.importance : "low", urgent: x.urgent,
      state: x.state === "retained" || x.state === "dismissed" ? x.state : "open",
      observations: x.observations.map((o) => line(o, 80)), at: line(x.at, 40),
    }));
    if (reply.subjectsNotReturned !== undefined) out.subjectsNotReturned = reply.subjectsNotReturned;
  }
  if (reply.pending !== undefined) out.pending = reply.pending.map((o) => line(o, 80));
  if (reply.setAside !== undefined) {
    out.setAside = reply.setAside.map((x): NotebookSetAsideView => ({
      observation: line(x.observation, 80), reason: x.reason === "fixed" || x.reason === "covered" ? x.reason : "vague", ref: x.ref === null ? null : line(x.ref, 200), at: line(x.at, 40),
    }));
    if (reply.setAsideNotReturned !== undefined) out.setAsideNotReturned = reply.setAsideNotReturned;
  }
  if (reply.consolidation !== undefined) {
    const c = reply.consolidation;
    out.consolidation = { requested: c.requested === true, running: c.running === true, failures: Number.isInteger(c.failures) ? c.failures : 0, stopped: c.stopped === true } satisfies NotebookConsolidationView;
    // `blocked` (T-137) : un code que ce poste connaît ; un autre, ou l'absence d'un hôte plus ancien, ne dit rien.
    if ((CONSOLIDATION_BLOCKS as readonly unknown[]).includes(c.blocked)) out.consolidation.blocked = c.blocked as NonNullable<NotebookConsolidationView["blocked"]>;
  }
  return out;
}
