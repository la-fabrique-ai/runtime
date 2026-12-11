// What the screen shows, from what the runtime says. The runtime holds the
// state: its Pilot writes the spec and the split, its orchestrator hands each
// sub-task to an executor, its QA tests the stack. Nothing is invented here;
// what the runtime does not say yet stays empty.
import { machineName } from "../../src/services/herdr/machines.ts";
import { verdictsOf } from "../../../shared/src/ticket/verdicts.ts";
import { isCommentId } from "../../../shared/src/ticket/model.ts";
import type { Development, IssueSummary, MissionDetail, Plan, QaRun, Question, Request, Spec, Stage, TicketRun, TicketStep } from "./contract.ts";
import type { Member, Subtask, TicketLine, TicketWhole } from "./forge.ts";
import type { PrLine } from "../../src/services/git/sync-notes.ts";

const STATUS: Record<string, string> = {
  todo: "À faire", spec: "Préparation", dev: "Développement", qa: "Test",
  "human-review": "À relire", "pr-review": "PR à fusionner", done: "Terminé", cancelled: "Annulé",
};
const STAGE: Record<string, Stage> = { spec: "prepare", dev: "develop", qa: "test", "human-review": "validate", "pr-review": "validate", done: "validate" };

/** `opened`: the operator handed the ticket to Pilot, and the runtime has not moved it out of `todo` yet. */
export function stageOf(status: string, opened = false): Stage | undefined {
  return STAGE[status] ?? (status === "todo" && opened ? "prepare" : undefined);
}

/** What waits for the human comes first, in the order of docs/reading.md: held, then a question without an answer. */
function statusOf(line: Pick<TicketLine, "status"> & Partial<Pick<TicketLine, "held" | "waiting">>): string {
  if (line.held) return "Retenu : le test a échoué";
  if (line.waiting) return "Attend votre réponse";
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

export function issueOf(line: Pick<TicketLine, "id" | "title" | "status" | "problems"> & Partial<Pick<TicketLine, "held" | "waiting" | "awaits" | "waitingSince" | "sprint" | "rank">>, opened = false): IssueSummary {
  const waits = waitsOf(line);
  return { key: line.id, title: line.title, status: statusOf(line), missionStage: stageOf(line.status, opened), problems: screenProblems(line.problems),
    ...(line.sprint ? { sprint: { name: line.sprint.name, state: line.sprint.state } } : {}), ...(line.rank ? { rank: line.rank } : {}),
    // forge's time is the one of its own `awaits`: kept only when that is the reason given here (a held ticket's is its verdict's).
    ...(waits ? { waits, ...(line.waitingSince && (waits === line.awaits || waits === "held") ? { waitingSince: line.waitingSince } : {}) } : {}) };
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

/** A Markdown text as sections of passages: a heading opens a section, a blank line ends a passage. */
export function sections(text: string, source: string): Spec["sections"] {
  const out: Spec["sections"] = [];
  for (const block of text.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean)) {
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
        title: title || subtask.id, change: rest, how: "", covers: [],
        after: before ? [before] : [], minutes: 0, sensitive: false, parallel: { dev: 1, step: index + 1 },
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
      reports.set(comment.id, text);
      runs.set(comment.id, { at, report: text });
    } else if (comment.kind === "note") {
      const [decision] = verdictsOf([{
        ...comment, kind: "note", ticket: ticket.id, subtask: comment.subtask ?? null, gesture: null, by: null,
      }]);
      if (!decision) continue;
      // Older hosts omit reportId. An explicit null means this pass has no report.
      const published = reportIds.get(decision.event);
      const id = published === undefined ? lastReport : published;
      const run: QaRun = { at, verdict: decision.verdict, note: text };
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
  id: q.id, text: q.text, context: q.context ?? "", proposals: q.recommended !== null ? [q.recommended] : [], replies: [],
  ...(q.answer !== null ? { answer: q.answer } : {}), revision: q.revision,
});
const request = (r: TicketWhole["requests"][number]): Request => ({
  id: r.id, from: "dev", ticketId: r.subtask!, text: r.text, context: "", choices: r.recommended ? [r.recommended] : [],
  ...(r.answer !== null ? { answer: r.answer } : {}),
});

export function missionOf(whole: TicketWhole, stage: Stage, seen: Seen, team: Member[], host?: string): MissionDetail {
  const { ticket, mission } = whole;
  const subtasks = whole.subtasks.filter((s): s is LiveSubtask => s.status !== "cancelled").sort((a, b) => a.position - b.position || a.rank - b.rank);
  // The executors' requests, each tied to a sub-task (even one later cancelled); the Pilot's questions are the preparation's.
  const ofSubtask = (r: TicketWhole["requests"][number]) => r.subtask !== null;
  const control = team.find((m) => m.kind === "control" && m.present);
  const detail: MissionDetail = {
    issueKey: ticket.id, title: ticket.title, stage, host, details: [], questions: (whole.preparation?.questions ?? []).map(question),
    qaRuns: qaRunsOf(whole), problems: screenProblems(whole.problems),
  };
  if (ticket.status === "human-review") detail.delivery = whole.held ? "held" : "human-review";
  if (ticket.status === "pr-review") detail.delivery = "pr-review";
  if (host && control && ["idle", "working", "blocked", "done"].includes(control.session)) {
    detail.pilotTerminal = { machine: machineName(host, control.name), name: "agent" };
  }
  if (mission.spec !== null) {
    detail.spec = { version: 1, note: "", sections: sections(mission.spec, "Pilot"), requests: [], ...(subtasks.length || stage !== "prepare" ? { validated: true } : {}) };
  }
  if (subtasks.length) detail.plan = planOf(subtasks);
  if (stage === "prepare" && control?.session === "working" && !subtasks.length) detail.pilotBusy = mission.spec === null ? "questions" : mission.split === null ? "spec" : "split";
  if (subtasks.length && (stage !== "prepare" || subtasks.some((s) => s.status !== "ready"))) {
    const development: Development = { tickets: subtasks.flatMap((s) => runOf(s, seen, team) ?? []), requests: whole.requests.filter(ofSubtask).map(request) };
    detail.development = development;
  }
  return detail;
}
