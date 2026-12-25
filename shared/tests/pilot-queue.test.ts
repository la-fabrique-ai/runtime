// La file du Pilote (T-161.1) : ce qui attend un dépôt de sa part se calcule des tickets (priorité, puis ancienneté),
// un dépôt retire un ticket de la file, une lecture sans dépôt ne le retire pas et n'en fait pas un « travaille » sans limite.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChangeStamp, Comment, Preparation, Request, Revision } from "../src/ticket/model.ts";
import { pilotQueue, rankOf, type QueueTicket } from "../src/ticket/pilot-queue.ts";
import { pilotOwes, pilotState, pilotWithRank, preparationReading } from "../src/ticket/preparation.ts";

const at = (m: number) => new Date(Date.UTC(2026, 11, 23, 10, m)).toISOString();
const prep = (o: Partial<Preparation> = {}): Preparation => ({
  ticket: "T-1", phase: "splitting", at: at(0), openedBy: null, interviewEndedAt: null, pilotReadAt: null, pilotWroteAt: null, ...o,
});
const question = (id: string, o: Partial<Request> = {}): Request => ({
  id, ticket: "T-1", subtask: null, text: "q", recommended: null, answer: null, at: at(0), answeredAt: null, answeredBy: null, revision: 0, ...o,
} as Request);
const human = (m: number, kind: Comment["kind"] = "message"): Comment => ({
  id: `c${m}`, ticket: "T-1", author: "human", kind, subtask: null, at: at(m), text: "t", gesture: null, by: null,
});
const revision = (m: number, file: Revision["file"] = "spec"): Revision => ({
  ticket: "T-1", file, revision: 1, text: "s", items: null, note: "n", at: at(m), approvedAt: null, approvedBy: null,
});
const ticket = (id: string, priority: number, p: Preparation | null, o: Partial<QueueTicket> = {}): QueueTicket => ({
  id, status: "spec", priority, prep: p, requests: [], comments: [], revisions: [], ...o,
});

test("the queue is priority first (1 most urgent, 0 last), then the oldest wait, then the id; the rank counts from 1", () => {
  const q = pilotQueue([
    ticket("T-5", 0, prep({ at: at(1) })),
    ticket("T-4", 2, prep({ at: at(9) })),
    ticket("T-3", 2, prep({ at: at(2) })),
    ticket("T-2", 1, prep({ at: at(30) })),
    ticket("T-1", 2, prep({ at: at(2) })),
  ]);
  assert.deepEqual(q.map((e) => [e.ticket, e.rank]), [["T-2", 1], ["T-1", 2], ["T-3", 3], ["T-4", 4], ["T-5", 5]]);
  assert.equal(rankOf(q).get("T-4"), 4);
});

test("a ticket with no preparation, done, cancelled, paused or launched waits for no one", () => {
  const owed = prep();
  const q = pilotQueue([
    ticket("T-1", 1, null), ticket("T-2", 1, owed, { status: "done" }), ticket("T-3", 1, owed, { status: "cancelled" }),
    ticket("T-4", 1, owed, { parked: { by: "a", at: at(1) } }), ticket("T-5", 1, prep({ phase: "launched" })), ticket("T-6", 1, owed),
  ]);
  assert.deepEqual(q.map((e) => e.ticket), ["T-6"]);
});

test("what the Pilot owes: questions after an answer, the spec, the split; a deposit takes the ticket out of the queue", () => {
  // Interview: no question open and the interview not ended: the Pilot owes questions or the end.
  assert.deepEqual(pilotOwes(prep({ phase: "interview" }), [], []), { on: "questions", since: at(0) });
  // A question open: the human owes the answer.
  assert.equal(pilotOwes(prep({ phase: "interview", pilotWroteAt: at(1) }), [question("1")], []), null);
  // The human answered after the Pilot's last deposit: owed, since the answer.
  const answered = [question("1", { answer: "20", answeredAt: at(5) })];
  assert.deepEqual(pilotOwes(prep({ phase: "interview", pilotWroteAt: at(1) }), answered, []), { on: "questions", since: at(5) });
  // T-165: the interview ended and everything answered, the Pilot owes the spec (no gesture of the human asks for it).
  assert.deepEqual(pilotOwes(prep({ phase: "interview", interviewEndedAt: at(6), pilotReadAt: at(6), pilotWroteAt: at(6) }), answered, []), { on: "spec", since: at(6) });
  // The spec to write is owed from the phase's entry; the deposit moves the phase and the Pilot owes nothing.
  assert.deepEqual(pilotOwes(prep({ phase: "spec-writing", at: at(7) }), [], []), { on: "spec", since: at(7) });
  assert.equal(pilotOwes(prep({ phase: "spec-review", at: at(8), pilotWroteAt: at(8) }), [], []), null);
  assert.equal(pilotOwes(prep({ phase: "split-review", at: at(9), pilotReadAt: at(8), pilotWroteAt: at(9) }), [], [human(2)]), null);
  // A message of the human after the deposit is owed again.
  assert.deepEqual(pilotOwes(prep({ phase: "spec-review", at: at(8), pilotReadAt: at(8), pilotWroteAt: at(8) }), [], [human(12)]), { on: "spec", since: at(12) });
});

