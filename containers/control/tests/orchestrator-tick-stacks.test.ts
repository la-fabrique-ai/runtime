import { test } from "node:test";
import {
  receivedText,
  pendingReviews,
} from "../../../shared/src/ticket/deposit.ts";
import assert from "node:assert/strict";
import type { Connector } from "../src/tickets/connector.ts";
import {
  HostError,
  HostTimeout,
  HostLost,
} from "../src/orchestrator/host-client.ts";
import {
  type ChannelDeps,
  handleChannel,
} from "../src/orchestrator/channel.ts";
import {
  FakeHost,
  SPEC,
  finished,
  inQa,
  inQaWithSpec,
  memCursor,
  pause,
  replayedOut,
  setup,
  status,
  sub2,
  texts,
  turn,
} from "./orchestrator-tick-helpers.ts";

test("the replacement without agent: a branch whose commits are all in its base is closed without object, no mission; the QA starts on the rest", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.replies.set("agent/T-2.1", { kind: "no-object", onto: "a".repeat(40), commits: 1 });
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(r.closedWithoutObject, ["T-2.1"]);
  assert.deepEqual(host.assigned, []);
  assert.equal((await sub2(tickets, "T-2.1")).status, "cancelled");
  const note = (await tickets.listComments({ ticket: "T-2" })).comments.find((c) => c.text.startsWith("[forge no-object] T-2.1"));
  assert.ok(note !== undefined && note.author === "orchestrator" && note.text.includes("already in"));
  // Le tour suivant relit la pile sans elle.
  host.stackStates.clear();
  host.stackStates.set("agent/T-2.2", { current: false, builtOn: "old", behind: false });
  host.replies.set("agent/T-2.2", replayedOut(1));
  await turn({ tickets, host, cursor });
  assert.deepEqual(missionKinds(host), [["qa", "T-2.2"]]);
});

// T-48.7, règle 3 : une PR fusionnée ne finit pas annulée sans objet. T-72 : elle n'attend plus `forge sync` non plus,
// l'orchestrateur la note fusionnée (les cas sont plus bas).
test("the replacement: a branch with a pull request whose commits are all in its base is not closed without object, it is noted merged", async () => {
  const { tickets, host, cursor } = await finished("qa");
  await tickets.setSubtaskLinks({ id: "T-2.1", branch: "agent/T-2.1", pr: "https://github.com/o/web/pull/1" });
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.replies.set("agent/T-2.1", { kind: "no-object", onto: "a".repeat(40), commits: 1 });
  for (let n = 0; n < 2; n++) {
    const r = await turn({ tickets, host, cursor });
    assert.deepEqual(r.closedWithoutObject, []);
  }
  assert.notEqual((await sub2(tickets, "T-2.1")).status, "cancelled");
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.startsWith("[forge pr] merged: T-2.1")).length, 1);
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.startsWith("[forge no-object]")).length, 0);
});

test("tour : une pile qui n'est plus à jour est rebasée avant la QA, puis la QA repart", async () => {
  const { tickets, host, cursor } = await inQa();
  host.executors[0].mission = null;
  host.executors[0].session = "none";
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  host.stackStates.set("agent/T-2.2", { current: false, builtOn: "abc123" });
  const r1 = await turn({ tickets, host, cursor });
  assert.equal(host.assigned.length, 0);
  assert.deepEqual(r1.qa, []);
  const b = await sub2(tickets, "T-2.2");
  assert.deepEqual([b.status, b.reason], ["ready", "rebase"]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");

  await turn({ tickets, host, cursor });
  const [m] = host.assigned;
  assert.deepEqual([m.mission.kind, m.mission.subtask, m.mission.branch, m.mission.base], ["rebase", "T-2.2", "agent/T-2.2", "agent/T-2.1"]);
  assert.ok(m.mission.instruction.includes("git rebase --onto team/agent/T-2.1 abc123"), m.mission.instruction);
  assert.deepEqual([(await sub2(tickets, "T-2.2")).status, (await sub2(tickets, "T-2.2")).reason], ["in-dev", "rebase"]);

  host.stackStates.clear();
  host.finish("a");
  const r3 = await turn({ tickets, host, cursor });
  assert.deepEqual(r3.qa, [{ ticket: "T-2", verdict: "started" }]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
  assert.equal(host.assigned.at(-1)!.mission.kind, "qa");
  assert.equal((await sub2(tickets, "T-2.2")).reason, null);
});

test("tour : un rebase arrêté par une question reste un rebase après la réponse", async () => {
  const { tickets } = await setup();
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "done" });
  await tickets.setSubtaskStatus({ id: "T-2.2", status: "ready", reason: "rebase" });
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  assert.equal(host.assigned[0].mission.kind, "rebase");
  host.ask("a", "Which side of the conflict?");
  await turn({ tickets, host, cursor });
  const b = await sub2(tickets, "T-2.2");
  assert.deepEqual([b.status, b.reason], ["ready", "rebase"]);
  const [req] = await tickets.listRequests({ ticket: "T-2" });
  await tickets.answerRequest({ ticket: "T-2", id: req.id, text: "keep both" });
  await turn({ tickets, host, cursor });
  const last = host.assigned.at(-1)!.mission;
  assert.deepEqual([last.kind, last.subtask], ["rebase", "T-2.2"]);
  // Le rebase repart de zéro (il a été abandonné), avec la réponse de l'humain.
  assert.ok(!last.instruction.includes("This mission resumes"), last.instruction);
  assert.ok(last.instruction.includes("Which side of the conflict?\nAnswer:\nkeep both"), last.instruction);
});

