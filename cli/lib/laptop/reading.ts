// What the host answers about the tickets and the briefs (briefs spec, §6.6,
// docs/reading.md): one JSON line, version 1, read by `forge tickets`,
// `forge ticket` and `forge briefs show`, and by the screens of Herdr App. Each
// reply is checked field by field before anything is shown.
import { isCommentId, isExecutorName, isIsoDate, isSeq, isSubtaskId, isTitle, RUN_KINDS, RUN_OUTCOMES } from "../tickets/model.ts";
import { ForgeError, type Context } from "../context.ts";
import { VersionMismatch } from "../diagnostic.ts";
import { printableText } from "../printable.ts";
import { remoteExec } from "./remote.ts";
import type { LaptopHost } from "./state.ts";

export type TicketLine = {
  id: string; title: string; status: string; priority: number; waiting: number; held: boolean; lastQa: "ok" | "ko" | null;
  prs: string[]; subtasks: { ready: number; inDev: number; done: number; cancelled: number };
  // Conflicts and sync (§5.5): absent from an older host.
  base?: "current" | "behind" | "rebasing" | null; baseBranch?: string | null; repository?: string | null;
  // What keeps the ticket from moving at the orchestrator's last turn (first install, §6.1).
  problems?: Stuck[];
  // What the ticket waits for from the human, and who works on it (#240).
  heldReason?: HeldReason | null;
  // A value this forge does not know (a newer host) is kept and shown as it is (lot 4).
  awaits?: string | null;
  working?: { subtask: string; executor: string | null; kind: "dev" | "rebase" | "qa" }[];
  // Its repositories, by their name in the project (first install, the maintainer's review of #234).
  repositories?: string[];
  // Its last change, and since when it waits for the human (#240, lot 3): absent from an older host.
  updatedAt?: string | null; waitingSince?: string | null;
  // The name the screen that created it gave (decision 96); absent from an older host.
  createdBy?: string | null;
  // Its sprint and its rank in the backlog, as its ticket manager says them (the Studio bridge); absent from an older host.
  sprint?: { name: string; state: string } | null; rank?: string | null;
  // A ticket prepared on a screen (lot 4): its phase until its launch, and who owes the next step; absent from an older host.
  preparing?: string | null; pilot?: PilotLine | null;
};
export type PilotLine = { state: "working" | "waiting"; on: "questions" | "spec" | "split" | null; since: string };
export type VersionLine = { revision: number; writtenAt: string; note: string; approvedAt: string | null; approvedBy: string | null };
export type SplitItemLine = { repository: string; title: string; text: string; covers: string[] };
export type PreparationLine = {
  phase: string; since: string; openedBy: string | null; interviewEnded: boolean; pilot: PilotLine;
  questions: { id: string; text: string; context: string | null; recommended: string | null; answer: string | null; revision: number;
    at: string; answeredAt: string | null; answeredBy: string | null }[];
  spec: { revisions: VersionLine[]; text: string | null };
  split: { revisions: VersionLine[]; items: SplitItemLine[] | null };
};
export type RevisionReply = {
  version: 1; ticket: string; file: "spec" | "split"; revision: number; text: string | null; items: SplitItemLine[] | null;
  note: string; at: string; approvedAt: string | null; approvedBy: string | null;
};
// `code`: what the human must do (#240, lot 3), from an open list (docs/reading.md); absent from an older host.
export type Stuck = { code?: string; text: string; retryAt: string | null };
export type TicketsReply = { version: 1; tickets: TicketLine[]; problems: string[] };
export type TicketWhole = {
  version: 1;
  // `updatedAt`: absent from an older host.
  ticket: {
    id: string; title: string; description: string; status: string; priority: number; repositories: { name: string; base: string }[]; updatedAt?: string | null;
    createdBy?: string | null;
  };
  held: boolean; lastQa: "ok" | "ko" | null;
  // What it waits for from the human, and since when (#240, lot 3); absent from an older host.
  awaits?: string | null; waitingSince?: string | null;
  // Why the ticket is held (#240); absent from an older host.
  heldReason?: HeldReason | null;
  // Where its stack stands against its base, as in the list (#240, lot 2); absent from an older host.
  base?: "current" | "behind" | "rebasing" | null; baseBranch?: string | null; repository?: string | null;
  briefs: { path: string; hash: string | null; present: boolean }[];
  subtasks: {
    id: string; repository: string; position: number; rank: number; status: string; kind: string; fixes: string | null;
    reason: string | null; branch: string | null; pr: string | null; text: string;
    // Its title and its runs, oldest first (#240, lot 3); absent from an older host.
    title?: string | null; runs?: RunLine[];
  }[];
  requests: { id: string; subtask: string; text: string; recommended: string | null; answer: string | null }[];
  // `subtask`: the sub-task a comment is about, or null (#240, lot 2); absent from an older host.
  // `gesture` and `by`: a human's text on a screen (lot 4); absent from an older host.
  comments: { id: string; author: string; kind: string; subtask?: string | null; at: string; text: string; gesture?: string | null; by?: string | null }[];
  mission: { spec: string | null; answers: string | null; split: string | null };
  problems?: Stuck[];
  // Each QA pass, oldest first (#240); absent from an older host.
  qa?: QaPass[];
  // A ticket prepared on a screen (lot 4), null for one prepared in the terminal; absent from an older host.
  preparation?: PreparationLine | null;
};
export type RunLine = {
  id: string; executor: string; kind: "dev" | "rebase" | "qa"; startedAt: string; endedAt: string | null; outcome: "done" | "released" | "asked" | null;
};
export type QaPass = {
  verdict: "ok" | "ko"; event: number; outcome: "fixes" | "held for the human" | "to human review"; at: string;
  subtask: string | null; ran: string[]; defects: { subtask: string | null; text: string }[]; fixes: string[];
  // The qa-report comment of the same pass; absent from an older host.
  reportId?: string | null;
};
// Why a held ticket is held: a second QA in a row found defects, or the QA said ko without naming one.
export type HeldReason = "two-kos" | "no-defect";
const heldReasonOk = (v: unknown) => v === undefined || v === null || v === "two-kos" || v === "no-defect";
export type BriefSetReply = { version: 1; set: string; files: { path: string; bytes: number; text: boolean }[] };
export type BriefFileReply = { version: 1; path: string; bytes: number; text: string | null };

