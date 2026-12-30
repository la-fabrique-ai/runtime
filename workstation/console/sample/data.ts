// The sample tickets of the test console (sample-engine.ts): neutral, invented, written here so that no forge is behind them.
// No name of a person, no address, no host: a key (T-1), a repository (web) and plain words. Shapes are those the real engine
// reads from the host (src/services/host/reading.ts), so the pure functions of engine/from-runtime.ts turn them into what the screen reads.
import type { Member, TicketLine, TicketWhole } from "../engine/forge.ts";
import { STRESS_ID, STRESS_LINE, stressExtras, stressSubtasks } from "./stress-ticket.ts";
import { T10_FOLDER, T2_FOLDER } from "./qa-folder.ts";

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
  // One ticket of each state the page of a ticket draws (T-171): a question, a plan to approve, a wait for another ticket, pull requests, a replacement.
  // The stage and the state are the host's words (`stage`, `state`, `stateReason`), as `ticket.read` gives them.
  { id: "T-4", title: "Image library security update", status: "dev", priority: 2, waiting: 1, held: false, lastQa: null, prs: [], subtasks: counts(1, 1, 1), stage: "development", state: "you", stateReason: { code: "answer" }, stateSince: "2026-01-02T07:00:00Z",
    repository: "web", repositories: ["web"], awaits: "answer", updatedAt: "2026-01-02T07:00:00Z" },
  { id: "T-5", title: "Order history", status: "spec", priority: 3, waiting: 1, held: false, lastQa: null, prs: [], subtasks: counts(0, 0, 0), stage: "plan", state: "you", stateReason: { code: "split-approval" }, stateSince: "2026-01-02T06:00:00Z",
    repository: "web", repositories: ["web"], awaits: "split-approval", updatedAt: "2026-01-02T06:00:00Z" },
  { id: "T-6", title: "Saved searches", status: "dev", priority: 1, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts(1, 0, 0), stage: "development", state: "waiting", stateSince: "2026-01-02T05:00:00Z",
    dependsOn: [{ id: "T-1", status: "dev", satisfied: false }], retained: true, repository: "web", repositories: ["web"], updatedAt: "2026-01-02T05:00:00Z" },
  { id: "T-7", title: "Image library thumbnails", status: "pr-review", priority: 2, waiting: 1, held: false, lastQa: "ok", prs: ["web#12", "web#13"], subtasks: counts(0, 0, 2), stage: "pull-request", state: "you", stateReason: { code: "merge" }, stateSince: "2026-01-02T04:00:00Z",
    repository: "web", repositories: ["web"], awaits: "merge", updatedAt: "2026-01-02T04:00:00Z" },
  { id: "T-8", title: "Basket totals", status: "dev", priority: 3, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts(0, 1, 2), stage: "development", state: "replacement", stateReason: { code: "by-agent" }, stateSince: "2026-01-02T03:00:00Z",
    working: [{ subtask: "T-8.2", executor: "executor-2", kind: "rebase" }], repository: "web", repositories: ["web"], updatedAt: "2026-01-02T03:00:00Z" },
  // T-249: a spec to approve, long enough that the button « Approuver la spec » comes at the foot of the tab (the menu of its arrow is drawn there).
  { id: "T-60", title: "Print the order list", status: "spec", priority: 2, waiting: 1, held: false, lastQa: null, prs: [], subtasks: counts(0, 0, 0), stage: "spec", state: "you", stateReason: { code: "spec-approval" }, stateSince: "2026-01-02T11:00:00Z",
    repository: "web", repositories: ["web"], awaits: "spec-approval", updatedAt: "2026-01-02T11:00:00Z" },
  // Waits for T-5 (a plan the human has to approve): the page « Équipe » shows its banner and a held line.
  { id: "T-37", title: "Order history export", status: "spec", priority: 3, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts(0, 0, 0), stage: "development", state: "waiting", stateSince: "2026-01-02T01:00:00Z",
    dependsOn: [{ id: "T-5", status: "plan", satisfied: false }], retained: true, repository: "web", repositories: ["web"], updatedAt: "2026-01-02T01:00:00Z" },
  // A chain for the view « Dépendances » of the page « Équipe »: one waits for two (T-6 and T-5, the second a plan the human has to approve), one waits for that one.
  { id: "T-39", title: "Share a saved search with the team", status: "spec", priority: 2, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts(0, 0, 2), stage: "development", state: "waiting", stateSince: "2026-01-02T00:30:00Z",
    dependsOn: [{ id: "T-6", status: "dev", satisfied: false }, { id: "T-5", status: "plan", satisfied: false }], retained: true, repository: "web", repositories: ["web"], updatedAt: "2026-01-02T00:30:00Z" },
  { id: "T-43", title: "Notify the team when a shared search changes", status: "spec", priority: 3, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts(0, 0, 1), stage: "development", state: "waiting", stateSince: "2026-01-02T00:20:00Z",
    dependsOn: [{ id: "T-39", status: "spec", satisfied: false }], retained: true, repository: "web", repositories: ["web"], updatedAt: "2026-01-02T00:20:00Z" },
  // T-252: the view « Dépendances » has one ticket of each case of its band « À vous »: T-7 (pull request) and T-4 (a question) above, a review here, a ticket in preparation with no agent on it
  // (the host says « running » for what nothing else holds: it is not « En cours »), and one that waits for T-7 (it stays under it, in « Attendent un ticket »).
  { id: "T-44", title: "Rename a saved search", status: "human-review", priority: 2, waiting: 1, held: false, lastQa: "ok", prs: [], subtasks: counts(0, 0, 1), stage: "review", state: "you", stateReason: { code: "review" }, stateSince: "2026-01-02T00:10:00Z",
    repository: "web", repositories: ["web"], awaits: "review", updatedAt: "2026-01-02T00:10:00Z" },
  { id: "T-45", title: "Saved search folders", status: "spec", priority: 3, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts(0, 0, 0), stage: "plan", state: "running",
    repository: "web", repositories: ["web"], updatedAt: "2026-01-02T00:05:00Z" },
  { id: "T-46", title: "Thumbnails in the basket", status: "spec", priority: 3, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts(0, 0, 1), stage: "development", state: "waiting", stateSince: "2026-01-02T00:02:00Z",
    dependsOn: [{ id: "T-7", status: "pr-review", satisfied: false }], retained: true, repository: "web", repositories: ["web"], updatedAt: "2026-01-02T00:02:00Z" },
  // T-252: a ticket in preparation that the Pilot works on is « En cours », unlike T-45 above.
  { id: "T-47", title: "Saved search sharing rules", status: "spec", priority: 3, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts(0, 0, 0), stage: "plan", state: "running",
    pilot: { state: "working", on: "split", since: "2026-01-02T00:01:00Z" }, repository: "web", repositories: ["web"], updatedAt: "2026-01-02T00:01:00Z" },
  // Its detail is slow to come (sample-engine.ts): the page of this one is seen while it loads.
  { id: "T-9", title: "Slow ticket", status: "dev", priority: 0, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts(1, 0, 0), stage: "development", state: "running",
    repository: "web", repositories: ["web"], updatedAt: "2026-01-02T02:00:00Z" },
  // The tickets of the whole project (the new console's « Tickets » page): one of each kind of line the list draws: a brief, a long title that is cut, the done and the cancelled.
  { id: "T-10", title: "Export a report as a file the person keeps, with the columns they chose, the dates in their own format and a name that says what it holds", status: "dev", priority: 4, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts(0, 1, 2), stage: "development", state: "running",
    briefs: ["exports/brief.md"], repository: "web", repositories: ["web"], updatedAt: "2026-01-02T01:00:00Z" },
  { id: "T-11", title: "Catalogue sorting", status: "done", priority: 2, waiting: 0, held: false, lastQa: "ok", prs: ["web#9", "web#10"], subtasks: counts(0, 0, 2), stage: "done", state: null,
    briefs: ["catalogue/brief.md"], repository: "web", repositories: ["web"], updatedAt: "2025-12-23T10:00:00Z" },
  { id: "T-12", title: "Address book", status: "cancelled", priority: 1, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts(0, 0, 0), stage: "cancelled", state: null,
    repository: "web", repositories: ["web"], updatedAt: "2025-12-20T10:00:00Z" },
  ...Array.from({ length: 24 }, (_, i) => ({ id: `T-${13 + i}`, title: `Archived ticket ${13 + i}`, status: "done", priority: 2, waiting: 0, held: false, lastQa: "ok", prs: [`web#${20 + i}`], subtasks: counts(0, 0, 1), stage: "done", state: null,
    ...(i % 3 === 0 ? { briefs: ["catalogue/brief.md"] } : {}), repository: "web", repositories: ["web"], updatedAt: `2025-12-${String(19 - Math.floor(i / 2)).padStart(2, "0")}T10:00:00Z` })),
  // Two tickets of the brief « exports » still to prepare (T-197): the page of the brief offers to open the next one's preparation.
  { id: "T-41", title: "Choose the columns of a report", status: "todo", priority: 2, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts(0, 0, 0), stage: "request", state: null,
    briefs: ["exports/brief.md"], repository: "web", repositories: ["web"], updatedAt: "2025-12-19T10:00:00Z" },
  { id: "T-42", title: "Name the exported file", status: "todo", priority: 2, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts(0, 0, 0), stage: "request", state: null,
    briefs: ["exports/brief.md"], repository: "web", repositories: ["web"], updatedAt: "2025-12-19T09:00:00Z" },
  // Held after two refusals of the QA (T-180.1): the « QA » tab shows the last round.
  { id: "T-40", title: "Discount codes", status: "human-review", priority: 2, waiting: 1, held: true, lastQa: "ko", prs: [], subtasks: counts(0, 0, 2), stage: "review", state: "you", stateReason: { code: "held" }, stateSince: "2026-01-02T01:00:00Z",
    repository: "web", repositories: ["web"], awaits: "review", updatedAt: "2026-01-02T01:00:00Z" },
  // Tickets that put the screens to the test (T-231.2): a long title, three-digit numbers, an agent's text of several lines with a command.
  STRESS_LINE,
] as unknown as TicketLine[];