const rebaseNotes = async (tickets: Connector) =>
  (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.author === "orchestrator" && c.text.startsWith("[forge rebase]"));

test("a ticket in qa whose base moved but merges cleanly gets its QA, no rebase", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: true, builtOn: "old", behind: true });
  await turn({ tickets, host, cursor });
  assert.equal(host.assigned.at(-1)?.mission.kind, "qa");
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
  // The QA's stack names the top for the trial merge.
  const stack = host.calls.find((c) => c.startsWith("stack "));
  assert.ok(stack !== undefined);
});

// T-199 : un ticket livré en conflit suit le même chemin.
for (const status of ["human-review", "pr-review"] as const) {
  test(`a ticket in ${status} with a branch that conflicts goes back to dev, its bottom sub-task to rebase, with one comment`, async () => {
    const { tickets, host, cursor } = await finished(status);
    host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
    await turn({ tickets, host, cursor });
    assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
    const s1 = (await tickets.listSubtasks({ ticket: "T-2" })).find((s) => s.id === "T-2.1")!;
    // The rebase mission is handed out in the same turn.
    assert.equal(s1.reason, "rebase");
    const notes = await rebaseNotes(tickets);
    assert.equal(notes.length, 1);
    assert.ok(notes[0]!.text.startsWith("[forge rebase] agent/T-2.1 goes to an agent: "), notes[0]!.text);
    assert.ok(notes[0]!.text.includes("(conflict), on origin/main"), notes[0]!.text);
    assert.deepEqual(notes.map((c) => c.subtask), ["T-2.1"]);
    // The turn replayed adds no second comment.
    await tickets.setTicketStatus({ id: "T-2", status });
    await turn({ tickets, host, cursor });
    assert.equal((await rebaseNotes(tickets)).length, 1);
  });
}

// T-56, point 7 (information seule) : le compte rendu de relecture dit les tickets ouverts qui changent les mêmes fichiers.
// Rien n'attend et rien n'est refusé : une panne de l'hôte n'écrit pas la ligne et ne retient pas l'entrée en revue.
for (const [what, arrange, line] of [
  ["names the open tickets that share files, in the human's attention", (h: FakeHost) => { h.overlapReply = [{ top: "agent/T-1.1", sharedCount: 3, shared: ["a", "b", "c"] }]; }, true],
  ["says nothing when no open ticket shares a file", (h: FakeHost) => { h.overlapReply = []; }, false],
  ["says nothing, and still enters the review, when the host cannot say", (h: FakeHost) => { h.failOverlap = new HostError("down"); }, false],
] as const) {
  test(`T-56: the review report ${what}`, async () => {
    const { tickets, host, cursor } = await inQa();
    arrange(host);
    host.qaDone("a", { verdict: "ok", defects: [] }, "ok");
    await turn({ tickets, host, cursor });
    assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
    // The question the host got: this stack against the other open one, both on the repository's base.
    assert.deepEqual(host.overlapCalls.at(-1), { base: "origin/main", top: "agent/T-2.2", others: ["agent/T-1.1"] });
    const review = (await tickets.listComments({ ticket: "T-2" })).comments.find((c) => c.text.startsWith("[forge review]"))!;
    const attention = review.text.slice(review.text.indexOf("## Needs your attention"), review.text.indexOf("## What was done"));
    assert.equal(attention.includes("T-1 (3 files)"), line, review.text);
    // Nothing waits for it: the other ticket keeps its status.
    assert.equal((await tickets.getTicket({ id: "T-1" })).status, "dev");
  });
}

// T-26: a review deposited while the ticket was busy is created once, when the ticket is in review.
for (const status of ["human-review", "pr-review"] as const) {
  test(`a review deposited on a ticket now in ${status} is created at that turn, once, and the ticket goes to dev`, async () => {
    const { tickets, host, cursor } = await finished(status);
    await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", text: receivedText([{ fixes: "T-2.1", title: "T fix it", text: "fix it" }]) });
    await turn({ tickets, host, cursor });
    const subs = await tickets.listSubtasks({ ticket: "T-2" });
    assert.deepEqual(subs.filter((s) => s.kind === "fix").map((s) => [s.fixes, s.title]), [["T-2.1", "T fix it"]]);
    assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
    assert.equal(pendingReviews((await tickets.listComments({ ticket: "T-2" })).comments).length, 0);
    // Back in review by hand, the turn replayed creates nothing more.
    await tickets.setTicketStatus({ id: "T-2", status });
    await turn({ tickets, host, cursor });
    assert.equal((await tickets.listSubtasks({ ticket: "T-2" })).filter((s) => s.kind === "fix").length, 1);
  });
}

