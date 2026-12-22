import { test } from "node:test";
import {
  receivedText,
  pendingReviews,
  refusedReviews,
  discardedText,
} from "../../../shared/src/ticket/deposit.ts";
import assert from "node:assert/strict";
import type { Connector } from "../src/tickets/connector.ts";
import { HostError } from "../src/orchestrator/host-client.ts";
import {
  type Problem,
  clearWaits,
} from "../src/orchestrator/tick.ts";
import {
  FakeHost,
  SPEC,
  backInQa,
  finished,
  inQa,
  inQaWithSpec,
  memCursor,
  pause,
  setup,
  stuck,
  texts,
  turn,
} from "./orchestrator-tick-helpers.ts";

// ------------------------------------------------- le compte rendu de relecture et les propositions de PR (T-24)

const REPORT = (title: string) => `## What was done\nthe list\n\n## What was verified\ntests\n\n## Needs your attention\nnot run here: the e2e\n\n## Pull request\n${title}\n\nBody of ${title}`;

const proposals = async (tickets: Connector) =>
  (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.startsWith("[forge pr] ")).map((c) => [c.author, c.subtask, c.text]);

async function devDone(tickets: Connector, host: FakeHost, subtask: string, report: string): Promise<void> {
  await tickets.setSubtaskStatus({ id: subtask, status: "in-dev" });
  host.executors[0].mission = { kind: "dev", ticket: "T-2", subtask, repository: "web", branch: `agent/${subtask}`, base: "origin/main" };
  host.executors[0].session = "working";
  host.finish("a", report === null ? {} : { report });
}

test("T-49: a dev report's Pull request section writes nothing: the QA is the only source of the texts", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  await devDone(tickets, host, "T-2.1", REPORT("feat: the list"));
  await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(await proposals(tickets), []);
});

test("T-49: a QA ok writes one text per sub-task to ship, as the orchestrator; a redone QA replaces them", async () => {
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", { verdict: "ok", defects: [] });
  await turn({ tickets, host, cursor });
  assert.deepEqual((await proposals(tickets)).map((p) => [p[0], p[1]]), [["orchestrator", "T-2.1"], ["orchestrator", "T-2.2"]]);
  // The ticket comes back to qa (a fix, a replacement) and the QA is redone: the new texts replace the old ones.
  await tickets.setTicketStatus({ id: "T-2", status: "qa" });
  host.executors[0].mission = { kind: "qa", ticket: "T-2", subtask: "T-2.2", repository: "web", branch: "agent/T-2.2", base: "agent/T-2.1" };
  host.qaDone("a", { verdict: "ok", defects: [], prs: [
    { subtask: "T-2.1", title: "feat: one, again", body: "b1" }, { subtask: "T-2.2", title: "feat: T-2.2", body: "Body of T-2.2" },
  ] });
  await turn({ tickets, host, cursor });
  const all = await proposals(tickets);
  assert.equal(all.length, 3, "the identical text of T-2.2 is not written twice");
  assert.ok(String(all.at(-1)?.[2]).includes("feat: one, again"));
});

test("T-49: a QA ko writes no text; a QA ok without the text of a sub-task to ship is refused, naming it, and the QA runs again", async () => {
  const ko = await inQa();
  ko.host.qaDone("a", { verdict: "ko", defects: [{ subtask: "T-2.1", text: "d" }], prs: [{ subtask: "T-2.1", title: "t", body: "b" }] });
  await turn({ tickets: ko.tickets, host: ko.host, cursor: ko.cursor });
  assert.deepEqual(await proposals(ko.tickets), []);
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", { verdict: "ok", defects: [], prs: [{ subtask: "T-2.1", title: "feat: one", body: "b" }] });
  const r = await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa", "no verdict counts");
  assert.ok(r.qa.every((x) => x.verdict === "started"), "no verdict: the QA starts again");
  assert.deepEqual(await proposals(tickets), []);
  const comments = (await tickets.listComments({ ticket: "T-2" })).comments;
  assert.ok(comments.some((c) => c.text.startsWith("[forge qa] refused") && c.text.includes("T-2.2") && !c.text.includes("T-2.1,")));
  assert.ok(!comments.some((c) => c.text.startsWith("[forge qa] ok")));
  // Replayed, the refusal is not written twice.
  cursor.value = 0;
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.startsWith("[forge qa] refused")).length, 1);
});

