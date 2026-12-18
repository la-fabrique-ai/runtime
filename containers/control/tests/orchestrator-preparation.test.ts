// La préparation d'un ticket depuis un écran (lot 4, PR 2) : les verbes du
// Pilote sur son canal, les gestes de l'humain sur le canal réservé, les
// phases, les rejeux et les versions périmées (décision 89).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import type { HostApi } from "../src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";

type Reply = { ok: boolean; error?: string; code?: string; current?: number; [k: string]: unknown };

// L'hôte qui dit `main` présente pour chaque dépôt.
const host = { base: async () => ({ base: "main", present: true }) } as unknown as HostApi;

async function setup(): Promise<{ d: ChannelDeps; tickets: Connector }> {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-prep-")));
  await tickets.createTicket({ title: "Paginate", description: "Page the list.", repositories: [{ name: "web", base: "main" }] });
  return { d: { tickets, problems: () => [], log: () => {}, host }, tickets };
}

const pilot = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req))) as Reply;
const human = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "human")) as Reply;
const phaseOf = async (t: Connector) => (await t.getPreparation({ ticket: "T-1" }))?.phase ?? null;

const QUESTIONS = [
  { text: "How many rows per page?", context: "The brief names no size.", recommended: "20" },
  { text: "Keep the page in the URL?", context: "A shared link would keep it.", recommended: "Yes" },
];
const ITEMS = [
  { repository: "web", title: "The pager", text: "Add the pager.", covers: ["20 rows per page"] },
  { repository: "web", title: "The page in the URL", text: "Keep ?page= in the URL.", covers: ["a shared link keeps its page"] },
];

// Jusqu'à la revue de la spec : préparé, deux questions répondues, la spec v1 proposée.
async function toSpecReview(d: ChannelDeps): Promise<void> {
  assert.equal((await human(d, { op: "prepare", id: "T-1", by: "Ada" })).ok, true);
  assert.equal((await pilot(d, { op: "ask", id: "T-1", questions: QUESTIONS })).ok, true);
  assert.equal((await human(d, { op: "answer", id: "T-1", request: "1", accept: true, revision: 0 })).ok, true);
  assert.equal((await human(d, { op: "answer", id: "T-1", request: "2", text: "No", revision: 0 })).ok, true);
  assert.equal((await pilot(d, { op: "end-interview", id: "T-1" })).ok, true);
  assert.equal((await human(d, { op: "spec-request", id: "T-1" })).ok, true);
  assert.equal((await pilot(d, { op: "propose-spec", id: "T-1", text: "# Spec\n\n20 rows.\n", note: "From the two answers." })).ok, true);
}

test("decision 95: a question of the Pilot is not in the ticket's requests, and the list does not count it as waiting", async () => {
  const { d, tickets } = await setup();
  await tickets.openRequest({ ticket: "T-1", text: "How many rows?", context: "None in the brief." });
  const t = await pilot(d, { op: "ticket", id: "T-1" });
  assert.deepEqual(t.requests, []);
  const list = await pilot(d, { op: "tickets" }) as unknown as { tickets: { waiting: number; awaits: string | null }[] };
  assert.deepEqual([list.tickets[0]!.waiting, list.tickets[0]!.awaits], [0, null]);
});