test("a ticket in pr-review that is current is left alone; a host error on its stack is a problem and changes nothing", async () => {
  const { tickets, host, cursor } = await finished("pr-review");
  host.stackStates.set("agent/T-2.1", { current: true, builtOn: "old", behind: true });
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "pr-review");
  host.stack = async () => { throw new HostError("hôte, stack : cannot try the merge of agent/T-2.1 with origin/main: gone"); };
  const r = await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "pr-review");
  assert.ok(texts(r).some((p) => p.startsWith("T-2: stack: ")), texts(r).join("\n"));
  assert.equal(host.assigned.length, 0);
});

const replayNotes = async (tickets: Connector) =>
  (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.author === "orchestrator" && c.text.startsWith("[forge replay]"));

const missionKinds = (host: FakeHost) => host.assigned.map((a) => [a.mission.kind, a.mission.subtask]);

test("a stale stack that replays without conflict is replaced by the program: no mission, no rebase reason, the QA starts in the same turn", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.replies.set("agent/T-2.1", replayedOut(2));
  host.replies.set("agent/T-2.2", replayedOut(1));
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(host.replacedBranches, ["agent/T-2.1", "agent/T-2.2"]);
  assert.deepEqual(r.replaced, ["agent/T-2.1", "agent/T-2.2"]);
  // The only mission is the QA: no executor went to a replacement.
  assert.deepEqual(missionKinds(host), [["qa", "T-2.2"]]);
  for (const id of ["T-2.1", "T-2.2"]) assert.deepEqual([(await sub2(tickets, id)).status, (await sub2(tickets, id)).reason], ["done", null]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
  const notes = await replayNotes(tickets);
  assert.deepEqual(notes.map((c) => c.subtask), ["T-2.1", "T-2.2"]);
  assert.ok(notes[0]!.text.startsWith("[forge replay] agent/T-2.1 replayed by the program on origin/main (2 commits"), notes[0]!.text);
  assert.ok(notes[1]!.text.includes("on agent/T-2.1 (1 commit,"), notes[1]!.text);
  assert.equal((await rebaseNotes(tickets)).length, 0);
});

test("a conflict at the bottom sends that branch alone to an agent; the branch above waits, then is replaced by the program", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  // default reply: a conflict.
  await turn({ tickets, host, cursor });
  assert.deepEqual(host.assigned, []);
  await turn({ tickets, host, cursor });
  assert.deepEqual(missionKinds(host), [["rebase", "T-2.1"]]);
  // The branch above was not touched: no replay, still done.
  assert.deepEqual(host.calls.filter((c) => c.startsWith("replace ")), ["replace agent/T-2.1"]);
  assert.equal((await sub2(tickets, "T-2.2")).status, "done");
  const notes = await rebaseNotes(tickets);
  assert.equal(notes.length, 1);
  assert.ok(notes[0]!.text.includes("agent/T-2.1 goes to an agent: abc123def456 conflicts with 0123456789ab (conflict)"), notes[0]!.text);

  // The agent resolves; the ticket returns to qa; the branch above is now stale on its base, and replays alone.
  host.stackStates.clear();
  host.stackStates.set("agent/T-2.2", { current: false, builtOn: "old", behind: false });
  host.replies.set("agent/T-2.2", replayedOut(3));
  host.finish("a");
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(r.replaced, ["agent/T-2.2"]);
  assert.deepEqual(missionKinds(host), [["rebase", "T-2.1"], ["qa", "T-2.2"]]);
  assert.equal((await sub2(tickets, "T-2.2")).reason, null);
});

test("a conflict in the middle: the branches below are replaced, only that one goes to an agent", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.replies.set("agent/T-2.1", replayedOut(1));
  host.replies.set("agent/T-2.2", { kind: "needs-agent", reason: "empty-commit", detail: "abc123def456 changes nothing on 0123456789ab" });
  await turn({ tickets, host, cursor });
  host.stackStates.clear();
  await turn({ tickets, host, cursor });
  assert.deepEqual(host.replacedBranches, ["agent/T-2.1"]);
  assert.deepEqual(missionKinds(host), [["rebase", "T-2.2"]]);
  assert.equal((await sub2(tickets, "T-2.1")).reason, null);
  const [note] = await rebaseNotes(tickets);
  assert.ok(note!.text.includes("agent/T-2.2 goes to an agent: abc123def456 changes nothing on 0123456789ab (empty-commit)"), note!.text);
});

for (const status of ["human-review"] as const) {
  test(`a ticket in ${status} whose stack the program replaces goes back to qa, not to dev, with no mission`, async () => {
    const { tickets, host, cursor } = await finished(status);
    host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
    host.replies.set("agent/T-2.1", replayedOut(1));
    host.replies.set("agent/T-2.2", replayedOut(1));
    await turn({ tickets, host, cursor });
    assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
    assert.deepEqual(host.assigned, []);
    // The QA runs again on the replaced stack, at the next turn.
    host.stackStates.clear();
    await turn({ tickets, host, cursor });
    assert.deepEqual(missionKinds(host), [["qa", "T-2.2"]]);
  });
}