// T-59 point 4 (rule 3): the refusal of an ok without texts is bounded; at the bound a problem tells the
// human, the QA no longer starts by itself, and Retry what is stuck (clearWaits) gives it more tries.
test("T-59: three refused oks in a row stop the QA with a problem naming the ticket and what is missing; clearWaits lets it run again", async () => {
  const { tickets, host, cursor } = await inQa();
  const refusals = new Map<string, number>();
  const why = new Map<string, Problem>();
  const refuseOnce = async () => {
    host.executors[0].mission = { kind: "qa", ticket: "T-2", subtask: "T-2.2", repository: "web", branch: "agent/T-2.2", base: "agent/T-2.1" };
    host.qaDone("a", { verdict: "ok", defects: [], prs: [{ subtask: "T-2.1", title: "feat: one", body: "b" }] });
    return turn({ tickets, host, cursor, refusals, why });
  };
  for (const n of [1, 2]) {
    const r = await refuseOnce();
    assert.ok(!r.problems.some((p) => p.code === "qa-refused"), `refusal ${n}`);
    assert.ok(r.qa.some((x) => x.verdict === "started"), `refusal ${n}: the QA starts again`);
  }
  host.calls.length = 0;
  const r3 = await refuseOnce();
  const stuck = r3.problems.filter((p) => p.code === "qa-refused");
  assert.equal(stuck.length, 1);
  assert.deepEqual([stuck[0]!.ticket, stuck[0]!.text.includes("T-2.2")], ["T-2", true]);
  assert.ok(!r3.qa.some((x) => x.verdict === "started"), "no QA after the bound");
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
  // The next turns say it again and start nothing.
  const r4 = await turn({ tickets, host, cursor, refusals, why });
  assert.equal(r4.problems.filter((p) => p.code === "qa-refused").length, 1);
  assert.ok(!r4.qa.some((x) => x.verdict === "started"));
  // Retry what is stuck: the QA starts again.
  assert.equal(clearWaits(refusals, why, "T-2"), 1);
  // The executor freed by the refusals took another ticket meanwhile: free it.
  host.executors[0].mission = null;
  const r5 = await turn({ tickets, host, cursor, refusals, why });
  assert.ok(r5.qa.some((x) => x.verdict === "started"));
  assert.ok(!r5.problems.some((p) => p.code === "qa-refused"));
});

test("T-59: an ok on a stack with nothing left to ship (all merged) needs no text and passes", async () => {
  const { tickets, host, cursor } = await inQa();
  for (const id of ["T-2.1", "T-2.2"]) await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", text: `[forge pr] merged: ${id}\n` });
  host.qaDone("a", { verdict: "ok", defects: [], prs: [] });
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
});

test("T-49: a merged sub-task is not in the pile: it needs no text and gets none", async () => {
  const { tickets, host, cursor } = await inQa();
  await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", text: "[forge pr] merged: T-2.1\n" });
  host.qaDone("a", { verdict: "ok", defects: [], prs: [{ subtask: "T-2.2", title: "feat: two", body: "b" }, { subtask: "T-2.1", title: "stale", body: "b" }] });
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  assert.deepEqual((await proposals(tickets)).filter((p) => !String(p[2]).startsWith("[forge pr] merged")).map((p) => p[1]), ["T-2.2"]);
});