test("a preparation from prepare to launched: questions, answers, the spec and its change, the split, the stack", async () => {
  const { d, tickets } = await setup();
  const prep = await human(d, { op: "prepare", id: "T-1", by: "Ada" });
  assert.deepEqual([prep.ok, prep.already, prep.phase, prep.wake], [true, false, "interview", true]);
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "spec");
  assert.equal((await tickets.getPreparation({ ticket: "T-1" }))!.openedBy, "Ada");

  const inbox = await pilot(d, { op: "inbox", id: "T-1" });
  assert.equal(inbox.ok, true);
  assert.equal((inbox.preparation as { phase: string }).phase, "interview");
  assert.notEqual((await tickets.getPreparation({ ticket: "T-1" }))!.pilotReadAt, null);
  // Points a QA proposed and the human accepted reach the Pilot as the QA's text, apart from the human's details.
  await tickets.addComment({ ticket: "T-1", author: "qa-proposal", kind: "note", text: "[forge follow-up] added T-9 3\nPoints from the QA\n\n- a.ts: rename" });
  const withQa = await pilot(d, { op: "inbox", id: "T-1" }) as unknown as { qaPoints: { text: string }[]; details: unknown[] };
  assert.equal(withQa.qaPoints.length, 1);
  assert.deepEqual(withQa.details, []);

  assert.equal((await pilot(d, { op: "ask", id: "T-1", questions: QUESTIONS })).ok, true);
  const answered = await human(d, { op: "answer", id: "T-1", request: "1", accept: true, revision: 0, by: "Ada" });
  assert.deepEqual([answered.ok, answered.wake, answered.request], [true, true, { id: "1", revision: 1 }]);
  assert.equal((await human(d, { op: "answer", id: "T-1", request: "2", text: "No", revision: 0 })).wake, true);
  const [q1, q2] = await tickets.listRequests({ ticket: "T-1" });
  assert.deepEqual([q1!.answer, q1!.answeredBy, q2!.answer], ["20", "Ada", "No"]);

  const early = await human(d, { op: "spec-request", id: "T-1" });
  assert.deepEqual([early.ok, early.code], [false, "refused"], "refused: the interview is not ended");
  assert.equal((await pilot(d, { op: "end-interview", id: "T-1" })).ok, true);
  const asked = await human(d, { op: "spec-request", id: "T-1" });
  assert.deepEqual([asked.ok, asked.phase, asked.wake], [true, "spec-writing", true]);
  const answers = (await tickets.readMission({ ticket: "T-1" })).answers!;
  assert.ok(answers.includes("How many rows per page?") && answers.includes("20") && answers.includes("Keep the page in the URL?"), answers);

  assert.equal((await pilot(d, { op: "propose-spec", id: "T-1", text: "# Spec\n\nv1\n", note: "From the answers." })).ok, true);
  assert.equal(await phaseOf(tickets), "spec-review");
  const change = await human(d, { op: "request-change", id: "T-1", file: "spec", revision: 1, text: "Say 25 rows.", gesture: "g-1", by: "Ada" });
  assert.deepEqual([change.ok, change.phase, change.wake], [true, "spec-writing", true]);
  const c = (await tickets.listComments({ ticket: "T-1" })).comments.at(-1)!;
  assert.deepEqual([c.author, c.kind, c.gesture, c.by, c.text], ["human", "change-request", "g-1", "Ada", "[forge change] spec 1\nSay 25 rows."]);
  assert.equal((await pilot(d, { op: "propose-spec", id: "T-1", text: "# Spec\n\nv2\n", note: "25 rows." })).ok, true);
  const approved = await human(d, { op: "approve", id: "T-1", file: "spec", revision: 2, by: "Ada" });
  assert.deepEqual([approved.ok, approved.phase, approved.wake], [true, "splitting", true]);
  assert.equal((await tickets.readMission({ ticket: "T-1" })).spec, "# Spec\n\nv2\n");

  assert.equal((await pilot(d, { op: "propose-split", id: "T-1", subtasks: ITEMS, note: "Two steps." })).ok, true);
  const launched = await human(d, { op: "approve", id: "T-1", file: "split", revision: 1, by: "Ada" });
  assert.deepEqual([launched.ok, launched.phase, launched.wake, launched.subtasks], [true, "launched", false, ["T-1.1", "T-1.2"]]);
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "dev");
  const subs = await tickets.listSubtasks({ ticket: "T-1" });
  assert.deepEqual(subs.map((s) => [s.title, s.text, s.rank]), [["The pager", "Add the pager.", 1], ["The page in the URL", "Keep ?page= in the URL.", 2]]);
  const split = (await tickets.readMission({ ticket: "T-1" })).split!;
  assert.ok(split.includes("The pager") && split.includes("a shared link keeps its page"), split);
  const v = (await tickets.listRevisions({ ticket: "T-1" })).find((r) => r.file === "split")!;
  assert.equal(v.approvedBy, "Ada");
});

