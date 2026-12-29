// What the host answers about the tickets and the briefs, by the protocol
// (docs/superpowers/specs/2026-12-06-host-rpc-design.md, docs/reading.md): read by
// `forge tickets`, `forge ticket` and `forge briefs show`. Each answer is checked field
// by field before anything is shown.
import type { LastRoundLoose } from "../../../../shared/src/ticket/last-round.ts";
import type { HostAction } from "./action.ts";
import { isCommentId, isExecutorName, isIsoDate, isQuestionType, isSeq, isSubtaskId, isTicketId, isTitle, RUN_KINDS, RUN_OUTCOMES, type QuestionType } from "../../../../shared/src/ticket/model.ts";
import type { Context } from "../../../../shared/src/system/context.ts";
import type { Params, VerbName } from "../../../../shared/src/workstation-api/verbs.ts";
import { answerLine, failure, HostAnswered, onProtocol } from "./answered.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { callHost } from "./rpc-client.ts";
import { readCapabilities, requireCapability } from "./capability.ts";
import type { LaptopHost } from "./state.ts";

export type AcceptedLine = { event: number; by: string; at: string; defects: { subtask: string | null; text: string; reason?: string; security?: true }[] };
export type TicketLine = {
  id: string; title: string; status: string; priority: number; waiting: number; held: boolean; lastQa: "ok" | "ko" | null;
  prs: string[]; subtasks: { ready: number; inDev: number; done: number; cancelled: number };
  // T-221 (capability `tickets.pr-closing`): how many pull requests of the ticket forge closes from this machine; absent when none, and from an older host.
  prsToCloseCount?: number;
  // Conflicts and sync (§5.5): absent from an older host.
  base?: "current" | "behind" | "rebasing" | null; baseBranch?: string | null; repository?: string | null;
  // What keeps the ticket from moving at the orchestrator's last turn (first install, §6.1).
  problems?: Stuck[];
  // What the ticket waits for from the human, and who works on it (#240).
  heldReason?: HeldReason | null;
  // Why it is held, one field more (T-155): "three-refusals", or null; and the gestures the human is offered ("relaunch"). A value this forge
  // does not know is kept; absent from an older host.
  heldCause?: string | null; offered?: string[];
  // T-155: "dossier" while the ticket waits for the short QA that produces the dossier of a refusal the human accepted early; null otherwise.
  awaiting?: string | null;
  // How many fixes of a human review are deposited and not yet created (T-26); absent from an older host.
  pendingFixes?: number; pendingWait?: string | null;
  // How many reviews were refused and neither redeposited nor discarded (T-45); absent from an older host.
  refusedFixes?: number;
  // A value this forge does not know (a newer host) is kept and shown as it is (lot 4).
  awaits?: string | null;
  working?: { subtask: string; executor: string | null; kind: "dev" | "rebase" | "qa" | "recheck" }[];
  // Its repositories, by their name in the project (first install, the maintainer's review of #234).
  repositories?: string[];
  // Its last change, and since when it waits for the human (#240, lot 3): absent from an older host.
  updatedAt?: string | null; waitingSince?: string | null;
  // The name the screen that created it gave (decision 96); absent from an older host.
  createdBy?: string | null;
  // Its sprint and its rank in the backlog, as its ticket manager says them (the Studio bridge); absent from an older host.
  sprint?: { name: string; state: string } | null; rank?: string | null;
  // The brief files it comes from, `<folder>/<file>`; absent from an older host (not the same as no brief).
  briefs?: string[];
  // A ticket prepared on a screen (lot 4): its phase until its launch, and who owes the next step; absent from an older host.
  preparing?: string | null; pilot?: PilotLine | null;
  // The tickets it waits for, each with its status and whether it is satisfied (done); `retained`: ready but held back by them,
  // with no executor (T-12). Absent from an older host.
  dependsOn?: WaitLine[]; retained?: boolean;
  // Why it is held back while everything it waits for is done (T-28.2): its repository mirror lacks the merged work and the host
  // refreshes it by itself, within the delay it says. Absent from an older host, and when nothing of the kind holds it.
  mirrorWait?: string | null;
  // The ticket it starts from (T-23): the candidate branch of the one ticket it waits for; the ticket is placed on it when `retained` is false. Absent from an older host.
  startsFrom?: StartsFrom | null;
  // The "chain" option (T-134): who set it and when; null without it; absent from an older host.
  chain?: ChainLine | null;
  // The "pass now" mark (T-134): who set it, when, and the mission it stopped for the ticket; null without it; absent from an older host.
  pass?: PassLine | null;
  // The pause of the ticket (T-145): who paused it and when; null without one; absent from an older host. Not the pause of an executor (`paused`).
  parked?: ChainLine | null;
  // The open change of the ticket (T-146): who asked, when, the file and its version; null without one; absent from an older host.
  changing?: ChangeLine | null;
  // The cancelled ticket it resumes (T-146) and the branch it starts from (null: the base); `resumedBy`: the tickets that resume this one. Absent from an older host.
  resumes?: ResumesLine | null; resumedBy?: string[];
  // The missions of the ticket that wait behind an executor's pause (T-30); absent without one, and from an older host.
  paused?: PausedLine[];
  // The stage and the state of the ticket, as the host calculates them once (T-131, docs/stage-and-state.md); absent from an older host.
  // A word this forge does not know (a newer host) is kept and shown as it is. `state` is null for a ticket done, cancelled or not opened.
  stage?: string; state?: string | null; stateReason?: StateReasonLine | null; stateSince?: string | null;
  // T-156: the highest sensitivity of the ticket's walkthrough (high, normal, low or unknown; a word this forge does not know is shown as it is); absent without a QA ok, and from an older host.
  sensitivity?: string;
};
export type StateReasonLine = { code: string; id?: string };
export type PausedLine = { executor: string; subtask: string; by: "human" | "preview"; since: string };
export type StartsFrom = { ticket: string; branch: string };
export type ResumesLine = { ticket: string; branch: string | null };
export type ChainLine = { by: string; at: string };
export type ChangeLine = { by: string; at: string; file: "spec" | "split" | "brief"; revision: number };
export type PassLine = { by: string; at: string; interrupted?: { ticket: string; subtask: string | null; mission: string } };
// `parked`: the ticket it waits for is paused (T-145); present only then.
export type WaitLine = { id: string; status: string; satisfied: boolean; parked?: true };
// `queued` and `rank` (T-161.1; absent from an older host, which says "waiting" for a ticket that waits for the Pilot): the Pilot owes a deposit
// on this ticket and `rank` is its place in the queue, 1 being the next one.
export type PilotLine = { state: "working" | "waiting"; on: "questions" | "spec" | "split" | null; since: string; queued?: true; rank?: number };
// `approval` (T-133, absent from an older host): by a gesture (who, when) or by an option (the reserved name, who ticked it).
export type ApprovalLine = { kind: "gesture"; by: string | null; at: string } | { kind: "automatic"; by: string; at: string; optionBy: string | null };
export type VersionLine = { revision: number; writtenAt: string; note: string; approvedAt: string | null; approvedBy: string | null; approval?: ApprovalLine | null;
  // T-162: `true` when the Pilot deposited this version during the review (a note of forge); absent otherwise and from an older host.
  depositedInReview?: true };