// A host that does not answer, or whose control container does not: the
// command exits 2 and prints nothing that looks like data.
export class Unreachable extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string";
const strOrNull = (v: unknown): v is string | null => v === null || typeof v === "string";
const int = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const qa = (v: unknown) => v === null || v === "ok" || v === "ko";
const list = <T>(v: unknown, each: (x: unknown) => x is T): v is T[] => Array.isArray(v) && v.every(each);
const has = (o: Obj, keys: string[]) => keys.every((k) => Object.hasOwn(o, k));

// The host's line, run over SSH. Exit 1 is a refusal (its message); any other
// failure, the host or its control container not answering.
async function ask(ctx: Context, host: LaptopHost, argv: string[], what: string): Promise<{ raw: string; value: Obj }> {
  const r = await remoteExec(ctx, host, ["forge", "team", ...argv]);
  const said = printableText(r.stderr.trim());
  if (r.code === 1) throw new ForgeError(said || `${host.name} refused`);
  if (r.code !== 0) throw new Unreachable(said || `${host.name} does not answer (exit code ${r.code})`);
  const raw = r.stdout.trim().split("\n").at(-1) ?? "";
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new ForgeError(`${host.name} answered something that is not ${what}`);
  }
  if (!isObj(value)) throw new ForgeError(`${host.name} answered something that is not ${what}`);
  if (value.version !== 1) {
    throw new VersionMismatch(`${host.name} answers version ${JSON.stringify(value.version)} of ${what}, not 1: update forge on this machine or on ${host.name}`, 1, value.version ?? null);
  }
  return { raw, value };
}

// Le préfixe des tickets se règle (project.tickets.prefix) : isSubtaskId.
const EXECUTOR = /^agent-executor-[1-9][0-9]*$/;
const subtaskId = isSubtaskId;
const working = (w: unknown) => isObj(w) && subtaskId(w.subtask) && (w.executor === null || (str(w.executor) && EXECUTOR.test(w.executor))) &&
  (w.kind === "dev" || w.kind === "rebase" || w.kind === "qa");
