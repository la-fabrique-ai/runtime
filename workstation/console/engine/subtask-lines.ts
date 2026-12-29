// T-171.2: what the page of a ticket draws of its sub-tasks and of its journal, read from what the host already gives (`ticket.read`): the sub-tasks with their
// runs and the reports the forge wrote for them, and the dated marks (pause, change asked, « pass now »). Nothing is invented: a sub-task with no run has
// no duration, a report is filed under a sub-task only when its first line names it, and every text is an agent's or the host's: cleaned and bounded here
// (the screen cleans nothing).
import { INVISIBLE, stripHidden } from "../../../shared/src/safe-text/title.ts";
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import { closedOf } from "../../../shared/src/ticket/pr-closing.ts";
import type { Comment } from "../../../shared/src/ticket/model.ts";
import type { SubtaskLine, TicketMarks } from "./contract.ts";
import type { TicketWhole } from "./forge.ts";

const REPORT_FIRST_LINE = /^\[forge report\] (\S+)$/;
const REPORT_TEXT = 8_192;
const LINE_TEXT = 300;
const LINES_MAX = 60;

const line = (text: unknown, max: number): string => stripHidden(String(text ?? "").replace(/\s+/g, " ")).trim().slice(0, max);
const seconds = (from: string, to: string): number | null => {
  const a = Date.parse(from), b = Date.parse(to);
  return Number.isNaN(a) || Number.isNaN(b) || b < a ? null : Math.round((b - a) / 1000);
};

/** The forge's own reports by sub-task: the last one wins. A comment of a person or of the Pilot is never a report, whatever its first line says. */
function reportsOf(comments: TicketWhole["comments"]): Map<string, { at: string; text: string }> {
  const reports = new Map<string, { at: string; text: string }>();
  for (const c of comments) {
    if (c.kind !== "note" || c.author === "pilot" || c.author === "peer" || c.author === "human") continue;
    const lines = String(c.text).split("\n");
    const id = REPORT_FIRST_LINE.exec(lines[0] ?? "")?.[1];
    if (id === undefined) continue;
    reports.set(id, { at: line(c.at, 40), text: printableText(lines.slice(1).join("\n").replace(/\r\n?/g, "\n")).replace(INVISIBLE, "").trim().slice(0, REPORT_TEXT) });
  }
  return reports;
}

/**
 * T-221.3: where the pull request of each sub-task stands when it has no object. `to-close`: the host says it (`prsToClose` of ticket.read, only with the capability);
 * `closed`: the control noted its closure (a `[forge pr] closed:` note of the orchestrator, read by the shared parser; a merged one is not closed). Nothing else.
 */
function prStates(whole: Pick<TicketWhole, "subtasks" | "comments" | "prsToClose">): Map<string, "to-close" | "closed"> {
  const out = new Map<string, "to-close" | "closed">();
  const noted = closedOf(whole.comments.map((c) => ({ id: c.id, ticket: "", author: c.author, kind: c.kind, subtask: c.subtask ?? null, at: c.at, text: c.text, gesture: null, by: null }) as Comment));
  for (const s of whole.subtasks) {
    const state = s.pr === null ? undefined : noted.get(`${s.id} ${s.pr}`);
    if (state === "closed" || state === "already-closed") out.set(s.id, "closed");
  }
  for (const p of whole.prsToClose ?? []) {
    const id = typeof p === "object" && p !== null ? (p as { subtask?: unknown }).subtask : undefined;
    if (typeof id === "string" && !out.has(id)) out.set(id, "to-close");
  }
  return out;
}

/** One line per sub-task that is not cancelled, and per cancelled one whose pull request is to close or closed, in the order of the stack. The duration is the sum of the runs the host ended, and `since` the start of the one still open. */
export function subtaskLinesOf(whole: Pick<TicketWhole, "subtasks" | "comments"> & Partial<Pick<TicketWhole, "prsToClose">>): SubtaskLine[] {
  const reports = reportsOf(whole.comments);
  const prs = prStates(whole);
  return whole.subtasks.filter((s) => s.status !== "cancelled" || prs.has(s.id)).sort((a, b) => a.position - b.position || a.rank - b.rank).slice(0, LINES_MAX).map((s) => {
    const runs = s.runs ?? [];
    const ended = runs.flatMap((r) => (r.endedAt === null ? [] : seconds(r.startedAt, r.endedAt) ?? []));
    const open = runs.find((r) => r.endedAt === null);
    const last = runs.at(-1);
    const report = reports.get(s.id);
    const title = s.title === undefined || s.title === null || s.title === "" ? s.id : line(s.title, LINE_TEXT);
    return {
      id: line(s.id, 40), title, repository: line(s.repository, 80), kind: s.kind, status: s.status,
      ...(last !== undefined ? { executor: line(last.executor, 80) } : {}),
      ...(runs.length > 0 ? { seconds: ended.reduce((a, b) => a + b, 0) } : {}),
      ...(open !== undefined ? { since: line(open.startedAt, 40) } : {}),
      ...(report !== undefined ? { report } : {}),
      ...(prs.has(s.id) ? { pr: prs.get(s.id) } : {}),
      ...(typeof s.resolves === "string" && s.resolves !== "" ? { resolves: line(s.resolves, 40) } : {}),
    };
  });
}

/** The dated marks the host gives: who paused the ticket and when, the change asked, the « pass now ». Absent from an older host: nothing. */
export function marksOf(whole: Pick<TicketWhole, "parked" | "changing" | "pass">): TicketMarks | undefined {
  const marks: TicketMarks = {};
  if (whole.parked != null) marks.parked = { by: line(whole.parked.by, 80), at: line(whole.parked.at, 40) };
  if (whole.changing != null) marks.changing = { by: line(whole.changing.by, 80), at: line(whole.changing.at, 40), file: whole.changing.file, revision: whole.changing.revision };
  if (whole.pass != null) marks.pass = { by: line(whole.pass.by, 80), at: line(whole.pass.at, 40) };
  return Object.keys(marks).length === 0 ? undefined : marks;
}
