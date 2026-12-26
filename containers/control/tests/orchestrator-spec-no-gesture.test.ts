// T-165 : plus de geste pour demander la spec. Tout répondu, l'entretien clos, le Pilote dépose la spec ; le canal écrit `answers`.
// Règle 1 (le garde tient au dépôt : une question ouverte retient la spec ; le verbe gardé reste à l'humain et sans effet),
// règle 2 (le fichier `answers` que lit une mission) et règle 3 (les transitions de la préparation et l'état du Pilote).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import type { HostApi } from "../src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { lastRevision, pilotState, questionsOf } from "../../../shared/src/ticket/preparation.ts";
import { actionsOf } from "../../../host/src/workstation-api/actions.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };
const host = { base: async () => ({ base: "main", present: true }) } as unknown as HostApi;

// Une horloge qui avance d'une milliseconde à chaque lecture : deux écritures ne portent jamais la même heure. Avec l'horloge
// réelle, la dernière réponse et la lecture de la boîte tombaient parfois dans la même milliseconde, et la règle « à la même
// milliseconde ou après » (preparation.ts, `from`) gardait le ticket dans la file après le dépôt de la spec (T-185).
function steadyClock(): () => Date {
  let t = Date.parse("2026-01-01T00:00:00.000Z");
  return () => new Date((t += 1));
}

async function setup(): Promise<{ d: ChannelDeps; tickets: Connector }> {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-no-gesture-")), { now: steadyClock() });
  await tickets.createTicket({ title: "Paginate", description: "Page the list.", repositories: [{ name: "web", base: "main" }] });
  return { d: { tickets, problems: () => [], log: () => {}, host }, tickets };
}
const pilot = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req))) as Reply;
const human = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "human")) as Reply;
const QUESTIONS = [{ text: "How many rows?", context: "c", recommended: "20" }, { text: "Keep the page in the URL?", context: "c", recommended: "Yes" }];
const propose = (d: ChannelDeps, text = "# Spec\n\n20 rows.\n") => pilot(d, { op: "propose-spec", id: "T-1", text, note: "n" });
const phase = async (t: Connector) => (await t.getPreparation({ ticket: "T-1" }))!.phase;
const answersOf = async (t: Connector) => (await t.readMission({ ticket: "T-1" })).answers ?? null;
const answer = (d: ChannelDeps, request: string, text: string, revision = 0) => human(d, { op: "answer", id: "T-1", request, text, revision });
const stateOf = async (t: Connector) => {
  const [prep, requests, { comments }] = [(await t.getPreparation({ ticket: "T-1" }))!, await t.listRequests({ ticket: "T-1" }), await t.listComments({ ticket: "T-1" })];
  return pilotState(prep, questionsOf(requests), comments);
};

async function toAllAnswered(d: ChannelDeps): Promise<void> {
  await human(d, { op: "prepare", id: "T-1" });
  await pilot(d, { op: "ask", id: "T-1", questions: QUESTIONS });
  await answer(d, "1", "25");
  await answer(d, "2", "No");
}

test("the last answer, the end of the interview and the spec, with no gesture of the human, reach the review", async () => {
  const { d, tickets } = await setup();
  await toAllAnswered(d);
  assert.equal((await pilot(d, { op: "end-interview", id: "T-1" })).ok, true);
  assert.equal(await answersOf(tickets), null, "nothing is written before the spec is deposited");
  const r = await propose(d);
  assert.equal(r.ok, true);
  assert.equal(await phase(tickets), "spec-review");
  assert.equal(lastRevision(await tickets.listRevisions({ ticket: "T-1" }), "spec")!.approvedAt, null);
  const answers = (await answersOf(tickets))!;
  assert.ok(answers.includes("How many rows?") && answers.includes("25") && answers.includes("No"), answers);
});