// An address of a pull request, as the host notes it (an `https` one), written so that the sample carries no address.
const prUrl = (n: number): string => ["https:", "", "prs", String(n)].join("/");

const subtask = (id: string, status: string, text: string, more: object = {}) =>
  ({ id, repository: "web", position: Number(id.split(".")[1]), rank: 1, status, kind: "implementation", fixes: null, reason: null, branch: `agent/${id}`, pr: null, text, ...more });

// The preparation of T-60: its spec under review, a text long enough to fill the tab (the sample holds no real spec).
const SPEC_TEXT = ["# Goal", "A person prints the list of the orders they placed, on one page, from the list itself.",
  ...["Content", "Layout", "Paper"].flatMap((title, i) => [`## ${title}`, ...[1, 2].map((n) => `Line ${i + 1}.${n}: the print keeps what the list shows, in the same order, with the same words, and nothing the person did not ask for.`)])].join("\n\n");
const SPEC_REVIEW = {
  phase: "spec-review", since: "2026-01-02T11:00:00.000Z", openedBy: "screen", interviewEnded: true, pilot: { state: "waiting", on: null, since: "2026-01-02T11:00:00.000Z" }, questions: [],
  spec: { revisions: [{ revision: 1, writtenAt: "2026-01-02T11:00:00.000Z", note: "", approvedAt: null, approvedBy: null }], text: SPEC_TEXT }, split: { revisions: [], items: null },
};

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
    // T-221.3: cancelled, its pull request still open: forge closes it at the next synchronisation.
    subtask("T-1.4", "cancelled", "Old search box\n\nReplaced by T-1.2.", { pr: prUrl(21) }),
  ]),
  "T-2": whole(LINES[1]!, "Offer the list of entries as a file the person can keep.", [
    subtask("T-2.1", "done", "Write the file\n\nOne line per entry."),
    subtask("T-2.2", "done", "Download button\n\nA button on the list page."),
    // T-221.3: cancelled, its pull request closed by forge (the note of the control).
    subtask("T-2.3", "cancelled", "Spare format\n\nNot needed.", { pr: prUrl(22) }),
  ]),
  "T-3": whole(LINES[2]!, "Add a dark theme that follows the system setting.", []),
  "T-4": whole(LINES[3]!, "Replace the image library with a maintained one.", [
    subtask("T-4.1", "done", "Swap the library\n\nUse the maintained one."), subtask("T-4.2", "in-dev", "Thumbnails\n\nKeep the 2x ones."), subtask("T-4.3", "ready", "Clean up\n\nRemove the old one."),
  ]),
  "T-5": whole(LINES[4]!, "Show a person the orders they placed.", []),
  "T-6": whole(LINES[5]!, "Let a person keep a search for later.", [subtask("T-6.1", "ready", "Save a search\n\nA button on the results.")]),
  "T-7": whole(LINES[6]!, "Use the maintained image library.", [
    subtask("T-7.1", "done", "Mount the library\n\nOne place to load images.", { pr: "web#12" }), subtask("T-7.2", "done", "Adapt the thumbnails\n\nThe 2x ones.", { pr: "web#13" }),
  ]),
  "T-8": whole(LINES[7]!, "Compute the totals of the basket in steps.", [
    subtask("T-8.1", "done", "Count the steps\n\nOne total per step."), subtask("T-8.2", "in-dev", "Show the basket\n\nThe steps on the page.", { reason: "rebase" }), subtask("T-8.3", "done", "Totals\n\nThe grand total."),
  ]),
  "T-9": whole(LINES.find((l) => l.id === "T-9")!, "A ticket whose reading is slow.", [subtask("T-9.1", "ready", "Slow thing\n\nWaits.")]),
  "T-60": Object.assign(whole(LINES.find((l) => l.id === "T-60")!, "Let a person print the orders they placed.", []), { preparation: SPEC_REVIEW, actions: [{ verb: "ticket.approve", params: { file: "spec", revision: 1 } }, { verb: "ticket.request-change", params: { file: "spec", revision: 1 } }] }),
  "T-37": whole(LINES.find((l) => l.id === "T-37")!, "Let a person export the orders they placed.", []),
};

