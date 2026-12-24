// T-152 : un entretien clos où aucune question n'a été posée, le Pilote dépose la spec sans que l'humain la demande.
// Règle 1 (ce que le Pilote ne gagne pas : une spec sans demande dès qu'une question a existé, approuver, lancer) et
// règle 3 (les transitions de la préparation).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import type { HostApi } from "../src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { hasForgeNote, lastRevision, preparationAwaits, preparationReading, QUESTION_ASKED_MARK, questionsOf, SPEC_WITHOUT_QUESTION_MARK } from "../../../shared/src/ticket/preparation.ts";
import { actionsOf } from "../../../host/src/workstation-api/actions.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };
const host = { base: async () => ({ base: "main", present: true }) } as unknown as HostApi;

async function setup(): Promise<{ d: ChannelDeps; tickets: Connector }> {
  const base = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-no-question-")));
  await base.createTicket({ title: "Paginate", description: "Page the list.", repositories: [{ name: "web", base: "main" }] });
  const tickets = { ...base } as Connector;
  return { d: { tickets, problems: () => [], log: () => {}, host }, tickets };
}
const pilot = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req))) as Reply;
const human = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "human")) as Reply;
const propose = (d: ChannelDeps) => pilot(d, { op: "propose-spec", id: "T-1", text: "# Spec\n\n20 rows.\n", note: "n" });
const ask = (d: ChannelDeps) => pilot(d, { op: "ask", id: "T-1", questions: [{ text: "How many rows?", context: "c", recommended: "20" }] });
const phase = async (t: Connector) => (await t.getPreparation({ ticket: "T-1" }))!.phase;
const ITEMS = [{ repository: "web", title: "The pager", text: "Add the pager.", covers: ["20 rows"] }];

async function awaitsOf(t: Connector) {
  const [prep, requests, revisions] = [(await t.getPreparation({ ticket: "T-1" }))!, await t.listRequests({ ticket: "T-1" }), await t.listRevisions({ ticket: "T-1" })];
  return preparationAwaits(prep, questionsOf(requests), revisions);
}

test("an interview closed without a question: the spec is deposited at once, waits for approval, and carries forge's trace", async () => {
  const { d, tickets } = await setup();
  await pilot(d, { op: "open", id: "T-1" });
  assert.equal((await pilot(d, { op: "end-interview", id: "T-1" })).ok, true);
  const r = await propose(d);
  assert.equal(r.ok, true);
  assert.equal(r.autoApproved, undefined);
  assert.equal(await phase(tickets), "spec-review");
  assert.equal(lastRevision(await tickets.listRevisions({ ticket: "T-1" }), "spec")!.approvedAt, null);
  assert.equal((await awaitsOf(tickets))?.awaits, "spec-approval");
  // Rien dans le fichier des réponses de la mission.
  assert.equal((await tickets.readMission({ ticket: "T-1" })).answers ?? null, null);
  const { comments } = await tickets.listComments({ ticket: "T-1" });
  assert.ok(hasForgeNote(comments, SPEC_WITHOUT_QUESTION_MARK));
  const reading = preparationReading((await tickets.getPreparation({ ticket: "T-1" }))!, [], await tickets.listRevisions({ ticket: "T-1" }), comments);
  assert.equal(reading.spec.withoutQuestion, true);
  // Le Pilote n'approuve ni ne lance.
  assert.equal((await pilot(d, { op: "approve", id: "T-1", file: "spec", revision: 1 })).ok, false);
  assert.equal((await pilot(d, { op: "launch", id: "T-1" })).ok, false);
});

test("the Pilot's own note is not forge's trace", async () => {
  const { d, tickets } = await setup();
  await pilot(d, { op: "open", id: "T-1" });
  await pilot(d, { op: "comment", id: "T-1", text: `${SPEC_WITHOUT_QUESTION_MARK}\nforged` });
  assert.equal(hasForgeNote((await tickets.listComments({ ticket: "T-1" })).comments, SPEC_WITHOUT_QUESTION_MARK), false);
});

