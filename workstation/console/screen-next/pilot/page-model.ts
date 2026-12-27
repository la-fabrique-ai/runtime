// The page « Pilote » as data: what the header says (a dot and one line), what the body shows, which button is offered, whether the banner of an
// outdated session is up. It reads three things and decides nothing of its own: the host's reading of the session (`pilot.messages`, read every
// 30 s: none, idle, working, done, blocked, exited, lost, unknown), the live state of the terminal and of its agent (Herdr's `terminals()` and
// `agents()`, which the screen sees without any subscription), and the control's line of `team.list` (`pilotStale`, `pilotRestart`). The host's word
// says whether a session exists; the live state sharpens it when the terminal is there. No Herdr in it.
import type { IssueSummary, TeamMember } from "../../engine/contract.ts";
import { queueModel, type QueueLine, type QueueModel } from "./queue.ts";

export type PilotState = "reading" | "none" | "free" | "working" | "blocked" | "unknown";

/** What Herdr says of the Pilot's terminal now: `terminal` (live, finished, or not found) and its agent's status when it reports one. */
export type LiveState = { terminal: "live" | "finished" | null; agent: "working" | "blocked" | "done" | "idle" | null };
export const NO_LIVE: LiveState = { terminal: null, agent: null };

export type PilotInputs = {
  /** The host's `session` word, null before the first reading (or when it failed). */
  session: string | null;
  live: LiveState;
  /** The control's line of `team.list`, null while it is not read. */
  control: Pick<TeamMember, "pilotStale" | "pilotRestart"> | null;
  /** The host's list of tickets, null while it is not read. */
  issues: IssueSummary[] | null;
};

export type PilotPageModel = {
  state: PilotState;
  /** The header's line: for « working », the ticket in front of the queue and what it awaits, when the queue says it. */
  head: QueueLine | null;
  /** The session follows old instructions (an update): the banner with « Relancer maintenant » is up. Only for a session that exists. */
  restart: boolean;
  /** `skeleton`: a grey shape holds the place; `none`: « aucune session » and « Démarrer le Pilote »; `terminal`: the terminal's place, its window can be opened; `no-terminal`: a session exists but Herdr shows no live terminal of it. */
  body: "skeleton" | "none" | "terminal" | "no-terminal";
  /** The button of the header: nothing while the page reads. */
  button: "start" | "new-session" | null;
  queue: QueueModel;
};

const PRESENT = new Set(["idle", "done", "working", "blocked", "unknown"]);

/** The state of the session, from the host's word sharpened by the live state of the terminal. */
export function sessionState(session: string | null, live: LiveState): PilotState {
  // A terminal that Herdr lists as finished is no session, whatever an older reading of the host still says.
  if (live.terminal === "finished") return "none";
  if (session === null) {
    if (live.terminal !== "live") return "reading";
    return liveWord(live.agent) ?? "unknown";
  }
  if (session === "none" || session === "lost" || session === "exited") return "none";
  if (!PRESENT.has(session)) return "unknown"; // a word of a newer host: the page says nothing it does not know
  const host: PilotState = session === "working" ? "working" : session === "blocked" ? "blocked" : session === "unknown" ? "unknown" : "free";
  // The live status wins over the host's older reading only for the two states that ask something of the human.
  return live.terminal === "live" ? liveWord(live.agent) ?? host : host;
}

const liveWord = (agent: LiveState["agent"]): PilotState | null => agent === "working" ? "working" : agent === "blocked" ? "blocked" : agent === "idle" || agent === "done" ? "free" : null;

export function pilotPageModel(input: PilotInputs): PilotPageModel {
  const state = sessionState(input.session, input.live);
  const queue = queueModel(input.issues);
  const exists = state !== "none" && state !== "reading";
  const stale = input.control?.pilotStale === true || input.control?.pilotRestart?.pending !== undefined;
  const front = queue.kind === "ready" ? queue.working ?? queue.lines[0] ?? null : null;
  return {
    state,
    head: state === "working" ? front : null,
    restart: exists && stale,
    body: state === "reading" ? "skeleton" : state === "none" ? "none" : input.live.terminal === "live" ? "terminal" : "no-terminal",
    button: state === "reading" ? null : state === "none" ? "start" : "new-session",
    queue,
  };
}