Object.assign(WHOLES["T-1"]!, { prsToClose: [{ subtask: "T-1.4", url: prUrl(21), branch: "agent/T-1.4", reason: "subtask-cancelled" }] });
Object.assign(WHOLES["T-2"]!, { comments: [{ id: 1, author: "orchestrator", kind: "note", subtask: null, at: "2026-01-02T08:00:00Z", text: `[forge pr] closed: T-2.3 ${prUrl(22)} subtask-cancelled\nstate closed\n`, gesture: null, by: null }] });
Object.assign(WHOLES["T-2"]!, T2_FOLDER);
WHOLES["T-40"] = Object.assign(whole(LINES.find((l) => l.id === "T-40")!, "Let a person enter a discount code.", [subtask("T-40.1", "done", "Code field\n\nA field in the basket."), subtask("T-40.2", "done", "Apply the code\n\nThe total takes it.")]), T10_FOLDER);

WHOLES[STRESS_ID] = Object.assign(whole(STRESS_LINE, "Let a person move a whole order history to another account, with the dates, the totals and the notes kept as they were.", stressSubtasks(subtask, prUrl)), stressExtras());

export const TEAM: Member[] = [
  { name: "control", kind: "control", present: true, mission: null, session: "idle", orchestrator: "active" },
  { name: "executor-1", kind: "executor", present: true, mission: { kind: "dev", ticket: "T-1", subtask: "T-1.2" }, session: "working" },
  { name: "executor-2", kind: "executor", present: true, mission: null, session: "idle" },
] as Member[];

/**
 * What the sample host's `team.list` says besides `TEAM`, as the host sends it (T-202.2): a free executor prepared with a version, one set aside (it lost two missions in a row),
 * one running the CI of a ticket's branch. Dates are relative to the start of the engine, so the ages read the same whenever the capture is taken.
 */
export const crewMore = (now: number = Date.now()) => {
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  return {
    prepared: { name: "executor-2", prepare: { state: "prepared", fingerprint: "b606e3548f84".padEnd(64, "0"), at: ago(180), seconds: 95 } },
    members: [
      { name: "executor-3", kind: "executor", present: true, session: "none", mission: null, aside: { state: "redo", reason: "lost-twice", since: ago(3) } },
      { name: "executor-4", kind: "executor", present: true, session: "none", mission: null, ci: { repository: "web", branch: "agent/T-1.3" } },
    ],
  };
};