test("a Pilot that reads and stops without a verb is not 'working' without limit: the ticket is still owed, queued, never working", () => {
  // Rule 6 of the brief: the 23 December split, read at 22:40 and never deposited.
  const read = prep({ phase: "splitting", at: at(0), pilotReadAt: at(1), pilotWroteAt: at(0) });
  assert.deepEqual(pilotOwes(read, [], []), { on: "split", since: at(0) });
  const s = pilotState(read, [], []);
  assert.deepEqual([s.state, s.queued], ["waiting", true]);
  // Nor does the reading take it out: a human message the Pilot read but did not answer by a deposit stays owed.
  const seen = prep({ phase: "spec-review", at: at(0), pilotWroteAt: at(1), pilotReadAt: at(11) });
  assert.deepEqual(pilotOwes(seen, [], [human(10)]), { on: "spec", since: at(10) });
  // ...and what the human wrote while the Pilot worked (between its read and its deposit) was not seen by that deposit.
  const during = prep({ phase: "spec-review", at: at(0), pilotReadAt: at(5), pilotWroteAt: at(20) });
  assert.deepEqual(pilotOwes(during, [], [human(10)]), { on: "spec", since: at(10) });
  assert.equal(pilotOwes(during, [], [human(3)]), null);
});

test("a change asked after the launch owes a version of the spec or the plan until one is deposited; a changed brief is the human's", () => {
  const launched = prep({ phase: "launched" });
  const change = (file: ChangeStamp["file"]): ChangeStamp => ({ by: "a", at: at(10), file, revision: 1 });
  assert.deepEqual(pilotOwes(launched, [], [], { changing: change("spec"), revisions: [revision(3)] }), { on: "spec", since: at(10) });
  assert.deepEqual(pilotOwes(launched, [], [], { changing: change("split"), revisions: [] }), { on: "split", since: at(10) });
  assert.equal(pilotOwes(launched, [], [], { changing: change("spec"), revisions: [revision(11)] }), null);
  assert.equal(pilotOwes(launched, [], [], { changing: change("brief"), revisions: [] }), null);
  const q = pilotQueue([ticket("T-1", 1, launched, { status: "dev", changing: change("split") })]);
  assert.deepEqual(q.map((e) => [e.ticket, e.on]), [["T-1", "split"]]);
});

test("the order comes from the tickets: the human's later answer moves a ticket behind an older wait, nothing else does", () => {
  const old = ticket("T-1", 2, prep({ at: at(1) }));
  const later = ticket("T-2", 2, prep({ at: at(5) }));
  assert.deepEqual(pilotQueue([later, old]).map((e) => e.ticket), ["T-1", "T-2"]);
  // The Pilot reading or depositing on T-2 does not reorder anything: the same tickets, the same order.
  const read = { ...later, prep: prep({ at: at(5), pilotReadAt: at(40) }) };
  assert.deepEqual(pilotQueue([read, old]).map((e) => e.ticket), ["T-1", "T-2"]);
});

test("the state read gives waiting, queued and the rank; a state without a place in the queue is plain waiting", () => {
  const s = pilotState(prep(), [], []);
  assert.deepEqual(pilotWithRank(s, 3), { state: "waiting", on: "split", since: at(0), queued: true, rank: 3 });
  // A reader that does not know the rank (a paused or finished ticket) does not call it queued.
  assert.deepEqual(pilotWithRank(s, null), { state: "waiting", on: null, since: at(0) });
  // Nothing owed: the state is the same as before, with no new key.
  assert.deepEqual(pilotState(prep({ phase: "split-review", pilotWroteAt: at(3) }), [], []), { state: "waiting", on: null, since: at(3) });
  assert.deepEqual(pilotState(prep({ phase: "launched" }), [], []), { state: "waiting", on: null, since: at(0) });
});

test("the reading of a preparation carries the place the reader gives; a reader that gives none shows no queue, and no key outside the field `pilot`", () => {
  const queued = preparationReading(prep(), [], [], [], { rank: 2 });
  assert.deepEqual(queued.pilot, { state: "waiting", on: "split", since: at(0), queued: true, rank: 2 });
  const unknown = preparationReading(prep(), [], [], []);
  assert.deepEqual(unknown.pilot, { state: "waiting", on: null, since: at(0) });
  // Same keys as before outside `pilot`: an older poste reads the ticket, and `pilot.state` has no third value.
  assert.deepEqual(Object.keys(queued).sort(), Object.keys(unknown).sort());
  assert.ok(["working", "waiting"].includes(queued.pilot.state));
});
