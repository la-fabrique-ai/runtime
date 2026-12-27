// The queue of the page « Équipe » as data, with no Herdr, and shared with the view « Dépendances »: the tickets in progress and waiting (not done, not
// cancelled), in the order « Par priorité » gives, what holds each one, the chain a gesture of the human holds, and the gesture that holds the most.
// Everything comes from the host's closed words and numbers (`ticketState`, `dependsOn`, `priority`): never from a title. The order is the effective
// priority (1 the most urgent, 0 the last), then the ticket's number ascending: no creation date is read, and the numbers grow with time.
import type { IssueSummary } from "../../engine/contract.ts";
import { categoryOf, isOpen } from "../../../../shared/src/console-engine/ticket-category.ts";
import { stateOf } from "../../../../shared/src/console-engine/ticket-state.ts";
import { urgency } from "../../../../shared/src/ticket/effective-priority.ts";
import { numberOf } from "../tickets/row.ts";
import { reasonInfo } from "../you/reasons.ts";
import { cutTitle } from "./branch-ticket.ts";

/** What holds a ticket: another ticket (and the status it has reached), a free executor, or a gesture of the human. */
export type Hold =
  | { kind: "ticket"; key: string; status: string }
  | { kind: "executor" }
  | { kind: "human"; code: string | null; verb: string; known: boolean };

export type Pill = "running" | "you" | "held" | "next" | "waiting" | "unknown";

export type QueueEntry = {
  key: string;
  number: number;
  title: string;
  /** The priority that orders it: its effective priority (1 the most urgent, 0 none). */
  priority: number;
  group: "running" | "waiting";
  /** 1-based place in the list. */
  rank: number;
  holds: Hold[];
  pill: Pill;
};

/** The one gesture of the human that holds the most tickets: its ticket, the gesture, and the tickets behind it, in the list's order. */
export type Banner = { key: string; code: string | null; verb: string; known: boolean; count: number; behind: string[] };

export type QueueModel = { entries: QueueEntry[]; banner: Banner | null; next: string | null; empty: boolean };

export const QUEUE_TITLE_MAX = 90;

const priorityOf = (issue: IssueSummary): number => issue.effectivePriority?.priority ?? issue.priority ?? 0;
const byOrder = (a: IssueSummary, b: IssueSummary): number => urgency(priorityOf(a)) - urgency(priorityOf(b)) || numberOf(a.key) - numberOf(b.key) || a.key.localeCompare(b.key);

/** The tickets that wait, directly or through others, for `key`: the ones the dependencies of the list, not yet satisfied, lead to it. */
export function chainOf(key: string, issues: readonly IssueSummary[]): string[] {
  const waiters = new Map<string, string[]>();
  for (const issue of issues) for (const on of issue.dependsOn ?? []) if (!on.satisfied) waiters.set(on.key, [...(waiters.get(on.key) ?? []), issue.key]);
  const seen = new Set<string>([key]);
  const stack = [...(waiters.get(key) ?? [])];
  while (stack.length > 0) {
    const next = stack.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    stack.push(...(waiters.get(next) ?? []));
  }
  seen.delete(key);
  return [...seen];
}

export function queueOf(all: readonly IssueSummary[]): QueueModel {
  const issues = all.filter((i) => isOpen(categoryOf(i)));
  const ordered = [...issues].sort(byOrder);
  const asked = new Map<string, Extract<Hold, { kind: "human" }>>();
  for (const issue of ordered) {
    const state = stateOf(issue);
    if (state.state !== "you") continue;
    const { info, known } = reasonInfo(state.reason);
    asked.set(issue.key, { kind: "human", code: state.reason?.code ?? null, verb: info.verb, known });
  }
  const holdsOf = (issue: IssueSummary): Hold[] => {
    const holds: Hold[] = [];
    const human = asked.get(issue.key);
    if (human) holds.push(human);
    for (const on of issue.dependsOn ?? []) if (!on.satisfied) holds.push({ kind: "ticket", key: on.key, status: on.status });
    // Nothing else holds a ticket that waits and is not retained: it waits for an executor to be free.
    if (holds.length === 0 && categoryOf(issue) === "waiting") holds.push({ kind: "executor" });
    return holds;
  };
  const running = ordered.filter((i) => categoryOf(i) === "running");
  const rest = ordered.filter((i) => categoryOf(i) !== "running");
  // « Next »: the first waiting ticket nothing holds but a free executor. It is where the line stands, not an order to start.
  const next = rest.find((i) => { const h = holdsOf(i); return categoryOf(i) === "waiting" && h.length === 1 && h[0]!.kind === "executor" && i.retained !== true; })?.key ?? null;
  const entries: QueueEntry[] = [...running, ...rest].map((issue, index) => {
    const category = categoryOf(issue);
    const holds = holdsOf(issue);
    const pill: Pill = category === "running" ? "running" : asked.has(issue.key) ? "you" : issue.key === next ? "next"
      : holds.some((h) => h.kind === "ticket") || issue.retained === true ? "held" : category === "unknown" ? "unknown" : "waiting";
    return { key: issue.key, number: numberOf(issue.key), title: cutTitle(issue.title, QUEUE_TITLE_MAX), priority: priorityOf(issue), group: category === "running" ? "running" : "waiting", rank: index + 1, holds, pill };
  });
  const place = new Map(entries.map((e) => [e.key, e.rank]));
  let banner: Banner | null = null;
  for (const [key, human] of asked) {
    const behind = chainOf(key, issues).sort((a, b) => (place.get(a) ?? 0) - (place.get(b) ?? 0));
    const better = banner === null || behind.length > banner.count || (behind.length === banner.count && numberOf(key) < numberOf(banner.key));
    if (behind.length > 0 && better) banner = { key, code: human.code, verb: human.verb, known: human.known, count: behind.length, behind };
  }
  return { entries, banner, next, empty: entries.length === 0 };
}