test("a branch an executor holds is never replaced under it", async () => {
  const { tickets, host, cursor } = await finished("human-review");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.replies.set("agent/T-2.1", replayedOut(1));
  host.replies.set("agent/T-2.2", replayedOut(1));
  host.executors[0].mission = { kind: "rebase", ticket: "T-2", subtask: "T-2.2", repository: "web", branch: "agent/T-2.2", base: "agent/T-2.1" };
  host.executors[0].session = "working";
  await turn({ tickets, host, cursor });
  assert.deepEqual(host.replacedBranches, ["agent/T-2.1"]);
  // Back in qa already: a stop here never leaves a replaced stack in human-review without its QA.
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
  assert.deepEqual(host.assigned, []);
});

test("a ticket in human-review whose replacement is interrupted is already back in qa, and the next turn finishes it", async () => {
  const { tickets, host, cursor } = await finished("human-review");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.failReplace = new HostTimeout("hôte, replace : délai de 30000 ms dépassé");
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
  host.failReplace = null;
  host.replies.set("agent/T-2.1", replayedOut(1));
  host.replies.set("agent/T-2.2", replayedOut(1));
  await turn({ tickets, host, cursor });
  assert.deepEqual(host.replacedBranches, ["agent/T-2.1", "agent/T-2.2"]);
  assert.deepEqual(missionKinds(host), [["qa", "T-2.2"]]);
});

test("a replacement stopped in the middle of a stack resumes at the branch left behind, and the replaced one is not replayed again", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.stackStates.set("agent/T-2.2", { current: false, builtOn: "old", behind: true });
  host.replies.set("agent/T-2.1", replayedOut(1));
  host.replies.set("agent/T-2.2", replayedOut(1));
  host.failReplace = new HostTimeout("hôte, replace : délai de 30000 ms dépassé");
  host.failReplaceOn = "agent/T-2.2";
  await turn({ tickets, host, cursor });
  assert.deepEqual(host.replacedBranches, ["agent/T-2.1"]);
  // No mission was handed out for the stack, and no branch went to an agent half done.
  assert.deepEqual(missionKinds(host), []);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
  // The host is back: the bottom branch is on its base now, the next turn takes the other one alone.
  host.failReplace = null;
  host.stackStates.set("agent/T-2.1", { current: true, builtOn: "new", behind: false });
  await turn({ tickets, host, cursor });
  assert.deepEqual(host.replacedBranches, ["agent/T-2.1", "agent/T-2.2"]);
  assert.deepEqual(missionKinds(host), [["qa", "T-2.2"]]);
});

test("a branch the program finds already on its base after an interruption is noted as such, the stack goes on", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.replies.set("agent/T-2.1", { kind: "current", onto: "d".repeat(40) });
  host.replies.set("agent/T-2.2", replayedOut(1));
  await turn({ tickets, host, cursor });
  assert.deepEqual(host.replacedBranches, ["agent/T-2.2"]);
  const notes = await replayNotes(tickets);
  assert.ok(notes[0]!.text.startsWith("[forge replay] agent/T-2.1 already stands on origin/main (dddddddddddd): nothing to replay"), notes[0]!.text);
  assert.deepEqual(missionKinds(host), [["qa", "T-2.2"]]);
});

test("an unanswered replace changes nothing; a refusal of the host sends the branch to an agent, with its reason in the note", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.failReplace = new HostTimeout("hôte, replace : délai de 30000 ms dépassé");
  const r = await turn({ tickets, host, cursor });
  assert.ok(texts(r).some((p) => p.startsWith("T-2: replace agent/T-2.1: ")), texts(r).join("\n"));
  assert.deepEqual(host.assigned, []);
  assert.deepEqual([(await sub2(tickets, "T-2.1")).status, (await tickets.getTicket({ id: "T-2" })).status], ["done", "qa"]);

  host.failReplace = new HostError("hôte, replace : cannot replace agent/T-2.1: rev-parse of the base: gone");
  await turn({ tickets, host, cursor });
  await turn({ tickets, host, cursor });
  assert.deepEqual(missionKinds(host), [["rebase", "T-2.1"]]);
  const [note] = await rebaseNotes(tickets);
  assert.ok(note!.text.includes("the program could not replace it on origin/main"), note!.text);
});

test("a replace whose answer is lost leaves its mark; the next turn, with the stack current, asks the host and writes the missing note once", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.failReplace = new HostTimeout("hôte, replace : délai de 30000 ms dépassé");
  await turn({ tickets, host, cursor });
  assert.equal((await replayNotes(tickets)).length, 1);
  // The host did replace after all: the stack now reads current, and no replay note says so.
  host.failReplace = null;
  host.stackStates.clear();
  host.replies.set("agent/T-2.1", { kind: "current", onto: "a".repeat(40) });
  await turn({ tickets, host, cursor });
  const notes = await replayNotes(tickets);
  assert.deepEqual(notes.map((c) => c.subtask), ["T-2.1", "T-2.1"]);
  assert.ok(notes[1]!.text.startsWith("[forge replay] agent/T-2.1 already stands on origin/main"), notes[1]!.text);
  // Settled: the following turn asks nothing more.
  const asked = host.calls.filter((c) => c.startsWith("replace ")).length;
  await turn({ tickets, host, cursor });
  assert.equal(host.calls.filter((c) => c.startsWith("replace ")).length, asked);
  assert.equal((await replayNotes(tickets)).length, 2);
});

