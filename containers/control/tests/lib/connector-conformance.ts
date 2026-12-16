// The conformance suite of a ticket connector: what the orchestrator and the
// Pilot's channel rely on, not what the Markdown base does on top of it.
// Reusable by any connector or adapter: `conformance(name, make)` registers the
// cases; `make()` returns the connector to test (a new one or the same one,
// each time). The suite creates its own tickets and never assumes an empty
// base: it only looks at the tickets it created. It deletes nothing, so point
// an external adapter at a test space.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Connector } from "../../src/tickets/connector.ts";
import { ConnectorError, type Ticket } from "../../../../shared/src/ticket/model.ts";

// A text read back to the byte, final newline included, with a line that a
// header-based store could mistake for a field.
const TRICKY = "First line.\nstatus: done\n\n  indented, then a blank line above\nlast line\n";

const isConnectorError = (e: unknown): boolean => e instanceof ConnectorError;

// The number of a ticket id (`T-12` → 12), the second sort key of listTickets.
const idNumber = (id: string): number => Number(id.slice(id.lastIndexOf("-") + 1));
// Priority 1 to 4 first, then 0 (none).
const priorityKey = (p: number): number => (p === 0 ? 5 : p);
// An ISO 8601 date and time, as the records carry them.
const isIsoDate = (v: unknown): boolean => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v));