const qaPass = (p: unknown): p is QaPass => isObj(p) && (p.verdict === "ok" || p.verdict === "ko") && int(p.event) &&
  (p.outcome === "fixes" || p.outcome === "held for the human" || p.outcome === "to human review") && str(p.at) &&
  (p.subtask === null || subtaskId(p.subtask)) && list(p.ran, str) && list(p.fixes, subtaskId) &&
  list(p.defects, (d): d is QaPass["defects"][number] => isObj(d) && (d.subtask === null || subtaskId(d.subtask)) && str(d.text)) &&
  (p.reportId === undefined || p.reportId === null || isCommentId(p.reportId));

// Where a stack stands against its base (§5.5): absent from an older host.
const baseOk = (t: Obj) => (t.base === undefined || t.base === null || t.base === "current" || t.base === "behind" || t.base === "rebasing") &&
  (t.baseBranch === undefined || strOrNull(t.baseBranch)) && (t.repository === undefined || strOrNull(t.repository));

// A date, null, or absent (an older host).
const dateOk = (v: unknown) => v === undefined || v === null || isIsoDate(v);
// A value of awaits by its form: a newer host may give one this forge does not know (lot 4), shown as it is.
const awaitsOk = (v: unknown) => v === undefined || v === null || (typeof v === "string" && /^[a-z][a-z-]{0,39}$/.test(v));
const pilotOk = (p: unknown): p is PilotLine => isObj(p) && (p.state === "working" || p.state === "waiting") &&
  (p.on === null || p.on === "questions" || p.on === "spec" || p.on === "split") && isIsoDate(p.since);
const PHASE = /^[a-z][a-z-]{0,39}$/;
const versionLine = (r: unknown): r is VersionLine => isObj(r) && int(r.revision) && isIsoDate(r.writtenAt) && str(r.note) &&
  (r.approvedAt === null || isIsoDate(r.approvedAt)) && strOrNull(r.approvedBy);