// `subtask` et `fate` (T-146, capacité `ticket.plan-fates`) : le sort d'une sous-tâche dans une version du plan d'un ticket parti ; absents, l'item est neuf.
export type SplitItemLine = { repository: string; title: string; text: string; covers: string[]; subtask?: string; fate?: "keep" | "redo" | "remove" };
export type PreparationLine = {
  phase: string; since: string; openedBy: string | null; interviewEnded: boolean; pilot: PilotLine;
  questions: { id: string; text: string; context: string | null; type?: QuestionType | null; recommended: string | null; answer: string | null; revision: number;
    at: string; answeredAt: string | null; answeredBy: string | null }[];
  spec: { revisions: VersionLine[]; text: string | null; withoutQuestion?: true; notice?: string };
  split: { revisions: VersionLine[]; items: SplitItemLine[] | null };
};
export type RevisionReply = {
  ticket: string; file: "spec" | "split"; revision: number; text: string | null; items: SplitItemLine[] | null;
  note: string; at: string; approvedAt: string | null; approvedBy: string | null;
};
// `code`: what the human must do (#240, lot 3), from an open list (docs/reading.md); absent from an older host.
export type Stuck = { code?: string; text: string; retryAt: string | null };
// `awaitingReview` (T-134): how many of the tickets wait for the human's review; absent from an older host.
export type TicketsReply = { tickets: TicketLine[]; awaitingReview?: number; problems: string[] };
export type TicketWhole = {
  // `updatedAt`: absent from an older host.
  ticket: {
    id: string; title: string; description: string; status: string; priority: number; repositories: { name: string; base: string }[]; updatedAt?: string | null;
    createdBy?: string | null;
    // The options the human ticked (T-133): which, by whom, when; absent from an older host.
    options?: { option: string; by: string; at: string }[];
  };
  held: boolean; lastQa: "ok" | "ko" | null;
  // What it waits for from the human, and since when (#240, lot 3); absent from an older host.
  awaits?: string | null; waitingSince?: string | null;
  // What it waits for, and whether that holds it back (T-12); absent from an older host.
  dependsOn?: WaitLine[]; retained?: boolean; mirrorWait?: string | null; startsFrom?: StartsFrom | null;
  // The "chain" option (T-134); absent from an older host.
  chain?: ChainLine | null;
  // The "pass now" mark (T-134); absent from an older host.
  pass?: PassLine | null;
  // The pause of the ticket (T-145); absent from an older host.
  parked?: ChainLine | null;
  // The open change of the ticket (T-146); absent from an older host.
  changing?: ChangeLine | null;
  // The cancelled ticket it resumes (T-146); absent from an older host.
  resumes?: ResumesLine | null; resumedBy?: string[];
  // Why the ticket is held (#240); absent from an older host.
  heldReason?: HeldReason | null;
  // As in the list (T-155); absent from an older host.
  heldCause?: string | null; offered?: string[]; awaiting?: string | null;
  // What the human accepted of the last refusal of the QA (T-155): who, when, which verdict and defects; null: nothing; absent from an older host.
  accepted?: AcceptedLine | null;
  // The fixes of a human review deposited and not yet created, by review (T-26); absent from an older host.
  pendingFixes?: { review: string; wait?: string; fixes: { fixes: string | null; title: string }[] }[];
  // The reviews refused and neither redeposited nor discarded, with the reason (T-45); absent from an older host.
  refusedFixes?: { review: string; reason: string; fixes: { fixes: string | null; title: string }[] }[];
  // Where its stack stands against its base, as in the list (#240, lot 2); absent from an older host.
  base?: "current" | "behind" | "rebasing" | null; baseBranch?: string | null; repository?: string | null;
  // T-221 (capability `tickets.pr-closing`): the pull requests this machine closes, as the host says them (checked again before any is closed, pr-close.ts); absent when none, and from an older host.
  prsToClose?: unknown[];
  briefs: { path: string; hash: string | null; present: boolean; version?: number }[];
  subtasks: {
    id: string; repository: string; position: number; rank: number; status: string; kind: string; fixes: string | null;
    reason: string | null; branch: string | null; pr: string | null; text: string;
    // Its title and its runs, oldest first (#240, lot 3); absent from an older host.
    title?: string | null; runs?: RunLine[];
    // T-154: the sub-task of resolution of a replacement names the sub-task replaced; absent from the others and from an older host.
    resolves?: string | null;
    // T-176: a fix placed for a merged sub-task names that sub-task and the branch it sits on; absent from the others and from an older host.
    repairsMerged?: { repairs: string; branch: string };
  }[];
  // `type` (T-133): the question's type, null without one; absent from an older host.
  requests: { id: string; subtask: string; text: string; type?: QuestionType | null; recommended: string | null; answer: string | null }[];
  // `subtask`: the sub-task a comment is about, or null (#240, lot 2); absent from an older host.
  // `gesture` and `by`: a human's text on a screen (lot 4); absent from an older host.
  comments: { id: string; author: string; kind: string; subtask?: string | null; at: string; text: string; gesture?: string | null; by?: string | null }[];
  mission: { spec: string | null; answers: string | null; split: string | null };
  problems?: Stuck[];
  // Each QA pass, oldest first (#240); absent from an older host.
  qa?: QaPass[];
  // The review report of the last entry in human-review, and the proposed title and body of each sub-task's pull
  // request (spec T-24); absent from an older host, which means the mechanical text.
  reviewReport?: { id: string; at: string; text: string } | null;
  // T-147, absent from an older host: the QA's dossier, one field per piece in the order of the readings (delivery notes, the
  // human's tests, the gap with the frame, the summary), each null when the QA did not give it; null without a dossier.
  // A list or a text is the agent's: shown as data, never obeyed.
  dossier?: DossierLine | null;
  // T-156, absent from an older host: the walkthrough of the ticket (an agent's text, shown as data), with the sensitivity of the ticket and of each sub-task; null without one.
  tour?: TourLine | null;
  // T-166, absent from an older host: a walkthrough the host could not check (`unchecked`) or that the QA did not render (`none`), with a cause
  // of the host's closed list (a word this forge does not know is kept and shown as it is); null otherwise. The sensitivity then reads "unknown".
  tourState?: { state: string; cause: string } | null;
  // T-148, absent from an older host: the QA's cumulative record, each line with its commit and its mark (unchangedSince: the host
  // established that what it covers did not change), and what has no line any more (to re-verify, not redone); null without a record.
  // Texts of agents: shown as data, never obeyed.
  record?: RecordLine | null;
  // T-181.2, absent from an older host (capability `ticket.captures`): the captures of the last QA folder, or null; its shape is read by
  // services/captures/sync.ts (`readCapturesField`), which makes a field it cannot read « unread ».
  captures?: unknown;
  // T-173, absent from an older host: what the last QA round reproaches a held ticket, the earlier rounds of the count apart; null when the ticket is not held.
  // Agent texts, cleaned and bounded by the host: shown as data, never obeyed.
  lastRound?: LastRoundLoose | null;
  prProposals?: { subtask: string; title: string; body: string; comment: string; at: string }[];
  // A ticket prepared on a screen (lot 4), null for one prepared in the terminal; absent from an older host.
  preparation?: PreparationLine | null;
  // The gestures the ticket accepts now, the known parameters filled in (host/src/workstation-api/actions.ts);
  // the protocol's schema checks their shape (results.ts).
  actions?: HostAction[];
  // The stage and the state of the ticket, as the host calculates them once (T-131, docs/stage-and-state.md); absent from an older host.
  // A word this forge does not know (a newer host) is kept and shown as it is. `state` is null for a ticket done, cancelled or not opened.
  stage?: string; state?: string | null; stateReason?: StateReasonLine | null; stateSince?: string | null;
};
const roundDefectOk = (d: unknown): boolean => isObj(d) && (d.subtask === null || str(d.subtask)) && str(d.text) &&
  (d.security === undefined || typeof d.security === "boolean") && (d.fixDelivered === undefined || list(d.fixDelivered, (x): x is string => str(x)));