test("phase refusals: a Pilot verb, a gesture, prepare on a ticket opened in the terminal; each says the phase", async () => {
  const { d, tickets } = await setup();
  await human(d, { op: "prepare", id: "T-1" });
  const spec = await pilot(d, { op: "propose-spec", id: "T-1", text: "x", note: "n" });
  assert.equal(spec.code, "phase");
  assert.match(spec.error!, /interview/);
  const approve = await human(d, { op: "approve", id: "T-1", file: "spec", revision: 1 });
  assert.equal(approve.code, "phase");
  assert.match(approve.error!, /interview/);
  // Un ticket ouvert dans le terminal : aucun geste, aucun verbe du §5.
  const other = await tickets.createTicket({ title: "Other", description: "d", repositories: [{ name: "web", base: "main" }] });
  assert.equal((await pilot(d, { op: "open", id: other.id })).ok, true);
  assert.equal((await human(d, { op: "prepare", id: other.id })).code, "phase");
  assert.equal((await human(d, { op: "tell", id: other.id, text: "hi", gesture: "g-9" })).code, "phase");
  assert.equal((await pilot(d, { op: "inbox", id: other.id })).ok, false);
  assert.equal(await tickets.getPreparation({ ticket: other.id }), null);
});

test("one replay of each kind answers already: prepare, answer, spec-request, approve, a gesture id", async () => {
  const { d, tickets } = await setup();
  await toSpecReview(d);
  const again = async (req: object) => {
    const r = await human(d, req);
    assert.deepEqual([r.ok, r.already], [true, true], JSON.stringify(r));
  };
  await again({ op: "prepare", id: "T-1" });
  await again({ op: "answer", id: "T-1", request: "2", text: "No", revision: 0 });
  await again({ op: "spec-request", id: "T-1" });
  const told = await human(d, { op: "tell", id: "T-1", text: "Nice.", gesture: "g-2" });
  assert.equal(told.already, false);
  await again({ op: "tell", id: "T-1", text: "Nice.", gesture: "g-2" });
  assert.equal((await tickets.listComments({ ticket: "T-1" })).comments.filter((c) => c.gesture === "g-2").length, 1);
  assert.equal((await human(d, { op: "approve", id: "T-1", file: "spec", revision: 1 })).already, false);
  await again({ op: "approve", id: "T-1", file: "spec", revision: 1 });
  assert.equal(await phaseOf(tickets), "splitting");
});

test("decision 89: a gesture on a version that is not the last is stale, and names the current one", async () => {
  const { d, tickets } = await setup();
  await toSpecReview(d);
  await human(d, { op: "request-change", id: "T-1", file: "spec", revision: 1, text: "More.", gesture: "g-3" });
  await pilot(d, { op: "propose-spec", id: "T-1", text: "v2", note: "More." });
  const r = await human(d, { op: "approve", id: "T-1", file: "spec", revision: 1 });
  assert.deepEqual([r.ok, r.code, r.current], [false, "stale", 2]);
  assert.equal((await tickets.listRevisions({ ticket: "T-1" }))[0]!.approvedAt, null);
  const change = await human(d, { op: "request-change", id: "T-1", file: "spec", revision: 1, text: "Again.", gesture: "g-4" });
  assert.deepEqual([change.code, change.current], ["stale", 2]);
});

test("two answers crossed on the same question: one applied, the other stale; the same text twice: applied, then already", async () => {
  const { d, tickets } = await setup();
  await human(d, { op: "prepare", id: "T-1" });
  await pilot(d, { op: "ask", id: "T-1", questions: QUESTIONS });
  const [a, b] = await Promise.all([
    human(d, { op: "answer", id: "T-1", request: "1", text: "10", revision: 0 }),
    human(d, { op: "answer", id: "T-1", request: "1", text: "30", revision: 0 }),
  ]);
  assert.deepEqual([a.ok, b.ok, b.code, b.current], [true, false, "stale", 1]);
  const q = (await tickets.listRequests({ ticket: "T-1" }))[0]!;
  assert.deepEqual([q.answer, q.revision], ["10", 1]);
  const [c, e] = await Promise.all([
    human(d, { op: "answer", id: "T-1", request: "2", text: "Yes", revision: 0 }),
    human(d, { op: "answer", id: "T-1", request: "2", text: "Yes", revision: 0 }),
  ]);
  assert.deepEqual([c.already, e.already], [false, true]);
  assert.equal((await tickets.listRequests({ ticket: "T-1" }))[1]!.revision, 1);
});

