// The sample tickets of the test console (sample-engine.ts): neutral, invented, written here so that no forge is behind them.
// No name of a person, no address, no host: a key (T-1), a repository (web) and plain words. Shapes are those the real engine
// reads from the host (src/services/host/reading.ts), so the pure functions of engine/from-runtime.ts turn them into what the screen reads.
import type { Member, TicketLine, TicketWhole } from "../engine/forge.ts";

/** The alias the sample engine answers for: not a host, nothing is dialled. */
export const HOST = "sample";
export const PROJECT = "Sample project";

const counts = (ready: number, inDev: number, done: number) => ({ ready, inDev, done, cancelled: 0 });

export const LINES: TicketLine[] = [
  { id: "T-1", title: "Search the catalogue", status: "dev", priority: 2, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts(1, 1, 1),
    working: [{ subtask: "T-1.2", executor: "executor-1", kind: "dev" }], repository: "web", repositories: ["web"], updatedAt: "2026-01-02T10:00:00Z" },
  { id: "T-2", title: "Export a report", status: "human-review", priority: 3, waiting: 0, held: false, lastQa: "ok", prs: [], subtasks: counts(0, 0, 2),
    repository: "web", repositories: ["web"], awaits: "review", updatedAt: "2026-01-02T09:00:00Z" },
  { id: "T-3", title: "Dark theme", status: "spec", priority: 1, waiting: 1, held: false, lastQa: null, prs: [], subtasks: counts(0, 0, 0),
    repository: "web", repositories: ["web"], awaits: "answer", updatedAt: "2026-01-02T08:00:00Z" },
] as TicketLine[];

const subtask = (id: string, status: string, text: string, more: object = {}) =>
  ({ id, repository: "web", position: Number(id.split(".")[1]), rank: 1, status, kind: "implementation", fixes: null, reason: null, branch: `agent/${id}`, pr: null, text, ...more });

const whole = (line: TicketLine, description: string, subtasks: object[]) => ({
  ticket: { id: line.id, title: line.title, description, status: line.status, priority: line.priority, repositories: [{ name: "web", base: "main" }] },
  held: false, lastQa: line.lastQa, briefs: [], subtasks, requests: [], comments: [], problems: [], mission: { spec: null, answers: null, split: null }, actions: [],
  ...(line.awaits ? { awaits: line.awaits } : {}),
}) as unknown as TicketWhole;

export const WHOLES: Record<string, TicketWhole> = {
  "T-1": whole(LINES[0]!, "Let a person find a catalogue entry by typing a few letters.", [
    subtask("T-1.1", "done", "Index the entries\n\nBuild a lookup of titles."),
    subtask("T-1.2", "in-dev", "Search box\n\nFilter the list as the person types."),
    subtask("T-1.3", "ready", "Empty result\n\nSay when nothing matches."),
  ]),
  "T-2": whole(LINES[1]!, "Offer the list of entries as a file the person can keep.", [
    subtask("T-2.1", "done", "Write the file\n\nOne line per entry."),
    subtask("T-2.2", "done", "Download button\n\nA button on the list page."),
  ]),
  "T-3": whole(LINES[2]!, "Add a dark theme that follows the system setting.", []),
};

export const TEAM: Member[] = [
  { name: "control", kind: "control", present: true, mission: null, session: "idle", orchestrator: "active" },
  { name: "executor-1", kind: "executor", present: true, mission: { kind: "dev", ticket: "T-1", subtask: "T-1.2" }, session: "working" },
  { name: "executor-2", kind: "executor", present: true, mission: null, session: "idle" },
] as Member[];