const splitItem = (x: unknown): x is SplitItemLine => isObj(x) && str(x.repository) && str(x.title) && str(x.text) && list(x.covers, str);
const preparationOk = (p: unknown): boolean => p === undefined || p === null || (isObj(p) && str(p.phase) && PHASE.test(p.phase) &&
  isIsoDate(p.since) && strOrNull(p.openedBy) && typeof p.interviewEnded === "boolean" && pilotOk(p.pilot) &&
  list(p.questions, (q): q is PreparationLine["questions"][number] => isObj(q) && str(q.id) && str(q.text) && strOrNull(q.context) &&
    strOrNull(q.recommended) && strOrNull(q.answer) && int(q.revision) && isIsoDate(q.at) && (q.answeredAt === null || isIsoDate(q.answeredAt)) &&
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

const ticketLine = (t: unknown): t is TicketLine => isObj(t) &&
  has(t, ["id", "title", "status", "priority", "waiting", "held", "lastQa", "prs", "subtasks"]) &&
  str(t.id) && str(t.title) && str(t.status) && int(t.priority) && int(t.waiting) && typeof t.held === "boolean" && qa(t.lastQa) &&
  list(t.prs, str) && isObj(t.subtasks) && ["ready", "inDev", "done", "cancelled"].every((k) => int((t.subtasks as Obj)[k])) &&
  baseOk(t) &&
  (t.repositories === undefined || list(t.repositories, str)) &&
  awaitsOk(t.awaits) && dateOk(t.updatedAt) && dateOk(t.waitingSince) && (t.createdBy === undefined || strOrNull(t.createdBy)) &&
  (t.sprint === undefined || t.sprint === null || (isObj(t.sprint) && str(t.sprint.name) && str(t.sprint.state))) &&
  (t.rank === undefined || strOrNull(t.rank)) &&
  (t.working === undefined || (Array.isArray(t.working) && t.working.every(working))) &&
  (t.problems === undefined || list(t.problems, stuck)) && heldReasonOk(t.heldReason) &&
  (t.preparing === undefined || t.preparing === null || (str(t.preparing) && PHASE.test(t.preparing))) &&
  (t.pilot === undefined || t.pilot === null || pilotOk(t.pilot));

export async function readTickets(ctx: Context, host: LaptopHost, statuses: string[]): Promise<{ raw: string; reply: TicketsReply }> {
  const { raw, value } = await ask(ctx, host, ["tickets-read", ...statuses], "a list of tickets");
  if (!list(value.tickets, ticketLine) || !list(value.problems, str)) throw new ForgeError(`${host.name} answered something that is not a list of tickets`);
  return { raw, reply: value as unknown as TicketsReply };
}

export async function readTicketWhole(ctx: Context, host: LaptopHost, id: string): Promise<{ raw: string; reply: TicketWhole }> {
  const { raw, value: v } = await ask(ctx, host, ["ticket-read", id], "a ticket");
  const bad = () => new ForgeError(`${host.name} answered something that is not a ticket`);
  const t = v.ticket;
  if (!isObj(t) || !str(t.id) || !str(t.title) || !str(t.description) || !str(t.status) || !int(t.priority) ||
    !list(t.repositories, (r): r is { name: string; base: string } => isObj(r) && str(r.name) && str(r.base)) || !dateOk(t.updatedAt) ||
    !(t.createdBy === undefined || strOrNull(t.createdBy))) throw bad();
  if (typeof v.held !== "boolean" || !qa(v.lastQa) || !heldReasonOk(v.heldReason) || !baseOk(v) || !awaitsOk(v.awaits) || !dateOk(v.waitingSince)) throw bad();
  if (!list(v.briefs, (b): b is TicketWhole["briefs"][number] => isObj(b) && str(b.path) && strOrNull(b.hash) && typeof b.present === "boolean")) throw bad();
  if (!list(v.subtasks, (s): s is TicketWhole["subtasks"][number] => isObj(s) && str(s.id) && str(s.repository) && int(s.position) && int(s.rank) &&
    str(s.status) && str(s.kind) && strOrNull(s.fixes) && strOrNull(s.reason) && strOrNull(s.branch) && strOrNull(s.pr) && str(s.text) &&
    (s.title === undefined || s.title === null || isTitle(s.title)) && (s.runs === undefined || list(s.runs, runLine)))) throw bad();
  if (!list(v.requests, (r): r is TicketWhole["requests"][number] => isObj(r) && str(r.id) && str(r.subtask) && str(r.text) &&
    strOrNull(r.recommended) && strOrNull(r.answer))) throw bad();
  if (!list(v.comments, (c): c is TicketWhole["comments"][number] => isObj(c) && str(c.id) && str(c.author) && str(c.kind) && str(c.at) && str(c.text) &&
    (c.subtask === undefined || c.subtask === null || isSubtaskId(c.subtask)) &&
    (c.gesture === undefined || strOrNull(c.gesture)) && (c.by === undefined || strOrNull(c.by)))) throw bad();
  if (!preparationOk(v.preparation)) throw bad();
  if (v.qa !== undefined && !list(v.qa, qaPass)) throw bad();
  if (v.problems !== undefined && !list(v.problems, stuck)) throw bad();
  const m = v.mission;
  if (!isObj(m) || !strOrNull(m.spec) || !strOrNull(m.answers) || !strOrNull(m.split)) throw bad();
  return { raw, reply: v as unknown as TicketWhole };
}

// One version of a ticket's spec or split, whole (lot 4).
export async function readRevision(ctx: Context, host: LaptopHost, id: string, file: string, n: string): Promise<{ raw: string; reply: RevisionReply }> {
  const { raw, value: v } = await ask(ctx, host, ["revision-read", id, file, n], "a version");
  const bad = () => new ForgeError(`${host.name} answered something that is not a version`);
  if (v.ticket !== id || v.file !== file || v.revision !== Number(n) || !strOrNull(v.text) || !(v.items === null || list(v.items, splitItem)) ||
    !str(v.note) || !isIsoDate(v.at) || !(v.approvedAt === null || isIsoDate(v.approvedAt)) || !strOrNull(v.approvedBy)) throw bad();
  return { raw, reply: v as unknown as RevisionReply };
}

export async function readBrief(ctx: Context, host: LaptopHost, target: string): Promise<{ raw: string; reply: BriefSetReply | BriefFileReply }> {
  const { raw, value: v } = await ask(ctx, host, ["brief-read", target], "a brief");
  const bad = () => new ForgeError(`${host.name} answered something that is not a brief`);
  if (Object.hasOwn(v, "set")) {
    if (!str(v.set) || !list(v.files, (f): f is BriefSetReply["files"][number] => isObj(f) && str(f.path) && int(f.bytes) && typeof f.text === "boolean")) throw bad();
  } else if (!str(v.path) || !int(v.bytes) || !strOrNull(v.text)) {
    throw bad();
  }
  return { raw, reply: v as unknown as BriefSetReply | BriefFileReply };
}