test("a second lost replacement on the same branch and base leaves a new mark, and the next turn writes its note too", async () => {
  const { tickets, host, cursor } = await finished("qa");
  const lost = () => host.calls.filter((c) => c.startsWith("replace ")).length;
  // An earlier attempt on the same branch and base: its mark and its settled note are already in the ticket.
  const old = (text: string) => tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: "T-2.1", text: `${text}\n` });
  await old("[forge replay] agent/T-2.1: the host did not answer the replacement on origin/main in time; the next turn finds out whether it was done.");
  await old("[forge replay] agent/T-2.1 already stands on origin/main (aaaaaaaaaaaa): nothing to replay, its record is updated, then QA again.");
  // The base moves, the branch is stale again, and the second replacement is lost too.
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.failReplace = new HostTimeout("hôte, replace : délai de 30000 ms dépassé");
  await turn({ tickets, host, cursor });
  assert.equal((await replayNotes(tickets)).length, 3);
  // The host did replace: the resume writes the missing note, once.
  host.failReplace = null;
  host.stackStates.clear();
  host.replies.set("agent/T-2.1", { kind: "current", onto: "b".repeat(40) });
  await turn({ tickets, host, cursor });
  const notes = await replayNotes(tickets);
  assert.equal(notes.length, 4);
  assert.ok(notes[3]!.text.startsWith("[forge replay] agent/T-2.1 already stands on origin/main (bbbbbbbbbbbb)"), notes[3]!.text);
  const asked = lost();
  await turn({ tickets, host, cursor });
  assert.equal(lost(), asked);
  assert.equal((await replayNotes(tickets)).length, 4);
});

test("any lost answer leaves the mark, not only a timeout; a refusal of the host is an answer and leaves none", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.failReplace = new HostLost("hôte, replace : connexion fermée sans réponse");
  await turn({ tickets, host, cursor });
  assert.equal((await replayNotes(tickets)).length, 1);
  assert.deepEqual(missionKinds(host), []);

  const other = await finished("qa");
  other.host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  other.host.failReplace = new HostError("hôte, replace : refused");
  await turn({ tickets: other.tickets, host: other.host, cursor: other.cursor });
  assert.equal((await replayNotes(other.tickets)).length, 0);
});

test("a resumed replacement that goes to an agent keeps the QA from starting in that turn", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.failReplace = new HostTimeout("hôte, replace : délai de 30000 ms dépassé");
  await turn({ tickets, host, cursor });
  // The stack reads current, the resume asks the host again, which now needs an agent.
  host.failReplace = null;
  host.stackStates.clear();
  host.replies.set("agent/T-2.1", { kind: "needs-agent", reason: "conflict", detail: "abc123def456 conflicts with 0123456789ab" });
  await turn({ tickets, host, cursor });
  assert.deepEqual(missionKinds(host).filter(([k]) => k === "qa"), []);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
});

test("the loss marks of a ticket are read once per control process, and again after a lost answer", async () => {
  const { tickets, host, cursor } = await finished("qa");
  const settled = new Set<string>();
  await turn({ tickets, host, cursor, settled });
  assert.ok(settled.has("T-2"));
  // The QA is held now: a lost answer on a later stale stack takes the ticket out of the set.
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.failReplace = new HostTimeout("hôte, replace : délai de 30000 ms dépassé");
  await tickets.setTicketStatus({ id: "T-2", status: "qa" });
  host.executors[0]!.mission = null;
  await turn({ tickets, host, cursor, settled });
  assert.ok(!settled.has("T-2"));
  host.failReplace = null;
  host.stackStates.clear();
  host.replies.set("agent/T-2.1", { kind: "current", onto: "a".repeat(40) });
  await turn({ tickets, host, cursor, settled });
  assert.ok(settled.has("T-2"));
  assert.equal((await replayNotes(tickets)).filter((c) => c.text.includes("already stands")).length, 1);
});

test("a note is written once by its first line, even when the note has several lines, and per sub-task", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.replies.set("agent/T-2.1", { kind: "needs-agent", reason: "conflict", detail: "abc123def456 conflicts\nwith 0123456789ab" });
  await turn({ tickets, host, cursor });
  assert.equal((await rebaseNotes(tickets)).length, 1);
  // The same refusal comes back for the same sub-task: no second note.
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "done" });
  await tickets.setTicketStatus({ id: "T-2", status: "qa" });
  host.executors[0]!.mission = null;
  await turn({ tickets, host, cursor });
  assert.equal((await rebaseNotes(tickets)).length, 1);
});