test("a developer's request refuses --revision and --accept; a question of the Pilot needs its revision", async () => {
  const { d, tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "dev" });
  const s = await tickets.createSubtask({ ticket: "T-1", repository: "web", position: 1, rank: 1, kind: "implementation", title: "A", text: "a" });
  await tickets.openRequest({ ticket: "T-1", subtask: s.id, text: "Which limit?" });
  assert.equal((await human(d, { op: "answer", id: "T-1", request: "1", text: "10", revision: 0 })).ok, false);
  assert.equal((await human(d, { op: "answer", id: "T-1", request: "1", accept: true })).ok, false);
  assert.equal((await human(d, { op: "answer", id: "T-1", request: "1", text: "10" })).ok, true);
  await tickets.openRequest({ ticket: "T-1", text: "A question of the Pilot?", context: "c" });
  assert.match((await human(d, { op: "answer", id: "T-1", request: "2", text: "x" })).error!, /revision/);
});

test("decision 84: open, write-mission, create-stack and answer-request are refused on a ticket in preparation", async () => {
  const { d, tickets } = await setup();
  await human(d, { op: "prepare", id: "T-1" });
  await pilot(d, { op: "ask", id: "T-1", questions: QUESTIONS });
  for (const req of [
    { op: "open", id: "T-1" },
    { op: "write-mission", id: "T-1", file: "spec", text: "x" },
    { op: "create-stack", id: "T-1", subtasks: [{ repository: "web", title: "A", text: "a" }] },
    { op: "answer-request", id: "T-1", request: "1", text: "x" },
  ]) {
    const r = await pilot(d, req);
    assert.equal(r.ok, false, req.op);
    assert.match(r.error!, /prepared on a screen/, req.op);
  }
  assert.equal((await tickets.listRequests({ ticket: "T-1" }))[0]!.answer, null);
  assert.deepEqual(await tickets.listSubtasks({ ticket: "T-1" }), []);
  // Le ticket voit sa préparation (forge pilot la lit).
  assert.equal(((await pilot(d, { op: "ticket", id: "T-1" })).preparation as { phase: string }).phase, "interview");
  // Lancé, c'est un ticket comme un autre : la demande d'un développeur se répond par le Pilote.
  await tickets.setPreparation({ ticket: "T-1", phase: "launched" });
  await tickets.setTicketStatus({ id: "T-1", status: "dev" });
  const s = await tickets.createSubtask({ ticket: "T-1", repository: "web", position: 1, rank: 1, kind: "implementation", title: "A", text: "a" });
  const r = await tickets.openRequest({ ticket: "T-1", subtask: s.id, text: "Which limit?" });
  assert.equal((await pilot(d, { op: "answer-request", id: "T-1", request: r.id, text: "10" })).ok, true);
  assert.equal((await pilot(d, { op: "answer-request", id: "T-1", request: "1", text: "x" })).ok, false, "never a question of the Pilot");
  // La question de forge sur un sans objet : seul l'humain y répond (ses réponses comptent vers la borne de deux).
  const q = await tickets.openRequest({ ticket: "T-1", subtask: s.id, text: `[forge no-object] ${s.id}\n${s.id} was returned as having no object, but it carries: x.\n` });
  assert.equal((await pilot(d, { op: "answer-request", id: "T-1", request: q.id, text: "send it back" })).ok, false, "never forge's no-object question");
  assert.equal((await tickets.listRequests({ ticket: "T-1" })).find((x) => x.id === q.id)!.answer, null);
});

test("a question of the Pilot written like a brief change is not one: brief-changed still stops the ticket", async () => {
  const { d, tickets } = await setup();
  await tickets.openRequest({ ticket: "T-1", text: "[forge brief] change 1", context: "c" });
  await tickets.answerRequest({ ticket: "T-1", id: "1", text: "x" });
  await tickets.setTicketStatus({ id: "T-1", status: "dev" });
  await tickets.createSubtask({ ticket: "T-1", repository: "web", position: 1, rank: 1, kind: "implementation", title: "A", text: "a" });
  const r = await human(d, { op: "brief-changed", id: "T-1", change: 1, paths: ["shop/a.md"] });
  assert.deepEqual([r.ok, r.outcome], [true, "stopped"]);
  assert.equal((await tickets.listRequests({ ticket: "T-1", open: true })).filter((q) => q.subtask === "T-1.1").length, 1);
});