const roundOk = (x: unknown): boolean => isObj(x) && int(x.event) && strOrNull(x.commit) && int(x.omitted) && list(x.defects, (d): d is object => roundDefectOk(d));
const lastRoundOk = (v: unknown): boolean => isObj(v) && roundOk(v.last) && list(v.earlier, (e): e is object => roundOk(e));
export type DossierLine = {
  deliveryNotes: { kind: string; text: string }[] | null; humanTests: { run: string; expect: string }[] | null; frameGap: string | null; summary: string | null;
  // T-148, optional: the commit each piece was written at.
  written?: Record<string, string>;
};
export type RecordLine = {
  lines: { text: string; result: string; commit: string; covers: "repo" | string[]; by: string; unchangedSince: boolean }[];
  toReverify: { text: string; commit: string; why: string }[];
};
export type TourLine = {
  commit: string; complete: boolean; sensitivity: string | null; subtasks: Record<string, string>;
  steps: { title: string; text: string; sensitivity: string; reason: string; files: { path: string; ranges?: { from: number; to: number }[] }[]; subtasks?: string[]; generated?: true }[];
};
export type RunLine = {
  id: string; executor: string; kind: "dev" | "rebase" | "qa" | "recheck"; startedAt: string; endedAt: string | null; outcome: "done" | "released" | "asked" | null;
};
export type QaPass = {
  verdict: "ok" | "ko"; event: number; outcome: "fixes" | "held for the human" | "to human review"; at: string;
  subtask: string | null; ran: string[]; defects: { subtask: string | null; text: string; reason?: string }[]; fixes: string[];
  // The qa-report comment of the same pass; absent from an older host.
  reportId?: string | null;
};
const recordOk = (r: unknown): boolean => isObj(r) &&
  list(r.lines, (l): l is RecordLine["lines"][number] => isObj(l) && str(l.text) && str(l.result) && str(l.commit) && str(l.by) && typeof l.unchangedSince === "boolean" &&
    (l.covers === "repo" || list(l.covers, (p): p is string => str(p)))) &&
  list(r.toReverify, (x): x is RecordLine["toReverify"][number] => isObj(x) && str(x.text) && str(x.commit) && str(x.why));