test("a branch already on its base is current: one note each, no mission, and the QA starts", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.replies.set("agent/T-2.1", { kind: "current", onto: "a".repeat(40) });
  host.replies.set("agent/T-2.2", { kind: "current", onto: "a".repeat(40) });
  await turn({ tickets, host, cursor });
  assert.deepEqual(missionKinds(host), [["qa", "T-2.2"]]);
  assert.equal((await replayNotes(tickets)).length, 2);
});

// Décision 51 : le tour demande d'abord à l'hôte de rafraîchir ; un échec est
// une ligne de problème, et le tour continue.
test("refresh : demandé à chaque tour ; un dépôt en échec ou un hôte qui refuse est un problème, et les missions partent quand même", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  host.refreshReply = { refreshed: ["api"], failed: [{ repository: "web", error: "Permission denied (publickey)" }] };
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.equal(host.refreshed, 1);
  assert.deepEqual(r.problems.map((p) => p.code), ["repository-refresh"]);
  assert.equal(host.assigned.length, 2);
  const host2 = new FakeHost(["a"]);
  host2.failRefresh = new HostError("hôte, refresh : connexion refusée");
  const r2 = await turn({ tickets: (await setup()).tickets, host: host2, cursor: memCursor() });
  assert.deepEqual(r2.problems.map((p) => p.code), ["host-error"]);
  assert.equal(host2.assigned.length, 1);
});

// Un ticket en human-review par une QA `ok`, la pause passée (les passages qui suivent sont plus récents).
async function humanReviewAfterQa() {
  const c = await inQaWithSpec(SPEC);
  await c.tickets.setTicketStatus({ id: "T-1", status: "todo" });
  c.host.qaDone("a", { verdict: "ok", defects: [] }, "ok");
  await turn(c);
  assert.equal((await c.tickets.getTicket({ id: "T-2" })).status, "human-review");
  await pause();
  return c;
}

// Chemin (a) : `replaceOnNewBase` remet la sous-tâche en `ready` pour un rebase par agent, sans note ;
// elle revient `done`, le compte ne bouge pas, la note `closed` reste la dernière : la QA repasse quand même.
test("un rebase par agent sans note (nouvelle base) après la clôture : le ticket ne revient pas en human-review sans QA", async () => {
  const c = await humanReviewAfterQa();
  const run = await c.tickets.openRun({ ticket: "T-2", subtask: "T-2.1", executor: "b", kind: "rebase" });
  await c.tickets.closeRun({ ticket: "T-2", id: run.id, outcome: "done" });
  await c.tickets.setTicketStatus({ id: "T-2", status: "qa" });
  const r = await turn(c);
  assert.equal((await c.tickets.getTicket({ id: "T-2" })).status, "qa");
  assert.equal(r.qa.filter((x) => x.verdict === "started").length, 1);
});

// Chemin (c) : `replaceOnNewBase` (depends-remove, l'humain retire un ticket annulé) écrit sa note `[forge rebase]`
// avant le statut, comme `sendBack` : le garde ne repose pas sur un passage que `openRunOf` laisse manquer.
// Règle 3 (une machine à états), deux verdicts : un `ok`, et un `ko` retenu pour l'humain (held).
for (const verdict of ["ok", "held"] as const) {
  test(`un ticket en human-review replacé par depends-remove (${verdict}) : la note précède le statut, et le retour passe par la QA même sans passage écrit`, async () => {
    const c = await inQaWithSpec(SPEC);
    c.host.qaDone("a", verdict === "ok" ? { verdict: "ok", defects: [] } : { verdict: "ko", defects: [] }, "nothing");
    await turn(c);
    assert.equal((await c.tickets.getTicket({ id: "T-2" })).status, "human-review");
    await pause();
    // Le ticket attend T-1, annulé : l'humain retire l'attente.
    await c.tickets.setTicketDependsOn!({ id: "T-2", dependsOn: ["T-1"] });
    await c.tickets.setTicketStatus({ id: "T-1", status: "cancelled" });
    const order: string[] = [];
    const { addComment, setSubtaskStatus } = c.tickets;
    c.tickets.addComment = async (a) => { if (a.text.startsWith("[forge rebase]")) order.push("note"); return addComment.call(c.tickets, a); };
    c.tickets.setSubtaskStatus = async (a) => { if (a.status === "ready") order.push("status"); return setSubtaskStatus.call(c.tickets, a); };
    const d = { tickets: c.tickets, problems: () => [], log: () => {} } as unknown as ChannelDeps;
    const r = await handleChannel(d, JSON.stringify({ op: "depends-remove", id: "T-2", on: "T-1" }), "human");
    assert.equal((r as { ok: boolean }).ok, true);
    assert.deepEqual(order, ["note", "status"]);
    assert.equal(await status(c.tickets, "T-2.1"), "ready");
    // Le rebase finit sans qu'aucun passage ne soit écrit (openRun a échoué) : la QA repasse quand même.
    await pause();
    await c.tickets.setSubtaskStatus({ id: "T-2.1", status: "done" });
    await c.tickets.setTicketStatus({ id: "T-2", status: "qa" });
    // L'exécuteur qui tenait T-1 (annulé) est en arrêt : il ne reprend du service qu'une fois l'arrêt fini.
    await turn(c);
    c.host.stopped("a", "This mission was interrupted by forge.", false, "cancelled");
    const next = await turn(c);
    assert.equal((await c.tickets.getTicket({ id: "T-2" })).status, "qa");
    assert.equal(next.qa.filter((x) => x.verdict === "started").length, 1);
  });
}

