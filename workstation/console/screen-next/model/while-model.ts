// « Pendant ce temps »: the executors and their mission, the queue of missions, the Pilot and the notebook, for the host shown. Each block reads
// on its own, so one that waits or fails does not empty the others. The queue has no count: the lists give the sub-tasks that are `ready`, which
// holds those that wait for an executor and those held by the sub-task below them, so no number is drawn from it (said in the report).
import type { TeamMember } from "../../engine/contract.ts";
import { valueOf } from "../state/loadable.ts";
import type { ShellStore } from "../store/shell-store.ts";
import type { YouStore } from "../store/you-store.ts";
import { WORDS } from "../words.ts";

export type ExecutorLine = { name: string; mission: string | null; free: boolean; absent: boolean };
export type PilotState = { free: boolean; word: string; canWrite: boolean };
export type WhileModel = {
  executors: { state: "reading" } | { state: "unreadable" } | { state: "list"; lines: ExecutorLine[] };
  queueCount: null;
  pilot: { state: "reading" } | { state: "unreadable" } | ({ state: "known" } & PilotState);
  notebook: { state: "reading" } | { state: "unknown" } | { state: "count"; n: number };
};

/** The Pilot of a host from the control's session state: « Libre » when it is at rest or done, « au travail » when it works; the other words are said as they are. */
export function pilotState(session: string): PilotState {
  const free = session === "idle" || session === "done";
  const word = free ? WORDS.while.pilotState.free! : Object.hasOwn(WORDS.while.pilotState, session) ? WORDS.while.pilotState[session]! : session;
  return { free, word, canWrite: free || session === "working" };
}

export function executorLine(member: TeamMember): ExecutorLine {
  const m = member.mission;
  return { name: member.name, mission: m === null ? null : WORDS.while.mission(m.kind, m.ticket, m.subtask), free: member.present && m === null, absent: !member.present };
}

export function whileModel(store: ShellStore, you: YouStore): WhileModel {
  const host = store.host;
  const team = host === null ? undefined : you.team.get(host);
  const members = valueOf(team);
  const notebook = host === null ? undefined : store.notebook.get(host);
  const control = members?.find((m) => m.kind === "control");
  return {
    executors: team === undefined || team.phase === "loading" ? { state: "reading" } : members === undefined ? { state: "unreadable" } : { state: "list", lines: members.filter((m) => m.kind !== "control").map(executorLine) },
    queueCount: null,
    pilot: team === undefined || team.phase === "loading" ? { state: "reading" } : control === undefined ? { state: "unreadable" } : { state: "known", ...pilotState(control.session) },
    notebook: notebook === undefined || notebook.phase === "loading" ? { state: "reading" } : notebook.phase === "ready" && notebook.value !== null ? { state: "count", n: notebook.value } : { state: "unknown" },
  };
}