const dossierOk = (d: unknown): boolean => isObj(d) && strOrNull(d.summary) && strOrNull(d.frameGap) &&
  (d.deliveryNotes === null || list(d.deliveryNotes, (n): n is { kind: string; text: string } => isObj(n) && str(n.kind) && str(n.text))) &&
  (d.humanTests === null || list(d.humanTests, (t): t is { run: string; expect: string } => isObj(t) && str(t.run) && str(t.expect)));
const tourOk = (t: unknown): boolean => isObj(t) && str(t.commit) && typeof t.complete === "boolean" && (t.sensitivity === null || wordOk(t.sensitivity)) &&
  isObj(t.subtasks) && Object.values(t.subtasks).every(wordOk) &&
  list(t.steps, (s): s is TourLine["steps"][number] => isObj(s) && str(s.title) && str(s.text) && str(s.reason) && wordOk(s.sensitivity) &&
    list(s.files, (f): f is { path: string } => isObj(f) && str(f.path) && (f.ranges === undefined || list(f.ranges, (x): x is { from: number; to: number } => isObj(x) && int(x.from) && int(x.to)))) &&
    (s.subtasks === undefined || list(s.subtasks, (x): x is string => str(x))));
// Why a held ticket is held: the QAs in a row found defects (three, T-143; the word `two-kos` is from before), or the QA said ko without naming one.
export type HeldReason = "two-kos" | "no-defect";
const heldReasonOk = (v: unknown) => v === undefined || v === null || v === "two-kos" || v === "no-defect";
export type BriefSetReply = { set: string; files: { path: string; bytes: number; text: boolean }[] };
export type BriefFileReply = { path: string; bytes: number; text: string | null };