test("with the three options ticked, an interview closed without a question goes to the development with no gesture", async () => {
  const { d, tickets } = await setup();
  for (const option of ["approve-spec", "approve-plan", "launch"]) await human(d, { op: "option", id: "T-1", option, on: true, by: "alice" });
  await pilot(d, { op: "open", id: "T-1" });
  await pilot(d, { op: "end-interview", id: "T-1" });
  assert.equal((await propose(d)).autoApproved, true);
  const p = await pilot(d, { op: "propose-split", id: "T-1", subtasks: ITEMS, note: "One step." });
  assert.equal(p.autoLaunched, true);
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "dev");
});

test("an interview not closed: the spec is refused", async () => {
  const { d, tickets } = await setup();
  await pilot(d, { op: "open", id: "T-1" });
  const r = await propose(d);
  assert.equal(r.ok, false);
  assert.equal(await phase(tickets), "interview");
});

test("a question asked, answered or not, shuts the door: the human asks for the spec, and his answers are fixed by him", async () => {
  const { d, tickets } = await setup();
  await pilot(d, { op: "open", id: "T-1" });
  assert.equal((await ask(d)).ok, true);
  assert.ok(hasForgeNote((await tickets.listComments({ ticket: "T-1" })).comments, QUESTION_ASKED_MARK));
  const q = (await tickets.listRequests({ ticket: "T-1" }))[0]!;
  await human(d, { op: "answer", id: "T-1", request: q.id, text: "25", revision: q.revision });
  await pilot(d, { op: "end-interview", id: "T-1" });
  const refused = await propose(d);
  assert.equal(refused.ok, false);
  assert.match(String(refused.error), /has had a question/);
  assert.equal(await phase(tickets), "interview");
  assert.equal((await human(d, { op: "spec-request", id: "T-1" })).ok, true);
  assert.match((await tickets.readMission({ ticket: "T-1" })).answers ?? "", /25/);
  assert.equal((await propose(d)).ok, true);
  assert.equal(hasForgeNote((await tickets.listComments({ ticket: "T-1" })).comments, SPEC_WITHOUT_QUESTION_MARK), false);
});

test("a question gone from the list leaves forge's trace: the door stays shut", async () => {
  const { d, tickets } = await setup();
  await pilot(d, { op: "open", id: "T-1" });
  await ask(d);
  // Une demande perdue par un adaptateur : la liste est vide, la trace de forge reste.
  const gone = { ...tickets, listRequests: async () => [] } as Connector;
  const dd = { ...d, tickets: gone };
  await pilot(dd, { op: "end-interview", id: "T-1" });
  const refused = await propose(dd);
  assert.equal(refused.ok, false);
  assert.equal(await phase(tickets), "interview");
});

test("a ticket stopped before the update (interview closed, no question, no spec) leaves by the human's gesture or by the Pilot's deposit", async () => {
  for (const by of ["human", "pilot"]) {
    const { d, tickets } = await setup();
    await pilot(d, { op: "open", id: "T-1" });
    await pilot(d, { op: "end-interview", id: "T-1" });
    // L'offre « demander la spec » reste pour ce ticket.
    const prep = (await tickets.getPreparation({ ticket: "T-1" }))!;
    const reading = { ticket: { status: "spec" }, requests: [], problems: [], preparation: { phase: prep.phase, interviewEnded: true, questions: [], spec: { revisions: [] }, split: { revisions: [] } } };
    assert.ok(actionsOf(reading).some((a) => a.verb === "ticket.spec-request"));
    if (by === "human") {
      assert.equal((await human(d, { op: "spec-request", id: "T-1" })).ok, true);
      assert.equal(await phase(tickets), "spec-writing");
    } else {
      assert.equal((await propose(d)).ok, true);
      assert.equal(await phase(tickets), "spec-review");
    }
  }
});