test("an open question holds the spec; ask after the end of the interview holds it again", async () => {
  const { d, tickets } = await setup();
  await human(d, { op: "prepare", id: "T-1" });
  await pilot(d, { op: "ask", id: "T-1", questions: QUESTIONS });
  await answer(d, "1", "25");
  // L'entretien ne se clôt pas avec une question ouverte.
  assert.equal((await pilot(d, { op: "end-interview", id: "T-1" })).ok, false);
  const refused = await propose(d);
  assert.deepEqual([refused.ok, refused.code], [false, "phase"]);
  await answer(d, "2", "No");
  await pilot(d, { op: "end-interview", id: "T-1" });
  // Le Pilote republie une question après la clôture : la clôture tombe, la spec est refusée de nouveau.
  await pilot(d, { op: "ask", id: "T-1", questions: [{ text: "Which sort?", context: "c", recommended: "name" }] });
  assert.equal((await propose(d)).ok, false);
  assert.equal(await phase(tickets), "interview");
  assert.equal(await answersOf(tickets), null);
});

test("the guard holds at the deposit itself: a closed interview with a question open is refused", async () => {
  const { d, tickets } = await setup();
  await toAllAnswered(d);
  await pilot(d, { op: "end-interview", id: "T-1" });
  // Une demande ouverte que la clôture n'a pas vue (une base qui la rend plus tard) : la clôture reste posée.
  const real = tickets.listRequests.bind(tickets);
  const open = { ...(await real({ ticket: "T-1" }))[0]!, answer: null, answeredAt: null };
  const dd = { ...d, tickets: { ...tickets, listRequests: async () => [open] } as Connector };
  const r = await propose(dd);
  assert.deepEqual([r.ok, r.code], [false, "phase"]);
  assert.equal(await phase(tickets), "interview");
});

test("an answer changed before the spec wakes the Pilot, and the answers file reflects it; after the deposit it is refused", async () => {
  const { d, tickets } = await setup();
  await toAllAnswered(d);
  await pilot(d, { op: "end-interview", id: "T-1" });
  const q = (await tickets.listRequests({ ticket: "T-1" }))[0]!;
  const changed = await human(d, { op: "answer", id: "T-1", request: "1", text: "30", revision: q.revision });
  assert.deepEqual([changed.ok, changed.wake], [true, true]);
  assert.equal((await propose(d)).ok, true);
  const answers = (await answersOf(tickets))!;
  assert.ok(answers.includes("30") && !answers.includes("25"), answers);
  const late = await human(d, { op: "answer", id: "T-1", request: "1", text: "40", revision: q.revision + 1 });
  assert.deepEqual([late.ok, late.code], [false, "phase"]);
});

test("the Pilot's state: the human's while a question is open, the Pilot's questions after the last answer, the spec once closed", async () => {
  const { d, tickets } = await setup();
  await human(d, { op: "prepare", id: "T-1" });
  await pilot(d, { op: "ask", id: "T-1", questions: QUESTIONS });
  await pilot(d, { op: "inbox", id: "T-1" });
  assert.equal((await stateOf(tickets)).queued, undefined, "a question is open: the ticket is the human's");
  await answer(d, "1", "25");
  await answer(d, "2", "No");
  const answered = await stateOf(tickets);
  assert.deepEqual([answered.on, answered.queued], ["questions", true]);
  await pilot(d, { op: "end-interview", id: "T-1" });
  const closed = await stateOf(tickets);
  assert.deepEqual([closed.on, closed.queued], ["spec", true]);
  const line = ((await pilot(d, { op: "tickets" })) as unknown as { tickets: { id: string; awaits: string | null }[] }).tickets.find((t) => t.id === "T-1")!;
  assert.equal(line.awaits, null, "nothing waits for the human: never spec-request any more");
});

test("a ticket stopped before the update (closed, all answered, nobody asked) is the Pilot's, and the host offers nothing", async () => {
  const { d, tickets } = await setup();
  await toAllAnswered(d);
  await pilot(d, { op: "end-interview", id: "T-1" });
  const s = await stateOf(tickets);
  assert.deepEqual([s.on, s.queued, s.rank], ["spec", true, undefined]);
  const prep = (await tickets.getPreparation({ ticket: "T-1" }))!;
  const questions = questionsOf(await tickets.listRequests({ ticket: "T-1" })).map((q) => ({ id: q.id, answer: q.answer, revision: q.revision }));
  const reading = { ticket: { status: "spec" }, requests: [], problems: [], preparation: { phase: prep.phase, interviewEnded: true, questions, spec: { revisions: [] }, split: { revisions: [] } } };
  assert.ok(!actionsOf(reading as never).some((a) => a.verb === "ticket.spec-request"));
});