test("T-24: a QA ok writes one review report, the human's attention first; a replay does not write it twice", async () => {
  const { tickets, host, cursor } = await inQa();
  await tickets.addComment({ ticket: "T-2", author: "a", kind: "note", subtask: "T-2.1", text: `[forge report] T-2.1\n\n${REPORT("feat: wrong")}` });
  host.qaDone("a", { verdict: "ok", defects: [] }, "## What was verified\nran it");
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  const reviews = (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.startsWith("[forge review]"));
  assert.equal(reviews.length, 1);
  const t = reviews[0].text;
  assert.ok(t.indexOf("## Needs your attention") < t.indexOf("## What was done") && t.indexOf("## What was done") < t.indexOf("## What was verified"), t);
  assert.ok(t.includes("not run here: the e2e"), t);
  cursor.value = 0;
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.startsWith("[forge review]")).length, 1);
});

// T-26: a review deposited while the ticket was busy is created before the QA, which then runs once.
const deposit = (tickets: Connector) =>
  tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", text: receivedText([{ fixes: "T-2.1", title: "T fix it", text: "fix it" }]) });

const fixesOf = async (tickets: Connector) => (await tickets.listSubtasks({ ticket: "T-2" })).filter((s) => s.kind === "fix");

test("a review deposited during a replacement is created when the replacement ends, before the QA; the Pilot is woken", async () => {
  const { tickets, host, cursor } = await finished("qa");
  await tickets.setTicketStatus({ id: "T-2", status: "dev" });
  await deposit(tickets);
  await turn({ tickets, host, cursor });
  assert.equal((await fixesOf(tickets)).length, 1);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
  assert.ok(!host.assigned.some((a) => a.mission.kind === "qa"), "no QA on a stack that is about to change");
  assert.equal(host.notices.length, 1);
  assert.equal(host.notices[0]!.to, "pilot");
  assert.equal(host.notices[0]!.what, "fixes-created");
  assert.equal(host.notices[0]!.subtasks.length, 1);
  // Replayed, nothing is created twice.
  await turn({ tickets, host, cursor });
  assert.equal((await fixesOf(tickets)).length, 1);
  assert.equal(host.notices.length, 1);
});

test("a review of more than 50 fixes wakes the Pilot in batches of at most 50, none lost", async () => {
  const { tickets, host, cursor } = await finished("qa");
  await tickets.setTicketStatus({ id: "T-2", status: "dev" });
  // Une revue ne dépasse pas FIXES_MAX (20) : 120 correctifs, six revues créées dans le même tour.
  for (let r = 0; r < 6; r++) {
    const fixes = Array.from({ length: 20 }, (_, i) => ({ fixes: "T-2.1", title: `T fix ${r}.${i}`, text: `fix ${r}.${i}` }));
    await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", text: receivedText(fixes) });
  }
  await turn({ tickets, host, cursor });
  assert.equal((await fixesOf(tickets)).length, 120);
  assert.deepEqual(host.notices.map((n) => n.subtasks.length), [50, 50, 20]);
  assert.equal(new Set(host.notices.flatMap((n) => n.subtasks)).size, 120);
});

test("a host that refuses the wake-up is not swallowed: the error is raised after every batch was tried, and the fixes stay created once", async () => {
  const { tickets, host, cursor } = await finished("qa");
  await tickets.setTicketStatus({ id: "T-2", status: "dev" });
  host.failNotify = new HostError("tell: refused");
  await deposit(tickets);
  const problems = await turn({ tickets, host, cursor });
  assert.equal((await fixesOf(tickets)).length, 1);
  assert.ok(JSON.stringify(problems).includes("tell: refused"), JSON.stringify(problems));
  host.failNotify = null;
  await turn({ tickets, host, cursor });
  assert.equal((await fixesOf(tickets)).length, 1);
});