test("depends-remove : une note `[forge rebase]` qui ne s'écrit pas laisse la sous-tâche et le ticket où ils sont", async () => {
  const c = await humanReviewAfterQa();
  await c.tickets.setTicketDependsOn!({ id: "T-2", dependsOn: ["T-1"] });
  await c.tickets.setTicketStatus({ id: "T-1", status: "cancelled" });
  const { addComment } = c.tickets;
  c.tickets.addComment = async (a) => {
    if (a.text.startsWith("[forge rebase]")) throw Object.assign(new Error("write failed"), { code: "ticket-invalid" });
    return addComment.call(c.tickets, a);
  };
  const d = { tickets: c.tickets, problems: () => [], log: () => {} } as unknown as ChannelDeps;
  await handleChannel(d, JSON.stringify({ op: "depends-remove", id: "T-2", on: "T-1" }), "human").catch(() => {});
  assert.equal(await status(c.tickets, "T-2.1"), "done");
  assert.equal((await c.tickets.getTicket({ id: "T-2" })).status, "human-review");
});

// Chemin (b) : `watchStacks` écrit sa note avant le statut ; une note qui ne s'écrit pas laisse le ticket en revue.
test("watchStacks : la note de replacement s'écrit avant le statut `qa` ; sans elle, le ticket reste en human-review", async () => {
  const c = await humanReviewAfterQa();
  c.host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  c.host.replies.set("agent/T-2.1", replayedOut(1));
  c.host.replies.set("agent/T-2.2", replayedOut(1));
  const { addComment } = c.tickets;
  c.tickets.addComment = async (a) => {
    if (a.text.startsWith("[forge replay] T-2 goes back")) throw Object.assign(new Error("write failed"), { code: "ticket-invalid" });
    return addComment.call(c.tickets, a);
  };
  await turn(c);
  assert.equal((await c.tickets.getTicket({ id: "T-2" })).status, "human-review");
  c.tickets.addComment = addComment;
  await turn(c);
  assert.equal((await c.tickets.getTicket({ id: "T-2" })).status, "qa");
  const notes = (await c.tickets.listComments({ ticket: "T-2" })).comments;
  assert.ok(notes.some((x) => x.text.startsWith("[forge replay] T-2 goes back")));
  // Le ticket replacé n'est pas pris dans le même tour : la QA part au suivant, sans raccourci.
  assert.equal((await turn(c)).qa.filter((x) => x.verdict === "started").length, 1);
});

test("alignement : un hôte qui ne sait pas aligner est un problème du tour, rien n'est réglé, et le tour continue", async () => {
  const { alignListText } = await import("../../../shared/src/ticket/aligned.ts");
  const { tickets } = await setup();
  await tickets.setSubtaskStatus({ id: "T-1.1", status: "done" });
  await tickets.setTicketStatus({ id: "T-1", status: "pr-review" });
  await tickets.addComment({ ticket: "T-1", author: "orchestrator", kind: "note", subtask: null,
    text: alignListText({ repository: "web", branch: "agent/T-1.1", pairs: [["a".repeat(40), "b".repeat(40)]] }) });
  const host = new FakeHost(["a"]);
  host.alignReply = new HostError("hôte, align : align is not a verb of the control container");
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.ok(texts(r).some((t) => t.includes("align web")), texts(r).join("\n"));
  assert.ok(!(await tickets.listComments({ ticket: "T-1" })).comments.some((c) => c.text.startsWith("[forge align] done")));
});

// ------------------------------------------------- une fusion se reconnaît dans tout état (T-72.2)

const withPrs = async (tickets: Connector) => {
  for (const [id, n] of [["T-2.1", 1], ["T-2.2", 2]] as const) await tickets.setSubtaskLinks({ id, branch: `agent/${id}`, pr: `https://github.com/o/web/pull/${n}` });
};

const mergedNotes = async (tickets: Connector) =>
  (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.author === "orchestrator" && c.text.startsWith("[forge pr] merged:")).map((c) => c.text.split("\n", 1)[0]);

const empty = { kind: "no-object", onto: "a".repeat(40), commits: 1 } as const;

