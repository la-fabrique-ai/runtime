// The sample ticket that puts the screens of the new console to the test (T-231.2): a title that does not fit, numbers of three digits, a text of an
// agent in several lines with a command, a question with a long context. Invented, like the rest of the sample: no name, no address, no real data.
import type { TicketLine } from "../engine/forge.ts";

export const STRESS_ID = "T-150";
const TITLE = "Move a whole order history to another account, with the dates, the totals, the notes and the gift messages kept as they were, and say what could not be moved";

export const STRESS_LINE = { id: STRESS_ID, title: TITLE, status: "dev", priority: 3, waiting: 2, held: false, lastQa: null, prs: ["web#128", "web#129"], subtasks: { ready: 3, inDev: 1, done: 104, cancelled: 0 },
  stage: "development", state: "you", stateReason: { code: "answer" }, stateSince: "2026-01-02T00:10:00Z", awaits: "answer", repository: "web", repositories: ["web"],
  working: [{ subtask: "T-150.105", executor: "executor-1", kind: "dev" }], briefs: ["exports/brief.md"], updatedAt: "2026-01-02T00:10:00Z" } as unknown as TicketLine;

const SPEC = [
  "# Move an order history", "",
  "## Intent", "",
  "A person who closes an account keeps their orders: they ask for the history to be moved to another account they own, and nothing is lost on the way.", "",
  "## What is built", "",
  "1. A button « Move » on the history page, for the owner of both accounts.",
  "2. A move that keeps the dates, the totals, the notes and the gift messages.",
  "3. A report that says what could not be moved, and why.", "",
  "## Tests", "",
  "Run the whole suite, then the move on its own:", "",
  "```", "pnpm run check && pnpm run test:unit -- --grep move", "```",
].join("\n");
const SPLIT = [
  "# The split", "",
  ...[1, 2, 3].flatMap((n) => [`## ${n}. ${["The move itself", "The button", "The report of what was not moved"][n - 1]}`, "", "Repository: web", "", `Covers:`, `- point ${n} of the spec`, ""]),
].join("\n");

/** The sub-tasks: the first ones done, one running, three waiting, so that the counts reach three digits and the page of the development has every kind of line. */
export function stressSubtasks(subtask: (id: string, status: string, text: string, more?: object) => object, prUrl: (n: number) => string): object[] {
  const done = Array.from({ length: 104 }, (_, i) => subtask(`${STRESS_ID}.${i + 1}`, "done", `Move step ${i + 1}\n\nOne more kind of record, moved with its links.`, i === 103 ? { pr: prUrl(128) } : {}));
  return [...done, subtask(`${STRESS_ID}.105`, "in-dev", "The report\n\nSay what could not be moved.", { pr: prUrl(129) }),
    ...[106, 107, 108].map((n) => subtask(`${STRESS_ID}.${n}`, "ready", `Later step ${n}\n\nWaits for the report.`))];
}

const ago = "2026-01-02T00:00:00Z";
const QUESTION = {
  context: "The history of an account that has a refund in progress cannot be moved whole: the refund points at the old account.\nTwo ways are possible: wait for the refund to end, or move the history without the refunded order.\nThe second one is quicker, but the person finds an order missing.",
};

/** What the host adds to the ticket: the mission files, the preparation (a question answered and one open, a spec of version 103), and an executor's request in several lines. */
export function stressExtras(): object {
  return {
    awaits: "answer",
    mission: { spec: SPEC, answers: null, split: SPLIT },
    preparation: {
      phase: "launched", since: ago, openedBy: "human", interviewEnded: true, pilot: { state: "waiting", on: null, since: ago },
      questions: [
        { id: "q1", text: "Which accounts may a history be moved between?", context: null, recommended: "Two accounts of the same owner.", answer: "Two accounts of the same owner.", revision: 0, at: ago, answeredAt: ago, answeredBy: "human" },
        { id: "q2", text: "What happens to an order whose refund is still in progress when the history is moved?", ...QUESTION, recommended: "Move it without the refunded order.", answer: null, revision: 0, at: ago, answeredAt: null, answeredBy: null },
      ],
      spec: { revisions: [{ revision: 103, writtenAt: ago, note: "The refunds are said.", approvedAt: ago, approvedBy: "human" }], text: SPEC },
      split: { revisions: [{ revision: 7, writtenAt: ago, note: "Three steps.", approvedAt: ago, approvedBy: "human" }], items: [] },
    },
    requests: [{ id: "r1", subtask: `${STRESS_ID}.105`, text: "The report needs to know which orders were skipped.\nI ran the move on the sample account:\n\n    pnpm run test:unit -- --grep move\n\n3 tests fail because the skipped orders are not counted.\nShould a skipped order be counted as moved or as failed?", type: "functional", recommended: "As failed.", answer: null }],
  };
}