test("a QA under way when the review arrives is told to stop, keeps its grace, then is released and the fixes are created", async () => {
  const { tickets, host, cursor } = await finished("qa");
  const qaStopping = new Map<string, number>();
  let at = 1_000_000;
  const deps = () => ({ tickets, host, cursor, qaStopping, now: () => at });
  await turn(deps());
  assert.equal(host.assigned.at(-1)?.mission.kind, "qa");
  await deposit(tickets);
  await turn(deps());
  assert.deepEqual(host.notices.map((n) => [n.to, n.what]), [["a", "qa-stopped"]]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
  assert.equal((await fixesOf(tickets)).length, 0);
  // Inside the grace: nothing more, the agent is not told twice.
  at += 60_000;
  await turn(deps());
  assert.equal(host.notices.length, 1);
  assert.equal((await fixesOf(tickets)).length, 0);
  // After it: released, fixes created, ticket back to dev.
  at += 10 * 60_000;
  await turn(deps());
  assert.equal((await fixesOf(tickets)).length, 1);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
  assert.ok(host.calls.includes("release a"));
  assert.ok(host.notices.some((n) => n.to === "pilot" && n.what === "fixes-created"));
  assert.equal(host.executors[0]!.mission?.kind === "qa", false);
});

test("a QA told to stop that reports its findings in time keeps them; the review is created once their fix is done, before the next QA", async () => {
  const { tickets, host, cursor } = await finished("qa");
  const qaStopping = new Map<string, number>();
  const deps = () => ({ tickets, host, cursor, qaStopping, now: () => 1_000_000 });
  await turn(deps());
  await deposit(tickets);
  await turn(deps());
  host.qaDone("a", { verdict: "ko", defects: [{ subtask: "T-2.2", text: "the list is empty" }] });
  await turn(deps());
  const defect = await fixesOf(tickets);
  assert.deepEqual(defect.map((f) => f.fixes), ["T-2.2"]);
  assert.equal(pendingReviews((await tickets.listComments({ ticket: "T-2" })).comments).length, 1);
  await tickets.setSubtaskStatus({ id: defect[0]!.id, status: "done" });
  host.executors[0]!.mission = null;
  await turn(deps());
  assert.deepEqual((await fixesOf(tickets)).map((f) => f.fixes).sort(), ["T-2.1", "T-2.2"]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
  assert.equal(pendingReviews((await tickets.listComments({ ticket: "T-2" })).comments).length, 0);
  assert.equal(host.assigned.filter((a) => a.mission.kind === "qa").length, 1);
});

test("a ticket that comes back to human-review after a first review wakes the Pilot; its first review does not", async () => {
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", { verdict: "ok", defects: [] });
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  assert.equal(host.notices.length, 0);
  // A replacement and a second QA: the Pilot, who may wait for the human, is told by forge.
  await tickets.setTicketStatus({ id: "T-2", status: "dev" });
  await backInQa(tickets, host);
  host.qaDone("a", { verdict: "ok", defects: [] });
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  assert.deepEqual(host.notices.map((n) => [n.to, n.what, n.ticket]), [["pilot", "returned", "T-2"]]);
  // Replayed, it is not told twice.
  await turn({ tickets, host, cursor });
  assert.equal(host.notices.length, 1);
});

test("a QA ok on a spec that still has the required-checks section goes to human-review, whatever its V<n> lines say (T-115)", async () => {
  for (const report of ["all fine, V2 was not run", "ok", "- V1: pnpm test passed, no commit", "- V1: non faite | no KVM here", "- V2: faite | x | y | abc1234\n- V1: ???"]) {
    const { tickets, host, cursor } = await inQaWithSpec(SPEC);
    host.qaDone("a", { verdict: "ok", defects: [] }, report);
    await turn({ tickets, host, cursor });
    assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review", report);
    assert.equal((await tickets.listRequests({ ticket: "T-2" })).length, 0, report);
    const texts = (await tickets.listComments({ ticket: "T-2" })).comments.map((c) => c.text);
    assert.equal(texts.some((t) => t.startsWith("[forge checks]") || t.startsWith("[forge proofs]") || t.startsWith("[forge qa] refused")), false, report);
    const review = texts.find((t) => t.startsWith("[forge review]"))!;
    assert.equal(review.includes("Proofs left for you"), false);
  }
});

// Un ticket que retenait une demande `[forge checks]` à la mise à jour de l'hôte.
async function heldByChecksRequest(answer: string | null) {
  const c = await inQaWithSpec(SPEC);
  await c.tickets.setTicketStatus({ id: "T-1", status: "todo" });
  c.host.qaDone("a", { verdict: "ok", defects: [] }, "ok");
  await turn(c);
  await pause();
  await c.tickets.setTicketStatus({ id: "T-2", status: "qa" });
  const req = await c.tickets.openRequest({ ticket: "T-2", subtask: "T-2.2", text: "[forge checks] Required checks not done:\n- V1 [équipe] pnpm test\n", context: "required checks" });
  if (answer !== null) await c.tickets.answerRequest({ ticket: "T-2", id: req.id, text: answer });
  return { ...c, req };
}

for (const answer of [null, "Dispense: V1"]) {
  test(`a ticket held by a [forge checks] request (${answer === null ? "open" : "answered"}) goes to human-review on the next tick, with nothing to answer (T-115)`, async () => {
    const c = await heldByChecksRequest(answer);
    const r = await turn(c);
    assert.equal((await c.tickets.getTicket({ id: "T-2" })).status, "human-review");
    assert.equal(r.qa.filter((x) => x.verdict === "started").length, 0);
    if (answer === null) assert.equal((await c.tickets.listRequests({ ticket: "T-2" })).find((x) => x.id === c.req.id)!.answer, null);
  });
}

test("a [forge checks] request held open is no wait for the human; code written since the verdict sends the ticket back through the QA (T-115)", async () => {
  const c = await heldByChecksRequest(null);
  await pause();
  await c.tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", text: "[forge replay] agent/T-2.1 replayed by the program on origin/main (1 commit, abc to def)" });
  const r = await turn(c);
  assert.equal((await c.tickets.getTicket({ id: "T-2" })).status, "qa");
  assert.equal(r.qa.filter((x) => x.verdict === "started").length, 1);
});

// T-45, règle 3 : une revue refusée ne disparaît pas. Elle reste visible (avec sa raison) au tour
// suivant et au troisième, le Pilote est prévenu une seule fois ; redéposée ou écartée, elle s'en va.
const refusedList = async (tickets: Connector) => refusedReviews((await tickets.listComments({ ticket: "T-2" })).comments);

const altered = (tickets: Connector) =>
  tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", text: receivedText([{ fixes: "T-2.1", title: "two\nlines", text: "x" }]) });

test("a refused review stays visible with its reason on the next turns, the Pilot is told once; discarded, it disappears", async () => {
  const { tickets, host, cursor } = await finished("human-review");
  const c = await altered(tickets);
  await turn({ tickets, host, cursor });
  assert.equal((await fixesOf(tickets)).length, 0);
  assert.deepEqual(host.notices.map((n) => n.what), ["fixes-refused"]);
  for (let i = 0; i < 2; i++) {
    await turn({ tickets, host, cursor });
    const [r] = await refusedList(tickets);
    assert.equal(r?.id, c.id);
    assert.match(r?.refused ?? "", /title of fix 1/);
  }
  assert.equal(host.notices.length, 1, "told once");
  await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", text: discardedText(c.id) });
  assert.deepEqual(await refusedList(tickets), []);
});

test("a refused review disappears from the readings when a new review is deposited", async () => {
  const { tickets, host, cursor } = await finished("human-review");
  await altered(tickets);
  await turn({ tickets, host, cursor });
  assert.equal((await refusedList(tickets)).length, 1);
  await deposit(tickets);
  assert.deepEqual(await refusedList(tickets), []);
});