// `opts.skip`: a reason to skip every case (an adapter that is not configured).
export function conformance(
  name: string, make: () => Connector | Promise<Connector>, opts: { skip?: string | false } = {},
): void {
  const repositories = [{ name: "api", base: "main" }];
  const it = (title: string, fn: (c: Connector) => Promise<void>) =>
    test(`conformance (${name}): ${title}`, { skip: opts.skip ?? false }, async () => fn(await make()));
  const newTicket = (c: Connector, over: Partial<Parameters<Connector["createTicket"]>[0]> = {}): Promise<Ticket> =>
    c.createTicket({ title: "Conformance ticket", description: "Created by the conformance suite.", repositories, ...over });
  const newSubtask = (c: Connector, ticket: string, rank: number, text = `sub-task ${rank}`) =>
    c.createSubtask({ ticket, repository: "api", position: rank, rank, kind: "implementation", title: `Sub-task ${rank}`, text });

  it("createTicket gives a todo ticket, read back the same by getTicket", async (c) => {
    const below = await newTicket(c);
    const t = await newTicket(c, { priority: 2, repositories: [{ name: "api", base: "main" }, { name: "web", base: `stack:${below.id}` }] });
    assert.equal(t.status, "todo");
    assert.equal(t.priority, 2);
    assert.deepEqual(t.repositories, [{ name: "api", base: "main" }, { name: "web", base: `stack:${below.id}` }]);
    assert.deepEqual(await c.getTicket({ id: t.id }), t);
    assert.equal(below.priority, 0, "no priority given is 0");
  });

  it("a ticket created by a screen keeps its gesture and its name, through every read; another has null (decision 96)", async (c) => {
    const plain = await newTicket(c);
    const t = await newTicket(c, { gesture: "new-1", by: "Ana" });
    assert.deepEqual([plain.gesture, plain.createdBy, t.gesture, t.createdBy], [null, null, "new-1", "Ana"]);
    assert.deepEqual(await c.getTicket({ id: t.id }), t);
    const listed = (await c.listTickets({})).tickets.find((x) => x.id === t.id)!;
    assert.deepEqual([listed.gesture, listed.createdBy], ["new-1", "Ana"]);
    const moved = await c.setTicketStatus({ id: t.id, status: "cancelled" });
    assert.deepEqual([moved.gesture, moved.createdBy], ["new-1", "Ana"]);
  });

  it("listTickets: priority 1 to 4, then 0, then the id's number; a status filter keeps only those", async (c) => {
    const made: Ticket[] = [];
    for (const priority of [0, 3, 1, 3, 4, 0] as const) made.push(await newTicket(c, { priority }));
    const ours = new Set(made.map((t) => t.id));
    const listed = (await c.listTickets({})).tickets.filter((t) => ours.has(t.id)).map((t) => t.id);
    const expected = [...made]
      .sort((a, b) => priorityKey(a.priority) - priorityKey(b.priority) || idNumber(a.id) - idNumber(b.id))
      .map((t) => t.id);
    assert.deepEqual(listed, expected);
    await c.setTicketStatus({ id: made[2].id, status: "dev" });
    const dev = await c.listTickets({ status: ["dev"] });
    assert.ok(dev.tickets.some((t) => t.id === made[2].id));
    assert.ok(dev.tickets.every((t) => t.status === "dev"));
    assert.ok(Array.isArray(dev.problems));
  });

  it("listSubtasks is sorted by rank; createSubtask gives a ready sub-task with no reason, branch or pr", async (c) => {
    const t = await newTicket(c);
    const third = await newSubtask(c, t.id, 30);
    const first = await newSubtask(c, t.id, 10);
    const second = await newSubtask(c, t.id, 20);
    assert.deepEqual((await c.listSubtasks({ ticket: t.id })).map((s) => s.id), [first.id, second.id, third.id]);
    assert.deepEqual([first.ticket, first.status, first.kind, first.fixes, first.reason, first.branch, first.pr],
      [t.id, "ready", "implementation", null, null, null, null]);
    const fix = await c.createSubtask({ ticket: t.id, repository: "api", position: 1, rank: 40, kind: "fix", fixes: first.id, title: "Fix it", text: "fix it" });
    assert.deepEqual([fix.kind, fix.fixes, fix.position], ["fix", first.id, 1]);
  });

  it("a text is read back to the byte, final newline included: sub-task, comment, request, answer, mission file, description", async (c) => {
    const t = await newTicket(c, { description: TRICKY });
    assert.equal((await c.getTicket({ id: t.id })).description, TRICKY);
    const s = await newSubtask(c, t.id, 1, TRICKY);
    assert.equal(s.text, TRICKY);
    assert.equal((await c.listSubtasks({ ticket: t.id }))[0].text, TRICKY);
    const comment = await c.addComment({ ticket: t.id, author: "pilot", kind: "note", text: TRICKY });
    assert.equal(comment.text, TRICKY);
    assert.equal((await c.listComments({ ticket: t.id })).comments[0].text, TRICKY);
    const r = await c.openRequest({ ticket: t.id, subtask: s.id, text: TRICKY });
    assert.equal(r.text, TRICKY);
    await c.answerRequest({ ticket: t.id, id: r.id, text: TRICKY });
    const [back] = await c.listRequests({ ticket: t.id });
    assert.deepEqual([back.text, back.answer], [TRICKY, TRICKY]);
    for (const file of ["spec", "answers", "split"] as const) await c.writeMission({ ticket: t.id, file, text: TRICKY });
    assert.deepEqual(await c.readMission({ ticket: t.id }), { spec: TRICKY, answers: TRICKY, split: TRICKY });
    // Without a final newline, none is added.
    const bare = await newSubtask(c, t.id, 2, "no newline");
    assert.equal((await c.listSubtasks({ ticket: t.id })).find((x) => x.id === bare.id)!.text, "no newline");
  });

  it("listRequests open: true holds the request before answerRequest and not after; the answer is kept once", async (c) => {
    const t = await newTicket(c);
    const s = await newSubtask(c, t.id, 1);
    const r = await c.openRequest({ ticket: t.id, subtask: s.id, text: "Which option?", recommended: "A" });
    const plain = await c.openRequest({ ticket: t.id, subtask: s.id, text: "And this?" });
    assert.deepEqual([r.subtask, r.recommended, r.answer], [s.id, "A", null]);
    assert.equal(plain.recommended, null);
    assert.deepEqual((await c.listRequests({ ticket: t.id, open: true })).map((x) => x.id), [r.id, plain.id]);
    const answered = await c.answerRequest({ ticket: t.id, id: r.id, text: "B" });
    assert.equal(answered.answer, "B");
    assert.deepEqual((await c.listRequests({ ticket: t.id, open: true })).map((x) => x.id), [plain.id]);
    assert.deepEqual((await c.listRequests({ ticket: t.id })).map((x) => [x.id, x.answer, x.recommended]),
      [[r.id, "B", "A"], [plain.id, null, null]]);
    // A second answer is refused, and the first one stays.
    await assert.rejects(c.answerRequest({ ticket: t.id, id: r.id, text: "C" }), isConnectorError);
    assert.equal((await c.listRequests({ ticket: t.id }))[0].answer, "B");
  });

  it("addComment: the author, kind and text come back verbatim, a QA verdict marker included", async (c) => {
    const t = await newTicket(c);
    const marker = "[forge qa] ko event 7: fixes\nSub-tasks done when decided: 2.\n";
    await c.addComment({ ticket: t.id, author: "orchestrator", kind: "note", text: marker });
    await c.addComment({ ticket: t.id, author: "agent-executor-1", kind: "qa-report", text: "ran the checks" });
    await c.addComment({ ticket: t.id, author: "peer", kind: "note", text: "From octo:\nlooks good" });
    const { comments } = await c.listComments({ ticket: t.id });
    assert.deepEqual(comments.map((x) => [x.author, x.kind, x.text]), [
      ["orchestrator", "note", marker], ["agent-executor-1", "qa-report", "ran the checks"], ["peer", "note", "From octo:\nlooks good"],
    ]);
  });

  it("listComments: oldest first, after an id only the later ones, the cursor is the last id given", async (c) => {
    const t = await newTicket(c);
    assert.deepEqual(await c.listComments({ ticket: t.id }), { comments: [], cursor: null });
    const one = await c.addComment({ ticket: t.id, author: "pilot", kind: "note", text: "one" });
    const two = await c.addComment({ ticket: t.id, author: "executor", kind: "qa-report", text: "two" });
    const three = await c.addComment({ ticket: t.id, author: "pilot", kind: "answer", text: "three" });
    assert.deepEqual([one.ticket, one.author, one.kind], [t.id, "pilot", "note"]);
    const all = await c.listComments({ ticket: t.id });
    assert.deepEqual(all.comments.map((m) => m.id), [one.id, two.id, three.id]);
    assert.equal(all.cursor, three.id);
    const rest = await c.listComments({ ticket: t.id, after: one.id });
    assert.deepEqual(rest.comments.map((m) => m.id), [two.id, three.id]);
    assert.equal(rest.cursor, three.id);
    // Nothing new: no comment, and the cursor stays where it was.
    assert.deepEqual(await c.listComments({ ticket: t.id, after: three.id }), { comments: [], cursor: three.id });
  });

  it("mission files: null until written, then read back; writeMission returns all three", async (c) => {
    const t = await newTicket(c);
    assert.deepEqual(await c.readMission({ ticket: t.id }), { spec: null, answers: null, split: null });
    await c.writeMission({ ticket: t.id, file: "spec", text: "the spec\n" });
    const m = await c.writeMission({ ticket: t.id, file: "split", text: "the split\n" });
    assert.deepEqual(m, { spec: "the spec\n", answers: null, split: "the split\n" });
    assert.deepEqual(await c.readMission({ ticket: t.id }), m);
    assert.equal((await c.writeMission({ ticket: t.id, file: "spec", text: "v2\n" })).spec, "v2\n");
  });

  it("setTicketStatus sets each status of the vocabulary", async (c) => {
    const t = await newTicket(c);
    for (const status of ["spec", "dev", "qa", "human-review", "pr-review", "done", "cancelled", "todo"] as const) {
      assert.equal((await c.setTicketStatus({ id: t.id, status })).status, status);
      assert.equal((await c.getTicket({ id: t.id })).status, status);
    }
  });

  // Optional operation: an adapter without it answers `unknown op`, which the client turns into `undefined`.
  it("setTicketPriority (optional) sets 0 to 4 and changes nothing else; 5 and an unknown ticket are refused", async (c) => {
    const t = await newTicket(c, { priority: 2 });
    const first = await c.setTicketPriority?.({ id: t.id, priority: 1 });
    if (first === undefined) return;
    assert.deepEqual([first.priority, first.title, first.status, first.description], [1, t.title, t.status, t.description]);
    assert.equal((await c.getTicket({ id: t.id })).priority, 1);
    assert.equal((await c.setTicketPriority!({ id: t.id, priority: 0 })).priority, 0);
    await assert.rejects(c.setTicketPriority!({ id: t.id, priority: 5 as 4 }), isConnectorError);
    await assert.rejects(c.setTicketPriority!({ id: "T-999999999", priority: 1 }), isConnectorError);
    assert.equal((await c.getTicket({ id: t.id })).priority, 0);
  });

  it("a sub-task can be cancelled, and read back so", async (c) => {
    const t = await newTicket(c);
    const s = await newSubtask(c, t.id, 1, "to cancel");
    assert.equal((await c.setSubtaskStatus({ id: s.id, status: "cancelled" })).status, "cancelled");
    assert.equal((await c.listSubtasks({ ticket: t.id }))[0]!.status, "cancelled");
  });

  it("setSubtaskStatus with a reason sets it, without one clears it", async (c) => {
    const t = await newTicket(c);
    const s = await newSubtask(c, t.id, 1);
    assert.deepEqual(Object.values(await pick(c.setSubtaskStatus({ id: s.id, status: "in-dev" }))), ["in-dev", null]);
    assert.deepEqual(Object.values(await pick(c.setSubtaskStatus({ id: s.id, status: "ready", reason: "rebase" }))), ["ready", "rebase"]);
    assert.equal((await c.listSubtasks({ ticket: t.id }))[0].reason, "rebase");
    assert.deepEqual(Object.values(await pick(c.setSubtaskStatus({ id: s.id, status: "in-dev" }))), ["in-dev", null]);
    assert.deepEqual(Object.values(await pick(c.setSubtaskStatus({ id: s.id, status: "done" }))), ["done", null]);
  });

  it("setSubtaskLinks changes only what it is given", async (c) => {
    const t = await newTicket(c);
    const s = await newSubtask(c, t.id, 1, "keep this text\n");
    await c.setSubtaskStatus({ id: s.id, status: "in-dev" });
    const withBranch = await c.setSubtaskLinks({ id: s.id, branch: `agent/${s.id}` });
    assert.deepEqual([withBranch.branch, withBranch.pr, withBranch.status, withBranch.text], [`agent/${s.id}`, null, "in-dev", "keep this text\n"]);
    const withPr = await c.setSubtaskLinks({ id: s.id, pr: "https://example.com/pull/1" });
    assert.deepEqual([withPr.branch, withPr.pr], [`agent/${s.id}`, "https://example.com/pull/1"]);
    assert.deepEqual((await c.listSubtasks({ ticket: t.id }))[0], withPr);
  });

  // #240, lot 3: what the manager keeps.
  it("a ticket carries updatedAt, an ISO date that a write of the ticket never moves back", async (c) => {
    const t = await newTicket(c);
    assert.ok(isIsoDate(t.updatedAt), String(t.updatedAt));
    assert.equal((await c.getTicket({ id: t.id })).updatedAt, t.updatedAt);
    await c.addComment({ ticket: t.id, author: "pilot", kind: "note", text: "later" });
    const after = await c.getTicket({ id: t.id });
    assert.ok(Date.parse(after.updatedAt) >= Date.parse(t.updatedAt), `${after.updatedAt} < ${t.updatedAt}`);
    assert.ok((await c.listTickets({})).tickets.find((x) => x.id === t.id)!.updatedAt === after.updatedAt);
  });

  it("createSubtask keeps its one-line title; an empty title or one of several lines is refused", async (c) => {
    const t = await newTicket(c);
    const s = await c.createSubtask({ ticket: t.id, repository: "api", position: 1, rank: 1, kind: "implementation", title: "The list API", text: "x" });
    assert.equal(s.title, "The list API");
    assert.equal((await c.listSubtasks({ ticket: t.id }))[0].title, "The list API");
    for (const title of ["", "two\nlines"]) {
      await assert.rejects(c.createSubtask({ ticket: t.id, repository: "api", position: 2, rank: 2, kind: "implementation", title, text: "x" }),
        isConnectorError, JSON.stringify(title));
    }
    assert.equal((await c.listSubtasks({ ticket: t.id })).length, 1);
  });

  it("openRequest dates the request; listRequests gives the same date", async (c) => {
    const t = await newTicket(c);
    const s = await newSubtask(c, t.id, 1);
    const r = await c.openRequest({ ticket: t.id, subtask: s.id, text: "Which?" });
    assert.ok(isIsoDate(r.at), String(r.at));
    await c.answerRequest({ ticket: t.id, id: r.id, text: "This." });
    assert.equal((await c.listRequests({ ticket: t.id }))[0].at, r.at);
  });

  it("addComment keeps the sub-task it is about, or null; a sub-task of another ticket is refused", async (c) => {
    const t = await newTicket(c);
    const other = await newTicket(c);
    const s = await newSubtask(c, t.id, 1);
    const elsewhere = await newSubtask(c, other.id, 1);
    const on = await c.addComment({ ticket: t.id, author: "orchestrator", kind: "note", subtask: s.id, text: "on it" });
    const whole = await c.addComment({ ticket: t.id, author: "pilot", kind: "note", text: "on the ticket" });
    assert.deepEqual([on.subtask, whole.subtask], [s.id, null]);
    assert.deepEqual((await c.listComments({ ticket: t.id })).comments.map((x) => x.subtask), [s.id, null]);
    await assert.rejects(c.addComment({ ticket: t.id, author: "pilot", kind: "note", subtask: elsewhere.id, text: "x" }), isConnectorError);
    assert.equal((await c.listComments({ ticket: t.id })).comments.length, 2);
  });

  it("a run opens with its start, closes once with its end and outcome; listRuns gives them by id", async (c) => {
    const t = await newTicket(c);
    const s = await newSubtask(c, t.id, 1);
    assert.deepEqual(await c.listRuns({ ticket: t.id }), []);
    const run = await c.openRun({ ticket: t.id, subtask: s.id, executor: "agent-executor-1", kind: "dev" });
    assert.deepEqual([run.ticket, run.subtask, run.executor, run.kind, run.endedAt, run.outcome], [t.id, s.id, "agent-executor-1", "dev", null, null]);
    assert.ok(isIsoDate(run.startedAt), String(run.startedAt));
    const qa = await c.openRun({ ticket: t.id, subtask: s.id, executor: "agent-executor-2", kind: "qa" });
    const closed = await c.closeRun({ ticket: t.id, id: run.id, outcome: "asked" });
    assert.deepEqual([closed.id, closed.outcome, closed.startedAt], [run.id, "asked", run.startedAt]);
    assert.ok(isIsoDate(closed.endedAt) && Date.parse(closed.endedAt!) >= Date.parse(run.startedAt), String(closed.endedAt));
    assert.deepEqual((await c.listRuns({ ticket: t.id })).map((x) => [x.id, x.outcome]), [[run.id, "asked"], [qa.id, null]]);
    // Closed once: a second close is refused, and the first outcome stays.
    await assert.rejects(c.closeRun({ ticket: t.id, id: run.id, outcome: "done" }), isConnectorError);
    assert.equal((await c.listRuns({ ticket: t.id }))[0].outcome, "asked");
    for (const outcome of ["done", "released"] as const) {
      const r = await c.openRun({ ticket: t.id, subtask: s.id, executor: "agent-executor-1", kind: "rebase" });
      assert.equal((await c.closeRun({ ticket: t.id, id: r.id, outcome })).outcome, outcome);
    }
  });

  // #240, lot 4: what a preparation on a screen keeps.
  it("a question of the Pilot has no sub-task and a context; a new answer replaces the old one, with its revision and its label", async (c) => {
    const t = await newTicket(c);
    const q = await c.openRequest({ ticket: t.id, text: "Paginate by page or by cursor?", context: "The list may hold thousands of rows.", recommended: "By cursor." });
    assert.deepEqual([q.subtask, q.context, q.recommended, q.answer, q.revision, q.answeredAt, q.answeredBy],
      [null, "The list may hold thousands of rows.", "By cursor.", null, 0, null, null]);
    const first = await c.answerRequest({ ticket: t.id, id: q.id, text: "By cursor.", by: "Ana" });
    assert.deepEqual([first.answer, first.revision, first.answeredBy], ["By cursor.", 1, "Ana"]);
    assert.ok(isIsoDate(first.answeredAt), String(first.answeredAt));
    const second = await c.answerRequest({ ticket: t.id, id: q.id, text: TRICKY });
    assert.deepEqual([second.answer, second.revision, second.answeredBy], [TRICKY, 2, null]);
    assert.deepEqual((await c.listRequests({ ticket: t.id }))[0], second);
  });

  it("a developer's request is still answered once: a second answer is refused, its first answer and revision kept", async (c) => {
    const t = await newTicket(c);
    const s = await newSubtask(c, t.id, 1);
    const r = await c.openRequest({ ticket: t.id, subtask: s.id, text: "Which limit?" });
    assert.equal(r.context, null);
    await c.answerRequest({ ticket: t.id, id: r.id, text: "50", by: "Ana" });
    await assert.rejects(c.answerRequest({ ticket: t.id, id: r.id, text: "100" }), isConnectorError);
    const [back] = await c.listRequests({ ticket: t.id });
    assert.deepEqual([back.answer, back.revision, back.answeredBy], ["50", 1, "Ana"]);
  });

  it("the human's texts are comments of three kinds, with the gesture and the name the screen gave", async (c) => {
    const t = await newTicket(c);
    const kinds = ["detail", "message", "change-request"] as const;
    for (const [i, kind] of kinds.entries()) await c.addComment({ ticket: t.id, author: "human", kind, text: `text ${i}`, gesture: `g-${i}`, by: "Ana" });
    const plain = await c.addComment({ ticket: t.id, author: "pilot", kind: "note", text: "x" });
    assert.deepEqual([plain.gesture, plain.by], [null, null]);
    assert.deepEqual((await c.listComments({ ticket: t.id })).comments.map((x) => [x.author, x.kind, x.gesture, x.by]), [
      ["human", "detail", "g-0", "Ana"], ["human", "message", "g-1", "Ana"], ["human", "change-request", "g-2", "Ana"], ["pilot", "note", null, null],
    ]);
  });

  it("a preparation: none, then created with its phase; at moves with the phase, the stamps are the manager's", async (c) => {
    const t = await newTicket(c);
    assert.equal(await c.getPreparation({ ticket: t.id }), null);
    await assert.rejects(c.setPreparation({ ticket: t.id, pilotRead: true }), isConnectorError, "created without a phase");
    const p = await c.setPreparation({ ticket: t.id, phase: "interview", openedBy: "Ana" });
    assert.deepEqual([p.ticket, p.phase, p.openedBy, p.interviewEndedAt, p.pilotReadAt, p.pilotWroteAt], [t.id, "interview", "Ana", null, null, null]);
    assert.ok(isIsoDate(p.at), String(p.at));
    const read = await c.setPreparation({ ticket: t.id, pilotRead: true, interviewEnded: true });
    assert.ok(isIsoDate(read.pilotReadAt) && isIsoDate(read.interviewEndedAt));
    assert.deepEqual([read.phase, read.at, read.pilotWroteAt, read.openedBy], ["interview", p.at, null, "Ana"]);
    const same = await c.setPreparation({ ticket: t.id, phase: "interview", interviewEnded: false, pilotWrote: true });
    assert.deepEqual([same.at, same.interviewEndedAt], [p.at, null]);
    assert.ok(isIsoDate(same.pilotWroteAt));
    const next = await c.setPreparation({ ticket: t.id, phase: "spec-writing" });
    assert.equal(next.phase, "spec-writing");
    assert.ok(Date.parse(next.at) >= Date.parse(p.at));
    assert.deepEqual(await c.getPreparation({ ticket: t.id }), next);
  });

  it("versions: numbered per file, read back to the byte, approved once; a version that does not exist is refused", async (c) => {
    const t = await newTicket(c, { repositories: [{ name: "api", base: "main" }, { name: "web", base: "main" }] });
    const tricky = `${TRICKY}=== item 1\n\\=== item 2\n`;
    const s1 = await c.addRevision({ ticket: t.id, file: "spec", text: tricky, note: "From the brief and your answers." });
    const items = [
      { repository: "api", title: "The cursor API", text: tricky, covers: ["Paginate by cursor", "status: done"] },
      { repository: "web", title: "The list", text: "no newline", covers: [] },
    ];
    const p1 = await c.addRevision({ ticket: t.id, file: "split", items, note: "Two sub-tasks." });
    const s2 = await c.addRevision({ ticket: t.id, file: "spec", text: "v2\n", note: "The limit is 50." });
    assert.deepEqual([s1.revision, s2.revision, p1.revision], [1, 2, 1]);
    assert.deepEqual([s1.text, s1.items, p1.text, p1.items], [tricky, null, null, items]);
    assert.deepEqual([s1.approvedAt, s1.approvedBy], [null, null]);
    assert.ok(isIsoDate(s1.at), String(s1.at));
    assert.deepEqual(await c.listRevisions({ ticket: t.id }), [s1, s2, p1]);
    // A line separator is not a newline: a title and a covered point that hold one read back too.
    const odd = [{ repository: "api", title: "a\u2028b", text: "z", covers: ["c\u2029d"] }];
    assert.deepEqual((await c.addRevision({ ticket: t.id, file: "split", items: odd, note: "n\u2028m" })).items, odd);
    assert.equal((await c.listRevisions({ ticket: t.id })).length, 4);
    const ok = await c.approveRevision({ ticket: t.id, file: "spec", revision: 2, by: "Ana" });
    assert.equal(ok.approvedBy, "Ana");
    assert.ok(isIsoDate(ok.approvedAt), String(ok.approvedAt));
    await assert.rejects(c.approveRevision({ ticket: t.id, file: "spec", revision: 2, by: "Bo" }), isConnectorError, "approved twice");
    await assert.rejects(c.approveRevision({ ticket: t.id, file: "split", revision: 9 }), isConnectorError, "no such version");
    assert.deepEqual((await c.listRevisions({ ticket: t.id }))[1], ok);
    const refused: [string, () => Promise<unknown>][] = [
      ["a spec with items", () => c.addRevision({ ticket: t.id, file: "spec", text: "x", items, note: "n" })],
      ["a split without items", () => c.addRevision({ ticket: t.id, file: "split", items: [], note: "n" })],
      ["a split with a text", () => c.addRevision({ ticket: t.id, file: "split", text: "x", items, note: "n" })],
      ["an item in a repository the ticket does not list", () =>
        c.addRevision({ ticket: t.id, file: "split", items: [{ ...items[0]!, repository: "docs" }], note: "n" })],
      ["a note of two lines", () => c.addRevision({ ticket: t.id, file: "spec", text: "x", note: "a\nb" })],
      ["a file outside the vocabulary", () => c.addRevision({ ticket: t.id, file: "answers" as "spec", text: "x", note: "n" })],
    ];
    for (const [what, call] of refused) await assert.rejects(call(), isConnectorError, what);
    assert.equal((await c.listRevisions({ ticket: t.id })).length, 4);
  });

  it("an unknown ticket, sub-task or request is a ConnectorError, never another error", async (c) => {
    const t = await newTicket(c);
    const s = await newSubtask(c, t.id, 1);
    const ticket = "T-999999999";
    const subtask = `${t.id}.999999999`;
    const calls: [string, () => Promise<unknown>][] = [
      ["getTicket", () => c.getTicket({ id: ticket })],
      ["listSubtasks", () => c.listSubtasks({ ticket })],
      ["listRequests", () => c.listRequests({ ticket })],
      ["listComments", () => c.listComments({ ticket })],
      ["readMission", () => c.readMission({ ticket })],
      ["setTicketStatus", () => c.setTicketStatus({ id: ticket, status: "dev" })],
      ["createSubtask", () => c.createSubtask({ ticket, repository: "api", position: 1, rank: 1, kind: "implementation", title: "x", text: "x" })],
      ["createSubtask, unknown fixes", () =>
        c.createSubtask({ ticket: t.id, repository: "api", position: 1, rank: 2, kind: "fix", fixes: subtask, title: "x", text: "x" })],
      ["setSubtaskStatus", () => c.setSubtaskStatus({ id: subtask, status: "done" })],
      ["setSubtaskLinks", () => c.setSubtaskLinks({ id: subtask, branch: "agent/x" })],
      ["openRequest, unknown ticket", () => c.openRequest({ ticket, subtask: `${ticket}.1`, text: "?" })],
      ["openRequest, unknown sub-task", () => c.openRequest({ ticket: t.id, subtask, text: "?" })],
      ["answerRequest", () => c.answerRequest({ ticket: t.id, id: "999999999", text: "x" })],
      ["addComment", () => c.addComment({ ticket, author: "pilot", kind: "note", text: "x" })],
      ["writeMission", () => c.writeMission({ ticket, file: "spec", text: "x" })],
      ["addComment, unknown sub-task", () => c.addComment({ ticket: t.id, author: "pilot", kind: "note", subtask, text: "x" })],
      ["listRuns", () => c.listRuns({ ticket })],
      ["openRun, unknown ticket", () => c.openRun({ ticket, subtask: `${ticket}.1`, executor: "agent-executor-1", kind: "dev" })],
      ["openRun, unknown sub-task", () => c.openRun({ ticket: t.id, subtask, executor: "agent-executor-1", kind: "dev" })],
      ["closeRun, unknown run", () => c.closeRun({ ticket: t.id, id: "999999999", outcome: "done" })],
      ["getTicket, malformed id", () => c.getTicket({ id: "../x" })],
      ["getPreparation", () => c.getPreparation({ ticket })],
      ["setPreparation", () => c.setPreparation({ ticket, phase: "interview" })],
      ["addRevision", () => c.addRevision({ ticket, file: "spec", text: "x", note: "n" })],
      ["listRevisions", () => c.listRevisions({ ticket })],
      ["approveRevision", () => c.approveRevision({ ticket, file: "spec", revision: 1 })],
    ];
    for (const [what, call] of calls) await assert.rejects(call(), isConnectorError, what);
    // Nothing of that touched the real ones.
    assert.equal((await c.listSubtasks({ ticket: t.id })).length, 1);
    assert.equal((await c.listSubtasks({ ticket: t.id }))[0].id, s.id);
  });

  it("a status, kind or reason outside the vocabulary is refused", async (c) => {
    const t = await newTicket(c);
    const s = await newSubtask(c, t.id, 1);
    const refused: [string, () => Promise<unknown>][] = [
      ["setTicketStatus", () => c.setTicketStatus({ id: t.id, status: "bogus" as "dev" })],
      ["setSubtaskStatus", () => c.setSubtaskStatus({ id: s.id, status: "bogus" as "done" })],
      ["setSubtaskStatus reason", () => c.setSubtaskStatus({ id: s.id, status: "ready", reason: "bogus" as "rebase" })],
      ["createSubtask kind", () => c.createSubtask({ ticket: t.id, repository: "api", position: 1, rank: 2, kind: "bogus" as "fix", title: "x", text: "x" })],
      ["createSubtask fix without fixes", () => c.createSubtask({ ticket: t.id, repository: "api", position: 1, rank: 2, kind: "fix", title: "x", text: "x" })],
      ["createSubtask fixes on an implementation", () =>
        c.createSubtask({ ticket: t.id, repository: "api", position: 1, rank: 2, kind: "implementation", fixes: s.id, title: "x", text: "x" })],
      ["createSubtask in a repository the ticket does not list", () =>
        c.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 2, kind: "implementation", title: "x", text: "x" })],
      ["addComment kind", () => c.addComment({ ticket: t.id, author: "pilot", kind: "bogus" as "note", text: "x" })],
      ["openRun kind", () => c.openRun({ ticket: t.id, subtask: s.id, executor: "agent-executor-1", kind: "bogus" as "dev" })],
      ["closeRun outcome", async () => {
        const r = await c.openRun({ ticket: t.id, subtask: s.id, executor: "agent-executor-1", kind: "dev" });
        return c.closeRun({ ticket: t.id, id: r.id, outcome: "bogus" as "done" });
      }],
      ["writeMission file", () => c.writeMission({ ticket: t.id, file: "bogus" as "spec", text: "x" })],
      ["createTicket priority", () => newTicket(c, { priority: 9 as 1 })],
      ["setPreparation phase", () => c.setPreparation({ ticket: t.id, phase: "drafting" as "interview" })],
    ];
    for (const [what, call] of refused) await assert.rejects(call(), isConnectorError, what);
    assert.equal((await c.getTicket({ id: t.id })).status, "todo");
    assert.deepEqual([(await c.listSubtasks({ ticket: t.id }))[0].status, (await c.listSubtasks({ ticket: t.id })).length], ["ready", 1]);
  });
}

// The status and the reason of a sub-task, in that order.
async function pick(p: Promise<{ status: string; reason: string | null }>): Promise<{ status: string; reason: string | null }> {
  const s = await p;
  return { status: s.status, reason: s.reason };
}
