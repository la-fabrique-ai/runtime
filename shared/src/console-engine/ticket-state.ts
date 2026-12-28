// The state and the stage of a ticket's line, with the console's own calculation when the host gives none: one source for the engine (which counts the
// results of a search) and the screen (the counts, « À vous », the pills of the page « Tickets » and of a ticket). The host's words win whenever they are
// there; the fallback is the old console's rule (`inboxItems`): a ticket waits for the human when forge says it waits (`waits`) or a problem keeps it
// from moving. When even that says nothing of where the ticket stands, its state is unknown: never read as « nothing waits ».

/** What of a ticket's line decides its state and its stage. */
export type Stated = {
  ticketStage?: string;
  ticketState?: string;
  stateReason?: { code: string; id?: string };
  stateSince?: string;
  waits?: string;
  waitingSince?: string;
  problems?: readonly unknown[];
  phase?: string;
  missionStage?: string;
};

/**
 * `host`: the host's own state. `waits`: the fallback found that the ticket waits for the human. `idle`: the fallback knows where the ticket stands and
 * that nothing waits. `unknown`: not even that.
 */
export type StateSource = "host" | "waits" | "idle" | "unknown";
export type StateView = { state: string; source: StateSource; reason?: { code: string; id?: string }; since?: string };

export function stateOf(issue: Stated): StateView {
  if (typeof issue.ticketState === "string") {
    return { state: issue.ticketState, source: "host", ...(issue.stateReason ? { reason: issue.stateReason } : {}), ...(issue.stateSince ? { since: issue.stateSince } : {}) };
  }
  // The reason is the `waits` word: the screen's table of reasons knows it or shows the generic line.
  // A finished ticket waits for nothing: the category (`categoryOf`) puts it in done or cancelled first, so the counts must agree with it.
  const finished = stageOf(issue) === "done" || stageOf(issue) === "cancelled";
  if (!finished && (issue.waits || (issue.problems?.length ?? 0) > 0)) {
    return { state: "you", source: "waits", ...(issue.waits ? { reason: { code: issue.waits } } : {}), ...(issue.waitingSince ? { since: issue.waitingSince } : {}) };
  }
  if (issue.phase !== undefined || issue.missionStage !== undefined || issue.ticketStage !== undefined) return { state: "idle", source: "idle" };
  return { state: "unknown", source: "unknown" };
}

/** The stage when the host does not say it (an older host): from its status word, else from the coarse stage the console computed. */
const FROM_PHASE: Record<string, string> = { todo: "request", spec: "spec", dev: "development", qa: "qa", "human-review": "review", "pr-review": "pull-request", done: "done", cancelled: "cancelled" };
const FROM_MISSION_STAGE: Record<string, string> = { prepare: "spec", develop: "development", test: "qa", validate: "review" };

/** The host's stage, else the one the status word gives, else the coarse `missionStage`; null when none says. */
export function stageOf(issue: Pick<Stated, "ticketStage" | "phase" | "missionStage">): string | null {
  if (issue.ticketStage !== undefined) return issue.ticketStage;
  return (issue.phase === undefined ? undefined : FROM_PHASE[issue.phase]) ?? (issue.missionStage === undefined ? undefined : FROM_MISSION_STAGE[issue.missionStage]) ?? null;
}

/** Whether a status word of the list is one this console knows (an older or newer host may give another: the ticket's place is then not told). */
export const isKnownStatus = (status: unknown): boolean => typeof status === "string" && Object.hasOwn(FROM_PHASE, status);