test("an approval of the split cut after the stack is finished by its replay, even once the ticket went on to qa", async () => {
  const { d, tickets } = await setup();
  await toSpecReview(d);
  await human(d, { op: "approve", id: "T-1", file: "spec", revision: 1 });
  await pilot(d, { op: "propose-split", id: "T-1", subtasks: ITEMS, note: "Two steps." });
  await human(d, { op: "approve", id: "T-1", file: "split", revision: 1 });
  // L'orchestrateur arrêté avant la phase ; le tour a avancé le ticket depuis.
  await tickets.setPreparation({ ticket: "T-1", phase: "split-review" });
  await tickets.setTicketStatus({ id: "T-1", status: "qa" });
  const r = await human(d, { op: "approve", id: "T-1", file: "split", revision: 1 });
  assert.deepEqual([r.ok, r.already, r.phase, r.subtasks], [true, true, "launched", ["T-1.1", "T-1.2"]]);
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "qa");
});

test("a terminal ticket's answer sends no by to the manager when none is given", async () => {
  const { d, tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "dev" });
  const s = await tickets.createSubtask({ ticket: "T-1", repository: "web", position: 1, rank: 1, kind: "implementation", title: "A", text: "a" });
  await tickets.openRequest({ ticket: "T-1", subtask: s.id, text: "Which limit?" });
  const seen: object[] = [];
  const spy: Connector = { ...tickets, answerRequest: async (a) => { seen.push(a); return tickets.answerRequest(a); } };
  assert.equal((await human({ ...d, tickets: spy }, { op: "answer", id: "T-1", request: "1", text: "10" })).ok, true);
  assert.deepEqual(seen, [{ ticket: "T-1", id: "1", text: "10" }]);
});

test("inbox: what the human wrote stays in news until the Pilot writes, however many times it reads", async () => {
  const { d } = await setup();
  await toSpecReview(d);
  await human(d, { op: "request-change", id: "T-1", file: "spec", revision: 1, text: "Say 25 rows.", gesture: "g-5" });
  const first = await pilot(d, { op: "inbox", id: "T-1" });
  const again = await pilot(d, { op: "inbox", id: "T-1" });
  const texts = (r: Reply) => (r.news as { texts: { text: string }[] }).texts.map((c) => c.text);
  assert.deepEqual(texts(first), ["[forge change] spec 1\nSay 25 rows."]);
  assert.deepEqual(texts(again), ["[forge change] spec 1\nSay 25 rows."]);
  assert.equal(again.since, (again.preparation as { pilotWroteAt: string }).pilotWroteAt);
});

type Line = { id: string; awaits: string | null; waitingSince: string | null; preparing: string | null; pilot: { state: string; on: string | null } | null };
const lineOf = async (d: ChannelDeps) => ((await pilot(d, { op: "tickets" })) as unknown as { tickets: Line[] }).tickets.find((t) => t.id === "T-1")!;

