// What a brief became, from the tickets that cite it (T-196): one category, exclusive, and the count of tickets by stage. The engine counts with it (the
// search's tabs) and the screen shows it, so the two agree. The rule that says a ticket waits for the human is the one of « À vous » (`categoryOf`, with the
// console's fallback of T-192): never a second one. A ticket whose place is not known is counted « unknown »: it never makes a brief « done », and it is
// said, never read as « nothing waits ».
import { categoryOf } from "./ticket-category.ts";
import { isKnownStatus, stageOf, type Stated } from "./ticket-state.ts";

/** What of a ticket the rule reads: the fields of the list's line, as `briefs.tickets` gives them (`problems` is a count). */
export type SummaryTicket = {
  key: string;
  status: string;
  ticketStage?: string;
  ticketState?: string;
  stateReason?: { code: string; id?: string };
  waits?: string;
  problems?: number;
  phase?: string;
  missionStage?: string;
};

/** In the order they are tried: the first that holds is the brief's. */
export const BRIEF_CATEGORIES = ["awaits", "running", "done", "none"] as const;
export type BriefCategory = (typeof BRIEF_CATEGORIES)[number];

export type BriefSummary = {
  category: BriefCategory;
  /** How many tickets cite the brief. */
  tickets: number;
  /** Those that wait for the human (the rule of « À vous »). */
  awaiting: number;
  /** The first of them that waits (the lowest number), for the gesture « Ouvrir <le ticket> »; null when none waits. */
  awaitingKey: string | null;
  /** Those not finished (waiting for the human included). */
  open: number;
  /** Those finished or cancelled. */
  finished: number;
  /** Those whose place is not known: counted, never finished and never « nothing waits ». */
  unknown: number;
  /** The open tickets by stage, in the order of the process; a ticket with no stage is under `null`. */
  byStage: { stage: string | null; count: number }[];
  /** The number of the last (highest) ticket, for the sort of a page that has no date. */
  lastTicket: number | null;
};

const ORDER = ["request", "need", "spec", "plan", "ready", "development", "qa", "review", "pull-request"];

const numberOf = (key: string): number | null => {
  const found = /(\d{1,9})$/.exec(key);
  return found === null ? null : Number(found[1]);
};

const statedOf = (t: SummaryTicket): Stated => ({
  ...(t.ticketStage === undefined ? {} : { ticketStage: t.ticketStage }), ...(t.ticketState === undefined ? {} : { ticketState: t.ticketState }),
  ...(t.stateReason === undefined ? {} : { stateReason: t.stateReason }), ...(t.waits === undefined ? {} : { waits: t.waits }),
  ...(t.problems === undefined ? {} : { problems: Array.from({ length: t.problems }) }),
  ...(t.phase === undefined ? {} : { phase: t.phase }), ...(t.missionStage === undefined ? {} : { missionStage: t.missionStage }),
});

export function summaryOf(tickets: readonly SummaryTicket[]): BriefSummary {
  let awaiting = 0, finished = 0, unknown = 0;
  const stages = new Map<string | null, number>();
  let last: number | null = null;
  let awaitingKey: { key: string; n: number | null } | null = null;
  for (const t of tickets) {
    const n = numberOf(t.key);
    if (n !== null && (last === null || n > last)) last = n;
    const category = categoryOf(statedOf(t));
    if (category === "done" || category === "cancelled") { finished += 1; continue; }
    // A state the host did not give and a status word this console does not know: where the ticket stands is not known.
    const notKnown = category === "unknown" || (t.ticketState === undefined && t.ticketStage === undefined && !isKnownStatus(t.status));
    if (category === "you") {
      awaiting += 1;
      if (awaitingKey === null || (n !== null && (awaitingKey.n === null || n < awaitingKey.n))) awaitingKey = { key: t.key, n };
    }
    else if (notKnown) unknown += 1;
    const stage = stageOf(statedOf(t));
    stages.set(stage, (stages.get(stage) ?? 0) + 1);
  }
  const open = tickets.length - finished;
  const category: BriefCategory = awaiting > 0 ? "awaits" : open > 0 ? "running" : tickets.length > 0 ? "done" : "none";
  const rank = (s: string | null): number => (s === null ? ORDER.length + 1 : ORDER.includes(s) ? ORDER.indexOf(s) : ORDER.length);
  return {
    category, tickets: tickets.length, awaiting, awaitingKey: awaitingKey === null ? null : awaitingKey.key, open, finished, unknown,
    byStage: [...stages].map(([stage, count]) => ({ stage, count })).sort((a, b) => rank(a.stage) - rank(b.stage)),
    lastTicket: last,
  };
}
