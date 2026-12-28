// The Pilot's queue, read from the host's list of tickets (no verb of its own): the lines that carry `pilot.queued`, in the order of `pilot.rank`, which the
// orchestrator computes (priority, age of what is awaited, id): this page never reorders. The ticket the Pilot works on now is the line whose `pilot.state` is
// working. A host whose lines carry no `pilot` at all says nothing of it: the queue is then « not available », and the rest of the page goes on. No Herdr in it.
import type { IssueSummary } from "../../engine/contract.ts";

export type QueueLine = { key: string; title: string; on: string | null; since: string; rank: number };
export type QueueModel = { kind: "reading" } | { kind: "unavailable" } | { kind: "ready"; lines: QueueLine[]; working: QueueLine | null };

/** A title is cleaned by the engine; the screen only bounds it, so a long one never moves what is next to it. */
export const TITLE_MAX = 80;
export const cut = (text: string, max: number = TITLE_MAX): string => {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
};

const lineOf = (issue: IssueSummary, rank: number): QueueLine => ({ key: issue.key, title: cut(issue.title), on: issue.pilot?.on ?? null, since: issue.pilot?.since ?? "", rank });

export function queueModel(issues: IssueSummary[] | null): QueueModel {
  if (issues === null) return { kind: "reading" };
  if (issues.length > 0 && issues.every((i) => i.pilot === undefined)) return { kind: "unavailable" };
  const lines = issues.flatMap((i) => (i.pilot?.queued === true && typeof i.pilot.rank === "number" ? [lineOf(i, i.pilot.rank)] : []))
    .sort((a, b) => a.rank - b.rank || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const workingIssue = issues.filter((i) => i.pilot?.state === "working").sort((a, b) => (a.pilot?.rank ?? Infinity) - (b.pilot?.rank ?? Infinity) || (a.key < b.key ? -1 : 1))[0];
  // The ticket worked on is the first of the queue when the queue says it; else the one the host marks as worked on (a ticket that is no longer in the queue).
  const working = workingIssue === undefined ? null : lines.find((l) => l.key === workingIssue.key) ?? lineOf(workingIssue, workingIssue.pilot?.rank ?? 0);
  return { kind: "ready", lines, working };
}