// T-31 et T-53 (18 décembre) : toutes leurs pull requests fusionnées, le ticket en `qa`, aucun passage qui lise cet état :
// aucune QA ne partait jamais. Le dépôt de l'hôte le dit (rejeu vide) ; le ticket finit `done`, sans QA ni exécuteur.
test("a ticket in qa whose pull requests are all merged ends done, with no QA and no executor", async () => {
  const { tickets, host, cursor } = await finished("qa");
  await withPrs(tickets);
  for (const b of ["agent/T-2.1", "agent/T-2.2"]) {
    host.stackStates.set(b, { current: false, builtOn: "old", behind: true });
    host.replies.set(b, empty);
  }
  await turn({ tickets, host, cursor });
  // The branch above is read on the next turn, on its new base.
  await turn({ tickets, host, cursor });
  assert.deepEqual(await mergedNotes(tickets), ["[forge pr] merged: T-2.1", "[forge pr] merged: T-2.2"]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "done");
  assert.deepEqual(host.assigned, []);
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.startsWith("[forge no-object]")).length, 0);
  assert.notEqual((await sub2(tickets, "T-2.1")).status, "cancelled");
});

// T-50 : trois commits du bas déjà fusionnés par la PR 551, la pile en conflit avec `main` ; le conflit venait de sa propre fusion.
// La branche du bas est tenue pour fusionnée, jamais envoyée à un agent ; celle du dessus est replacée par le programme.
test("a ticket in human-review whose bottom branch is already merged: it is noted merged, the rest is replaced by the program", async () => {
  const { tickets, host, cursor } = await finished("human-review");
  await withPrs(tickets);
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.replies.set("agent/T-2.1", empty);
  await turn({ tickets, host, cursor });
  assert.deepEqual(await mergedNotes(tickets), ["[forge pr] merged: T-2.1"]);
  assert.deepEqual(host.assigned, []);
  assert.equal((await rebaseNotes(tickets)).length, 0);
  host.stackStates.clear();
  host.stackStates.set("agent/T-2.2", { current: false, builtOn: "old", behind: true });
  host.replies.set("agent/T-2.2", replayedOut(1));
  await turn({ tickets, host, cursor });
  assert.deepEqual(host.replacedBranches, ["agent/T-2.2"]);
  assert.equal(host.calls.filter((c) => c === "replace agent/T-2.1").length, 1);
  assert.equal((await sub2(tickets, "T-2.2")).reason, null);
  assert.deepEqual(missionKinds(host), [["qa", "T-2.2"]]);
});

// La course vécue : la fusion du bas est notée par le passage du poste, celle du haut arrive une seconde après, un tour
// de l'orchestrateur entre les deux lectures. Avant : le haut allait à un agent et le ticket restait en développement.
test("two merges a second apart, a turn between the two reads: the ticket ends done and no executor is mobilised", async () => {
  const { tickets, host, cursor } = await finished("pr-review");
  await withPrs(tickets);
  await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: "T-2.1", text: "[forge pr] merged: T-2.1\n" });
  host.stackStates.set("agent/T-2.2", { current: false, builtOn: "old", behind: true });
  host.inBaseReplies.set("agent/T-2.2", empty);
  // La note du bas est de la parole du poste : l'hôte la reprouve avant que le ticket passe à « terminé ».
  host.inBaseReplies.set("agent/T-2.1", empty);
  // Le délai après la dernière fusion notée (T-126) est passé : la pile est relue, et le haut se trouve fusionné.
  await turn({ tickets, host, cursor, now: () => Date.now() + 10 * 60_000 });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "done");
  assert.deepEqual(host.assigned, []);
  assert.equal((await rebaseNotes(tickets)).length, 0);
  // The poste's later read of the same merge changes nothing.
  await turn({ tickets, host, cursor });
  assert.deepEqual(await mergedNotes(tickets), ["[forge pr] merged: T-2.1", "[forge pr] merged: T-2.2", "[forge pr] merged: T-2.1"]);
});

// Le garde-fou : un rejeu vide sur une branche sans pull request reste sans objet (annulée), jamais fusionnée sur parole.
test("an empty replay of a branch without a pull request is still closed without object, never noted merged", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.replies.set("agent/T-2.1", empty);
  await turn({ tickets, host, cursor });
  assert.deepEqual(await mergedNotes(tickets), []);
  assert.equal((await sub2(tickets, "T-2.1")).status, "cancelled");
});

// Défaut du relecteur de sécurité : un rejeu vide sur une base `agent/<dessous>` dit que la branche du dessous porte
// déjà les commits, pas qu'ils sont fusionnés. Seul un `no-object` sur `origin/<base du ticket>` fait une fusion.
test("a stacked sub-task whose base branch carries its commits is not declared merged: no merged note, not done, no executor released, ticket not done", async () => {
  const { tickets, host, cursor } = await finished("qa");
  await withPrs(tickets);
  // The sub-task below stays current; the one above (based on agent/T-2.1) replays to nothing.
  host.stackStates.set("agent/T-2.1", { current: true, builtOn: "old", behind: false });
  host.stackStates.set("agent/T-2.2", { current: false, builtOn: "old", behind: true });
  host.replies.set("agent/T-2.2", empty);
  await turn({ tickets, host, cursor });
  assert.deepEqual(await mergedNotes(tickets), []);
  assert.notEqual((await tickets.getTicket({ id: "T-2" })).status, "done");
  assert.ok(host.calls.some((c) => c === "replace agent/T-2.2"));
  assert.deepEqual(host.assigned, []);
});