test("the kept verb answers without error and writes nothing, at every point of the interview", async () => {
  const { d, tickets } = await setup();
  await human(d, { op: "prepare", id: "T-1" });
  await pilot(d, { op: "ask", id: "T-1", questions: QUESTIONS });
  await answer(d, "1", "25");
  const snapshot = async () => JSON.stringify([await tickets.getPreparation({ ticket: "T-1" }), await tickets.listComments({ ticket: "T-1" }), await tickets.readMission({ ticket: "T-1" }), await tickets.listRevisions({ ticket: "T-1" })]);
  // Question ouverte, puis tout répondu et non clos, puis clos : l'ancien geste y refusait ou écrivait.
  for (const step of ["open", "answered", "closed"]) {
    if (step === "answered") await answer(d, "2", "No");
    if (step === "closed") await pilot(d, { op: "end-interview", id: "T-1" });
    const before = await snapshot();
    const r = await human(d, { op: "spec-request", id: "T-1" });
    assert.deepEqual([r.ok, r.phase], [true, "interview"], step);
    assert.equal(await snapshot(), before, step);
  }
  assert.equal(await answersOf(tickets), null);
});

test("the kept verb is the human's alone: the Pilot and the missions are refused", async () => {
  const { d, tickets } = await setup();
  await toAllAnswered(d);
  await pilot(d, { op: "end-interview", id: "T-1" });
  const r = await pilot(d, { op: "spec-request", id: "T-1" });
  assert.equal(r.ok, false);
  assert.equal(await phase(tickets), "interview");
  // Le Pilote n'a aucun verbe qui écrive `answers`.
  assert.equal((await pilot(d, { op: "write-mission", id: "T-1", file: "answers", text: "forged" })).ok, false);
  assert.equal(await answersOf(tickets), null);
});

test("with approve-spec ticked, the answers lead to the approved spec with no gesture, and the review says who approved", async () => {
  const { d, tickets } = await setup();
  await human(d, { op: "option", id: "T-1", option: "approve-spec", on: true, by: "alice" });
  await toAllAnswered(d);
  await pilot(d, { op: "end-interview", id: "T-1" });
  const r = await propose(d);
  assert.deepEqual([r.ok, r.autoApproved], [true, true]);
  assert.equal(await phase(tickets), "splitting");
  const v = lastRevision(await tickets.listRevisions({ ticket: "T-1" }), "spec")!;
  assert.equal(v.approvedBy, "forge-auto");
  assert.ok((await answersOf(tickets))!.includes("25"));
});

test("a Pilot that ends the interview and stops without the spec is given its line again, with no gesture of the human (T-161)", async () => {
  const { d, tickets } = await setup();
  await toAllAnswered(d);
  const asked: (string | null)[] = [];
  const hostWith = { ...host, askPilot: async (req: { ticket: string | null }) => { asked.push(req.ticket); return { told: req.ticket !== null, state: "rest", restMs: 0, stuckMs: null }; } } as unknown as HostApi;
  const { pilotPass } = await import("../src/orchestrator/pilot-line.ts");
  await pilot(d, { op: "inbox", id: "T-1" });
  await pilot(d, { op: "end-interview", id: "T-1" });
  assert.equal((await pilotPass(tickets, hostWith)).ticket, "T-1", "closed, all answered, no spec: the ticket is the head of the queue");
  assert.equal((await pilotPass(tickets, hostWith)).ticket, "T-1", "and it stays there until the spec is deposited");
  await propose(d);
  assert.equal((await pilotPass(tickets, hostWith)).ticket, null, "the deposit takes it out of the queue");
});