test("the list says what a prepared ticket waits for: question, spec-request, spec-approval; preparing and pilot", async () => {
  const { d, tickets } = await setup();
  await human(d, { op: "prepare", id: "T-1" });
  const fresh = await lineOf(d);
  assert.deepEqual([fresh.awaits, fresh.preparing, fresh.pilot], [null, "interview", { state: "working", on: "questions", since: (await tickets.getPreparation({ ticket: "T-1" }))!.at }]);
  await pilot(d, { op: "ask", id: "T-1", questions: QUESTIONS });
  const asked = await lineOf(d);
  const q1 = (await tickets.listRequests({ ticket: "T-1" }))[0]!;
  assert.deepEqual([asked.awaits, asked.waitingSince, asked.pilot!.state], ["question", q1.at, "waiting"]);
  await human(d, { op: "answer", id: "T-1", request: "1", accept: true, revision: 0 });
  await human(d, { op: "answer", id: "T-1", request: "2", accept: true, revision: 0 });
  await pilot(d, { op: "inbox", id: "T-1" });
  await pilot(d, { op: "end-interview", id: "T-1" });
  assert.equal((await lineOf(d)).awaits, "spec-request");
  await human(d, { op: "spec-request", id: "T-1" });
  assert.deepEqual([(await lineOf(d)).awaits, (await lineOf(d)).pilot!.on], [null, "spec"]);
  await pilot(d, { op: "propose-spec", id: "T-1", text: "s", note: "n" });
  const review = await lineOf(d);
  assert.deepEqual([review.awaits, review.waitingSince, review.preparing], ["spec-approval", (await tickets.listRevisions({ ticket: "T-1" }))[0]!.at, "spec-review"]);
  // Un ticket du terminal : ni préparation ni Pilote.
  const other = await tickets.createTicket({ title: "Other", description: "d", repositories: [{ name: "web", base: "main" }] });
  const plain = ((await pilot(d, { op: "tickets" })) as unknown as { tickets: Line[] }).tickets.find((t) => t.id === other.id)!;
  assert.deepEqual([plain.preparing, plain.pilot], [null, null]);
});

test("the ticket verb gives the Pilot's questions and every version, beside requests", async () => {
  const { d } = await setup();
  await toSpecReview(d);
  const t = await pilot(d, { op: "ticket", id: "T-1" }) as unknown as { questions: { id: string }[]; revisions: { file: string; revision: number }[]; requests: unknown[] };
  assert.deepEqual([t.questions.map((q) => q.id), t.revisions.map((r) => [r.file, r.revision]), t.requests], [["1", "2"], [["spec", 1]], []]);
});

test("a developer's request answered as a gesture replies like every gesture: already false, its phase, no wake", async () => {
  const { d, tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "dev" });
  const s = await tickets.createSubtask({ ticket: "T-1", repository: "web", position: 1, rank: 1, kind: "implementation", title: "A", text: "a" });
  await tickets.openRequest({ ticket: "T-1", subtask: s.id, text: "Which limit?" });
  const r = await human(d, { op: "answer", id: "T-1", request: "1", text: "10", by: "Ada" });
  assert.deepEqual([r.ok, r.already, r.phase, r.wake], [true, false, null, false]);
});

test("approve of a spec that weakens a required check writes the trace note", async () => {
  const { d, tickets } = await setup();
  await toSpecReview(d);
  await tickets.writeMission({ ticket: "T-1", file: "spec", text: "# Spec\n\n## Vérifications exigées\n- V1 [équipe] a\n- V2 [QA] b\n" });
  assert.equal((await human(d, { op: "request-change", id: "T-1", file: "spec", revision: 1, text: "Change.", gesture: "g-1" })).ok, true);
  assert.equal((await pilot(d, { op: "propose-spec", id: "T-1", text: "# Spec\n\n## Vérifications exigées\n- V1 [équipe] a\n", note: "drop V2" })).ok, true);
  assert.equal((await human(d, { op: "approve", id: "T-1", file: "spec", revision: 2 })).ok, true);
  const notes = (await tickets.listComments({ ticket: "T-1" })).comments.filter((c) => c.text.startsWith("[forge checks] spec changed:"));
  assert.equal(notes.length, 1);
  assert.match(notes[0]!.text, /V2 removed/);
});

test("approve refuses a spec whose required checks do not read, and approves nothing", async () => {
  const { d, tickets } = await setup();
  await toSpecReview(d);
  const bad = "# Spec\n\n## Vérifications exigées\n- run the tests\n";
  assert.equal((await human(d, { op: "request-change", id: "T-1", file: "spec", revision: 1, text: "Add checks.", gesture: "g-1" })).ok, true);
  assert.equal((await pilot(d, { op: "propose-spec", id: "T-1", text: bad, note: "checks" })).ok, true);
  const refused = await human(d, { op: "approve", id: "T-1", file: "spec", revision: 2 });
  assert.equal(refused.ok, false);
  assert.match(refused.error!, /required checks/);
  assert.equal((await tickets.listRevisions({ ticket: "T-1" })).find((r) => r.revision === 2)!.approvedAt, null);
});