// A host that does not answer, or whose control container does not: the
// command exits 2 and prints nothing that looks like data (`line`: the protocol's
// answer, which --json prints).
export class Unreachable extends HostAnswered {
  constructor(message: string, line?: string) {
    super(message, line, 2);
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string";
const strOrNull = (v: unknown): v is string | null => v === null || typeof v === "string";
const int = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const qa = (v: unknown) => v === null || v === "ok" || v === "ko";
const list = <T>(v: unknown, each: (x: unknown) => x is T): v is T[] => Array.isArray(v) && v.every(each);
const has = (o: Obj, keys: string[]) => keys.every((k) => Object.hasOwn(o, k));

// The host's answer to one request. A refusal is its message (exit 1); no answer, or an
// outcome the host could not tell, is Unreachable (exit 2). `raw`: the answer line.
async function ask<V extends VerbName>(ctx: Context, host: LaptopHost, verb: V, params: Params<V>): Promise<{ raw: string; value: Obj }> {
  const a = await callHost(ctx, host, verb, params);
  if (!a.ok) {
    const f = failure(a);
    throw f.exit === 2 ? new Unreachable(f.message, f.line) : f;
  }
  return { raw: answerLine(a), value: a.data as Obj };
}

// An answer whose fields this forge does not read: the host runs another forge.
function unlike(host: LaptopHost, what: string): HostAnswered {
  const message = `${host.name} answered something that is not ${what}: update forge on both sides (forge update --host ${host.name})`;
  return failure({ ok: false, error: { code: "host-outdated", message } });
}

// Le préfixe des tickets se règle (project.tickets.prefix) : isSubtaskId.
const EXECUTOR = /^agent-executor-[1-9][0-9]*$/;
const subtaskId = isSubtaskId;
const working = (w: unknown) => isObj(w) && subtaskId(w.subtask) && (w.executor === null || (str(w.executor) && EXECUTOR.test(w.executor))) &&
  (w.kind === "dev" || w.kind === "rebase" || w.kind === "qa" || w.kind === "recheck");
const qaPass = (p: unknown): p is QaPass => isObj(p) && (p.verdict === "ok" || p.verdict === "ko") && int(p.event) &&
  (p.outcome === "fixes" || p.outcome === "held for the human" || p.outcome === "to human review") && str(p.at) &&
  (p.subtask === null || subtaskId(p.subtask)) && list(p.ran, str) && list(p.fixes, subtaskId) &&
  list(p.defects, (d): d is QaPass["defects"][number] => isObj(d) && (d.subtask === null || subtaskId(d.subtask)) && str(d.text) &&
    // T-143: the reason of a defect, optional (absent from an older host); a word of the closed list, kept as it is when a newer host adds one.
    (d.reason === undefined || (str(d.reason) && /^[a-z][a-z-]{0,39}$/.test(d.reason)))) &&
  (p.reportId === undefined || p.reportId === null || isCommentId(p.reportId));

// Where a stack stands against its base (§5.5): absent from an older host.
const baseOk = (t: Obj) => (t.base === undefined || t.base === null || t.base === "current" || t.base === "behind" || t.base === "rebasing") &&
  (t.baseBranch === undefined || strOrNull(t.baseBranch)) && (t.repository === undefined || strOrNull(t.repository));

// A date, null, or absent (an older host).
const dateOk = (v: unknown) => v === undefined || v === null || isIsoDate(v);
// A value of awaits by its form: a newer host may give one this forge does not know (lot 4), shown as it is.
const awaitsOk = (v: unknown) => v === undefined || v === null || (typeof v === "string" && /^[a-z][a-z-]{0,39}$/.test(v));
// The stage, the state and the reason of a ticket by their form (T-131): words of the closed lists of the host, and a newer host may
// give one this forge does not know, shown as it is. A reason is a code and at most one identifier, of a ticket or of an executor:
// never a text, so nothing an agent wrote reaches the screen by it.
const WORD = /^[a-z][a-z-]{0,39}$/;
const wordOk = (v: unknown) => typeof v === "string" && WORD.test(v);
export const reasonOk = (v: unknown): v is StateReasonLine => isObj(v) && Object.keys(v).every((k) => k === "code" || k === "id") && wordOk(v.code) &&
  (v.id === undefined || isTicketId(v.id) || isExecutorName(v.id));
export const stageFieldsOk = (t: Obj) => (t.sensitivity === undefined || wordOk(t.sensitivity)) && (t.stage === undefined || wordOk(t.stage)) && (t.state === undefined || t.state === null || wordOk(t.state)) &&
  (t.stateReason === undefined || t.stateReason === null || reasonOk(t.stateReason)) && dateOk(t.stateSince);
const pilotOk = (p: unknown): p is PilotLine => isObj(p) && (p.state === "working" || p.state === "waiting") &&
  (p.on === null || p.on === "questions" || p.on === "spec" || p.on === "split") && isIsoDate(p.since) &&
  (p.queued === undefined || p.queued === true) && (p.rank === undefined || (Number.isSafeInteger(p.rank) && (p.rank as number) >= 1));
const PHASE = /^[a-z][a-z-]{0,39}$/;
const approvalOk = (a: unknown): boolean => a === undefined || a === null ||
  (isObj(a) && (a.kind === "gesture" || a.kind === "automatic") && strOrNull(a.by) && isIsoDate(a.at) && (a.optionBy === undefined || strOrNull(a.optionBy)));
// A question's type: absent (an older host), null or one of the closed list; anything else is a bad reading.
const typeOk = (t: unknown): boolean => t === undefined || t === null || isQuestionType(t);
const versionLine = (r: unknown): r is VersionLine => isObj(r) && int(r.revision) && isIsoDate(r.writtenAt) && str(r.note) &&
  (r.approvedAt === null || isIsoDate(r.approvedAt)) && strOrNull(r.approvedBy) && approvalOk(r.approval) &&
  (r.depositedInReview === undefined || r.depositedInReview === true);
const splitItem = (x: unknown): x is SplitItemLine => isObj(x) && str(x.repository) && str(x.title) && str(x.text) && list(x.covers, str) && (x.fate === undefined) === (x.subtask === undefined) && (x.fate === undefined || x.fate === "keep" || x.fate === "redo" || x.fate === "remove") && (x.subtask === undefined || isSubtaskId(x.subtask));
const preparationOk = (p: unknown): boolean => p === undefined || p === null || (isObj(p) && str(p.phase) && PHASE.test(p.phase) &&
  isIsoDate(p.since) && strOrNull(p.openedBy) && typeof p.interviewEnded === "boolean" && pilotOk(p.pilot) &&
  list(p.questions, (q): q is PreparationLine["questions"][number] => isObj(q) && str(q.id) && str(q.text) && strOrNull(q.context) &&
    typeOk(q.type) && strOrNull(q.recommended) && strOrNull(q.answer) && int(q.revision) && isIsoDate(q.at) && (q.answeredAt === null || isIsoDate(q.answeredAt)) &&
    strOrNull(q.answeredBy)) &&
  isObj(p.spec) && list(p.spec.revisions, versionLine) && strOrNull(p.spec.text) &&
  isObj(p.split) && list(p.split.revisions, versionLine) && (p.split.items === null || list(p.split.items, splitItem)));
// A run is open (no end, no outcome) or closed (both).
const runLine = (r: unknown): r is RunLine => isObj(r) && isSeq(r.id) && isExecutorName(r.executor) &&
  (RUN_KINDS as readonly unknown[]).includes(r.kind) && isIsoDate(r.startedAt) &&
  ((r.endedAt === null && r.outcome === null) || (isIsoDate(r.endedAt) && (RUN_OUTCOMES as readonly unknown[]).includes(r.outcome)));

const PROBLEM_CODE = /^[a-z][a-z0-9-]{0,39}$/;
const stuck = (p: unknown): p is Stuck => isObj(p) && str(p.text) && strOrNull(p.retryAt) &&
  (p.code === undefined || (str(p.code) && PROBLEM_CODE.test(p.code)));

const STATUS_WORD = /^[a-z][a-z-]{0,39}$/;
const waitLine = (x: unknown): x is WaitLine => isObj(x) && str(x.id) && str(x.status) && STATUS_WORD.test(x.status) && typeof x.satisfied === "boolean" && (x.parked === undefined || x.parked === true);
const pausedLine = (x: unknown): x is PausedLine => isObj(x) && str(x.executor) && str(x.subtask) && (x.by === "human" || x.by === "preview") && str(x.since);
const startsFromOk = (x: unknown) => x === undefined || x === null || (isObj(x) && str(x.ticket) && str(x.branch));
const chainOk = (x: unknown) => x === undefined || x === null || (isObj(x) && str(x.by) && str(x.at));
const passOk = (x: unknown) => x === undefined || x === null || (isObj(x) && str(x.by) && str(x.at) && (x.interrupted === undefined || (isObj(x.interrupted) && str(x.interrupted.ticket) && str(x.interrupted.mission))));
const changeOk = (x: unknown) => x === undefined || x === null || (isObj(x) && str(x.by) && str(x.at) && (x.file === "spec" || x.file === "split" || x.file === "brief") && typeof x.revision === "number");
const resumesOk = (x: unknown) => x === undefined || x === null || (isObj(x) && str(x.ticket) && (x.branch === null || str(x.branch)));
const waitsOk = (t: Obj) => (t.dependsOn === undefined || list(t.dependsOn, waitLine)) && (t.retained === undefined || typeof t.retained === "boolean") && (t.mirrorWait === undefined || t.mirrorWait === null || str(t.mirrorWait)) && startsFromOk(t.startsFrom) && chainOk(t.chain) && passOk(t.pass) && chainOk(t.parked) && changeOk(t.changing) && resumesOk(t.resumes);

const ticketLine = (t: unknown): t is TicketLine => isObj(t) &&
  has(t, ["id", "title", "status", "priority", "waiting", "held", "lastQa", "prs", "subtasks"]) &&
  str(t.id) && str(t.title) && str(t.status) && int(t.priority) && int(t.waiting) && typeof t.held === "boolean" && qa(t.lastQa) &&
  list(t.prs, str) && isObj(t.subtasks) && ["ready", "inDev", "done", "cancelled"].every((k) => int((t.subtasks as Obj)[k])) &&
  baseOk(t) && waitsOk(t) && (t.prsToCloseCount === undefined || int(t.prsToCloseCount)) &&
  (t.repositories === undefined || list(t.repositories, str)) &&
  awaitsOk(t.awaits) && dateOk(t.updatedAt) && dateOk(t.waitingSince) && (t.createdBy === undefined || strOrNull(t.createdBy)) &&
  (t.sprint === undefined || t.sprint === null || (isObj(t.sprint) && str(t.sprint.name) && str(t.sprint.state))) &&
  (t.rank === undefined || strOrNull(t.rank)) && (t.briefs === undefined || list(t.briefs, str)) &&
  (t.working === undefined || (Array.isArray(t.working) && t.working.every(working))) &&
  (t.problems === undefined || list(t.problems, stuck)) && heldReasonOk(t.heldReason) &&
  (t.preparing === undefined || t.preparing === null || (str(t.preparing) && PHASE.test(t.preparing))) &&
  (t.pilot === undefined || t.pilot === null || pilotOk(t.pilot)) &&
  (t.paused === undefined || list(t.paused, pausedLine)) && stageFieldsOk(t);

export async function readTickets(ctx: Context, host: LaptopHost, statuses: string[]): Promise<{ raw: string; reply: TicketsReply }> {
  const { raw, value } = await ask(ctx, host, "tickets.list", statuses.length ? { statuses: statuses as Params<"tickets.list">["statuses"] } : {});
  if (!list(value.tickets, ticketLine) || !list(value.problems, str) || (value.awaitingReview !== undefined && !int(value.awaitingReview))) throw unlike(host, "a list of tickets");
  return { raw, reply: value as unknown as TicketsReply };
}

/** The host's alerts as `status` keeps them (`hostAlerts.lines`, T-225); none when the host does not give the field. A field of another shape is refused. */
export async function readHostAlerts(ctx: Context, host: LaptopHost): Promise<string[]> {
  const { value } = await ask(ctx, host, "status", {});
  const alerts = value.hostAlerts;
  if (alerts === undefined) return [];
  if (!isObj(alerts) || !list(alerts.lines, str)) throw unlike(host, "a status with the host's alerts");
  return alerts.lines;
}

export async function readTicketWhole(ctx: Context, host: LaptopHost, id: string): Promise<{ raw: string; reply: TicketWhole }> {
  const { raw, value: v } = await ask(ctx, host, "ticket.read", { id });
  const bad = () => unlike(host, "a ticket");
  const t = v.ticket;
  if (!isObj(t) || !str(t.id) || !str(t.title) || !str(t.description) || !str(t.status) || !int(t.priority) ||
    !list(t.repositories, (r): r is { name: string; base: string } => isObj(r) && str(r.name) && str(r.base)) || !dateOk(t.updatedAt) ||
    !(t.createdBy === undefined || strOrNull(t.createdBy)) ||
    !(t.options === undefined || list(t.options, (o): o is { option: string; by: string; at: string } => isObj(o) && str(o.option) && str(o.by) && isIsoDate(o.at)))) throw bad();
  if (typeof v.held !== "boolean" || !qa(v.lastQa) || !heldReasonOk(v.heldReason) || !baseOk(v) || !waitsOk(v) || !awaitsOk(v.awaits) || !dateOk(v.waitingSince) || !stageFieldsOk(v)) throw bad();
  if (v.prsToClose !== undefined && !Array.isArray(v.prsToClose)) throw bad();
  if (!list(v.briefs, (b): b is TicketWhole["briefs"][number] => isObj(b) && str(b.path) && strOrNull(b.hash) && typeof b.present === "boolean")) throw bad();
  if (!list(v.subtasks, (s): s is TicketWhole["subtasks"][number] => isObj(s) && str(s.id) && str(s.repository) && int(s.position) && int(s.rank) &&
    str(s.status) && str(s.kind) && strOrNull(s.fixes) && strOrNull(s.reason) && strOrNull(s.branch) && strOrNull(s.pr) && str(s.text) &&
    (s.title === undefined || s.title === null || isTitle(s.title)) && (s.runs === undefined || list(s.runs, runLine)) && (s.resolves === undefined || strOrNull(s.resolves)) &&
    (s.repairsMerged === undefined || (isObj(s.repairsMerged) && str(s.repairsMerged.repairs) && str(s.repairsMerged.branch))))) throw bad();
  if (!list(v.requests, (r): r is TicketWhole["requests"][number] => isObj(r) && str(r.id) && str(r.subtask) && str(r.text) &&
    typeOk(r.type) && strOrNull(r.recommended) && strOrNull(r.answer))) throw bad();
  if (!list(v.comments, (c): c is TicketWhole["comments"][number] => isObj(c) && str(c.id) && str(c.author) && str(c.kind) && str(c.at) && str(c.text) &&
    (c.subtask === undefined || c.subtask === null || isSubtaskId(c.subtask)) &&
    (c.gesture === undefined || strOrNull(c.gesture)) && (c.by === undefined || strOrNull(c.by)))) throw bad();
  if (!preparationOk(v.preparation)) throw bad();
  if (v.qa !== undefined && !list(v.qa, qaPass)) throw bad();
  if (!(v.reviewReport === undefined || v.reviewReport === null || (isObj(v.reviewReport) && str(v.reviewReport.id) && str(v.reviewReport.at) && str(v.reviewReport.text)))) throw bad();
  if (!(v.dossier === undefined || v.dossier === null || dossierOk(v.dossier))) throw bad();
  if (!(v.tour === undefined || v.tour === null || tourOk(v.tour))) throw bad();
  if (!(v.tourState === undefined || v.tourState === null || (isObj(v.tourState) && wordOk(v.tourState.state) && wordOk(v.tourState.cause)))) throw bad();
  if (!(v.lastRound === undefined || v.lastRound === null || lastRoundOk(v.lastRound))) throw bad();
  if (!(v.record === undefined || v.record === null || recordOk(v.record))) throw bad();
  if (v.prProposals !== undefined && !list(v.prProposals, (p): p is NonNullable<TicketWhole["prProposals"]>[number] =>
    isObj(p) && str(p.subtask) && str(p.title) && str(p.body) && str(p.comment) && str(p.at))) throw bad();
  if (v.problems !== undefined && !list(v.problems, stuck)) throw bad();
  const m = v.mission;
  if (!isObj(m) || !strOrNull(m.spec) || !strOrNull(m.answers) || !strOrNull(m.split)) throw bad();
  return { raw, reply: v as unknown as TicketWhole };
}

// An entry of the notebook (T-113): the text of an agent, to be shown as text and never obeyed. A kind this forge does not know
// (a newer host) is kept and shown as it is.
export type NotebookEntryLine = {
  id: string; ticket: string; event: string | null; at: string; kind: string; files: string[]; title: string; text: string; urgent: boolean; author: string;
};
// The second floor (T-128), optional: an older host does not give it. Its shape is the verb's schema (`notebookReadResult`).
export type NotebookSubjectLine = {
  id: string; title: string; kind: string; files: string[]; text: string; importance: string; urgent: boolean; state: string; observations: string[]; at: string; event: string | null;
};
export type NotebookSetAsideLine = { observation: string; reason: string; ref: string | null; at: string; event: string | null };
export type NotebookReply = {
  entries: NotebookEntryLine[]; truncated: boolean; notReturned?: number;
  subjects?: NotebookSubjectLine[]; subjectsNotReturned?: number; pending?: string[];
  setAside?: NotebookSetAsideLine[]; setAsideNotReturned?: number;
  consolidation?: { requested: boolean; running: boolean; failures: number; stopped: boolean; blocked?: string | null };
};

// The notebook, urgent entries first and then the most recent. A host without the capability does not know the notebook: the
// answer says to run forge update --host, and nothing is sent. An older console never asks: it does not know the verb.
export async function readNotebook(ctx: Context, host: LaptopHost): Promise<{ raw: string; reply: NotebookReply }> {
  requireCapability(await readCapabilities(ctx, host), "notebook.read", "the notebook");
  const { raw, value: v } = await ask(ctx, host, "notebook.read", {});
  if (typeof v.truncated !== "boolean" || !list(v.entries, (e): e is NotebookEntryLine => isObj(e) && str(e.id) && str(e.ticket) && strOrNull(e.event) && str(e.at) &&
    str(e.kind) && list(e.files, str) && str(e.title) && str(e.text) && typeof e.urgent === "boolean" && str(e.author))) throw unlike(host, "the notebook");
  return { raw, reply: v as unknown as NotebookReply };
}

// One version of a ticket's spec or split, whole (lot 4).
export async function readRevision(ctx: Context, host: LaptopHost, id: string, file: string, n: string): Promise<{ raw: string; reply: RevisionReply }> {
  const { raw, value: v } = await ask(ctx, host, "ticket.revision", { id, file: file as "spec" | "split", revision: Number(n) });
  const bad = () => unlike(host, "a version");
  if (v.ticket !== id || v.file !== file || v.revision !== Number(n) || !strOrNull(v.text) || !(v.items === null || list(v.items, splitItem)) ||
    !str(v.note) || !isIsoDate(v.at) || !(v.approvedAt === null || isIsoDate(v.approvedAt)) || !strOrNull(v.approvedBy)) throw bad();
  return { raw, reply: v as unknown as RevisionReply };
}

export async function readBrief(ctx: Context, host: LaptopHost, target: string): Promise<{ raw: string; reply: BriefSetReply | BriefFileReply }> {
  const { raw, value: v } = await ask(ctx, host, "brief.read", { path: target });
  const bad = () => unlike(host, "a brief");
  if (Object.hasOwn(v, "set")) {
    if (!str(v.set) || !list(v.files, (f): f is BriefSetReply["files"][number] => isObj(f) && str(f.path) && int(f.bytes) && typeof f.text === "boolean")) throw bad();
  } else if (!str(v.path) || !int(v.bytes) || !strOrNull(v.text)) {
    throw bad();
  }
  return { raw, reply: v as unknown as BriefSetReply | BriefFileReply };
}

// ---------------------------------------------------------------- forge tickets, forge ticket
// What both print (moved from commands/tickets.ts, plan des sous-projets, PR 2a).

export type ReadingOptions = { host?: string; json?: boolean; file?: "spec" | "answers" | "split" };

const p = (s: string) => printableText(s);

// What a prepared ticket waits for (lot 4), in words.
const PREPARATION_WAITS: Record<string, string> = {
  question: "waits for your answers to the Pilot's questions",
  "spec-approval": "waits for your approval of the spec", "split-approval": "waits for your approval of the split",
};
// "spec-request" (a ticket read before T-165 was deployed) waits for no gesture any more: the Pilot writes the spec.
const KNOWN_AWAITS = ["answer", "review", "merge", "spec-request"];

// What waits for the human, by order of precedence; null: nothing.
export function waitsFor(t: TicketLine): string | null {
  if (t.held) return "waits for you after three failed QAs";
  if (typeof t.awaits === "string" && Object.hasOwn(PREPARATION_WAITS, t.awaits)) return PREPARATION_WAITS[t.awaits]!;
  // A value of a newer host: shown as it is, never dropped.
  if (typeof t.awaits === "string" && !KNOWN_AWAITS.includes(t.awaits)) return `waits for you (${p(t.awaits)})`;
  if (t.waiting > 0) return `waits for ${t.waiting} ${t.waiting === 1 ? "answer" : "answers"}`;
  if (t.status === "human-review") return "waits for your review";
  if (t.status === "pr-review") return "waits for the merge";
  return null;
}

// What the ticket waits for (T-12), one clause; null: nothing. A ticket held back says so, which tells it from a
// `dev` ticket that waits for an executor.
// A wait that is satisfied says nothing in a line (T-28.2): it reads as a block. `detail` (one ticket's own page) keeps
// the trace of what it waited for; a ticket held back only by its mirror says that.
export function dependsNote(
  t: { dependsOn?: WaitLine[]; retained?: boolean; mirrorWait?: string | null; startsFrom?: StartsFrom | null }, detail = false,
): string | null {
  const on = t.dependsOn ?? [];
  if (on.length === 0) return null;
  // It does not wait for the merge: it starts from the other ticket's branch (T-23).
  // The ticket it waits for was cancelled: it stopped and asks the human; it does not start from that branch any more.
  const gone = on.find((x) => x.status === "cancelled");
  if (gone) return `${p(gone.id)} was cancelled: waits for your answer`;
  if (t.startsFrom && t.retained !== true && on.some((x) => !x.satisfied)) return `starts from ${p(t.startsFrom.ticket)}'s branch`;
  const list = on.map((x) => `${p(x.id)} ${x.satisfied ? "done" : p(x.status)}${x.parked === true ? " (paused)" : ""}`).join(", ");
  if (on.every((x) => x.satisfied)) {
    if (t.retained === true) return `held back, not launched: ${t.mirrorWait ? p(t.mirrorWait) : "its repository mirror is not up to date yet"}`;
    return detail ? `waited for ${list}` : null;
  }
  return `${t.retained === true ? "held back, not launched: " : ""}waits for ${list}`;
}

// The stage and the state the host gave, in one clause; null: an older host did not (the other notes then say what it waits for).
export function stageNote(t: Pick<TicketLine, "stage" | "state" | "stateReason" | "stateSince">): string | null {
  if (t.stage === undefined) return null;
  const why = t.stateReason ? ` (${p(t.stateReason.code)}${t.stateReason.id === undefined ? "" : ` ${p(t.stateReason.id)}`})` : "";
  const since = t.stateSince ? ` since ${p(t.stateSince)}` : "";
  return `stage ${p(t.stage)}${typeof t.state === "string" ? `, ${p(t.state)}${why}${since}` : ""}`;
}

// A ticket that waits for a deposit of the Pilot, with its place in the queue (T-161.1): "waits for the Pilot, rank 2"; null: it does not
// (an older host does not say it either).
export function pilotNote(t: { pilot?: PilotLine | null }): string | null {
  return t.pilot?.queued === true && t.pilot.rank !== undefined ? `waits for the Pilot, rank ${t.pilot.rank}` : null;
}

// The missions of the ticket that wait behind a pause (T-30), one clause; null: none do.
export function pausedNote(t: { paused?: PausedLine[] }): string | null {
  const on = t.paused ?? [];
  if (on.length === 0) return null;
  return on.map((x) => `${p(x.subtask)} waits: ${p(x.executor)} is paused by ${x.by === "human" ? "you" : "a preview"} since ${p(x.since)}`).join(", ");
}

// What a deposited review waits for (T-26), as `forge ticket` and `forge tickets` say it.
export const FIXES_WAITS: Record<string, string> = {
  replacement: "the end of the replacement", development: "the end of the current development", qa: "the QA delay",
  answer: "your answer to a request", creation: "the next orchestrator turn", closed: "closed: the ticket is over",
};
export const waitOf = (w: string | null | undefined): string => (w === null || w === undefined ? "the first safe moment" : (FIXES_WAITS[w] ?? w));

// Fixes of a human review deposited and not yet created (T-26), and what they wait for; null: none wait.
export function pendingNote(n: number | undefined, wait?: string | null): string | null {
  if (wait === "closed") return "review fixes deposited, never created: closed with the ticket";
  return n === undefined || n === 0 ? null : `${n} review ${n === 1 ? "fix" : "fixes"} deposited, waits for ${waitOf(wait)}`;
}

// Reviews of the human that were refused and wait to be redeposited or discarded (T-45); null: none.
export function refusedNote(n: number | undefined): string | null {
  return n === undefined || n === 0 ? null : `${n} review${n === 1 ? "" : "s"} refused, redeposit or discard`;
}

// Where the ticket stands against its base (conflicts and sync, §5.5); null: on its tip, or nothing to say.
export function baseNote(t: TicketLine): string | null {
  const b = t.baseBranch ?? "its base";
  if (t.base === "behind") return `behind ${p(b)}`;
  if (t.base === "rebasing") return `rebasing on ${p(b)}`;
  return null;
}

// What keeps a ticket from moving, one line each, indented under it: the
// orchestrator's text and, when it waits, the minutes to its next try.
export function stuckLines(problems: Stuck[] | undefined, now: number = Date.now()): string[] {
  return (problems ?? []).map((x) => {
    const at = x.retryAt === null ? NaN : Date.parse(x.retryAt);
    const wait = Number.isFinite(at) && at > now ? ` (next try in ${Math.ceil((at - now) / 60_000)} min)` : "";
    return `    stuck: ${p(x.text)}${wait}`;
  });
}

// A host or a control container that does not answer: exit 2, nothing on stdout. With --json,
// the host's answer line instead, as forge call prints it.
export async function guarded(ctx: Context, json: boolean | undefined, run: () => Promise<number>): Promise<number> {
  try {
    return await onProtocol(ctx, json, run);
  } catch (e) {
    if (!(e instanceof Unreachable)) throw e;
    ctx.err(e.message);
    return 2;
  }
}
