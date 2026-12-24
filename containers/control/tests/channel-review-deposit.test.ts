// T-162 : le Pilote dépose une nouvelle version pendant la relecture. Règle 3 (les transitions : la phase reste, la borne et sa remise
// à zéro, un découpage approuvé n'est plus prêt), règle 1 (ce que le Pilote ne gagne pas : une approbation, une réponse, la trace d'un
// geste de l'humain, une question) et règle 6 (le cas arrivé). Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import type { HostApi } from "../src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { isReady, lastRevision, pilotState, questionsOf } from "../../../shared/src/ticket/preparation.ts";
import { REVIEW_DEPOSITS_MAX, reviewDepositLine, reviewDepositsSince } from "../../../shared/src/ticket/review-deposits.ts";

type Reply = { ok: boolean; error?: string; code?: string; current?: number; [k: string]: unknown };
const host = { base: async () => ({ base: "main", present: true }) } as unknown as HostApi;
const ITEMS = [{ repository: "web", title: "The pager", text: "Add the pager.", covers: ["20 rows"] }];

// Une horloge qui avance d'une seconde à chaque lecture : deux écritures n'ont jamais la même date.
async function setup(): Promise<{ d: ChannelDeps; tickets: Connector }> {
  let t = Date.parse("2026-12-24T10:00:00Z");
  const base = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-review-deposit-")), { now: () => new Date((t += 1000)) });
  await base.createTicket({ title: "Paginate", description: "Page the list.", repositories: [{ name: "web", base: "main" }] });
  const tickets = { ...base } as Connector;
  return { d: { tickets, problems: () => [], log: () => {}, host }, tickets };
}
const pilot = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req))) as Reply;
const human = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "human")) as Reply;
const spec = (d: ChannelDeps, n: number, over: object = {}) => pilot(d, { op: "propose-spec", id: "T-1", text: `# Spec\n\nversion ${n}\n`, note: `note ${n}`, ...over });
const split = (d: ChannelDeps, n: number, over: object = {}) => pilot(d, { op: "propose-split", id: "T-1", subtasks: ITEMS, note: `plan ${n}`, ...over });
const phase = async (t: Connector) => (await t.getPreparation({ ticket: "T-1" }))!.phase;
const revisions = (t: Connector) => t.listRevisions({ ticket: "T-1" });
let gestures = 0;
const comment = (d: ChannelDeps) => human(d, { op: "comment-ticket", id: "T-1", text: "Look at this.", gesture: `g-${++gestures}`, by: "alice" });

// La spec 1 est en relecture.
async function inSpecReview() {
  const s = await setup();
  await pilot(s.d, { op: "open", id: "T-1" });
  await pilot(s.d, { op: "end-interview", id: "T-1" });
  assert.equal((await spec(s.d, 1)).ok, true);
  return s;
}
// La spec est approuvée, le découpage 1 est en relecture.
async function inSplitReview() {
  const s = await inSpecReview();
  assert.equal((await human(s.d, { op: "approve", id: "T-1", file: "spec", revision: 1, by: "alice" })).ok, true);
  assert.equal((await split(s.d, 1)).ok, true);
  return s;
}

test("a spec deposited in the review: accepted, the phase stays, the earlier version stays readable with its note, nothing is approved", async () => {
  const { d, tickets } = await inSpecReview();
  const r = await spec(d, 2);
  assert.deepEqual([r.ok, r.revision, r.autoApproved], [true, 2, undefined]);
  assert.equal(await phase(tickets), "spec-review");
  const all = await revisions(tickets);
  assert.deepEqual(all.map((v) => [v.revision, v.note, v.approvedAt]), [[1, "note 1", null], [2, "note 2", null]]);
  // Le Pilote a écrit : la préparation n'est pas dans sa file.
  const prep = (await tickets.getPreparation({ ticket: "T-1" }))!;
  const { comments } = await tickets.listComments({ ticket: "T-1" });
  assert.equal(pilotState(prep, questionsOf(await tickets.listRequests({ ticket: "T-1" })), comments).state, "waiting");
});

test("a split deposited in the review: accepted, the phase stays", async () => {
  const { d, tickets } = await inSplitReview();
  assert.deepEqual([(await split(d, 2)).ok, await phase(tickets)], [true, "split-review"]);
  assert.equal(lastRevision(await revisions(tickets), "split")!.revision, 2);
});

test("a deposit in the review writes no trace of the human: no change request, no human text, no approval, no answer", async () => {
  const { d, tickets } = await inSpecReview();
  await spec(d, 2);
  const { comments } = await tickets.listComments({ ticket: "T-1" });
  assert.deepEqual(comments.filter((c) => c.author === "human" || c.kind === "change-request"), []);
  assert.deepEqual((await revisions(tickets)).filter((v) => v.approvedAt !== null), []);
  assert.deepEqual(await tickets.listRequests({ ticket: "T-1" }), []);
});

test("the door opens only where the review is: no other file, no other phase, no question, no answer", async () => {
  const { d, tickets } = await inSpecReview();
  assert.deepEqual([(await split(d, 1)).code, await phase(tickets)], ["phase", "spec-review"]);
  assert.equal((await pilot(d, { op: "ask", id: "T-1", questions: [{ text: "How many?", context: "c", recommended: "20" }] })).code, "phase");
  assert.equal((await pilot(d, { op: "answer", id: "T-1", request: "1", text: "20", revision: 0 })).ok, false);
  await human(d, { op: "approve", id: "T-1", file: "spec", revision: 1, by: "alice" });
  await split(d, 1);
  assert.deepEqual([(await spec(d, 2)).code, await phase(tickets)], ["phase", "split-review"]);
  assert.equal((await pilot(d, { op: "ask", id: "T-1", questions: [{ text: "How many?", context: "c", recommended: "20" }] })).code, "phase");
  // Aucune version de plus n'a été écrite par ces refus.
  assert.equal((await revisions(tickets)).filter((v) => v.file === "spec").length, 1);
});

test("a deposit without a note is refused, in the review as in the writing", async () => {
  const { d, tickets } = await inSpecReview();
  assert.equal((await spec(d, 2, { note: "" })).ok, false);
  assert.equal((await spec(d, 2, { note: undefined })).ok, false);
  assert.equal((await spec(d, 2, { note: "two\nlines" })).ok, false);
  assert.equal((await revisions(tickets)).length, 1);
  const w = await setup();
  await pilot(w.d, { op: "open", id: "T-1" });
  await pilot(w.d, { op: "end-interview", id: "T-1" });
  assert.equal((await spec(w.d, 1, { note: "" })).ok, false);
  assert.equal((await revisions(w.tickets)).length, 0);
});

test("the bound: three versions in the review, the fourth is refused with no write; a human gesture resets it, the Pilot's comment does not", async () => {
  const { d, tickets } = await inSpecReview();
  for (let n = 2; n <= REVIEW_DEPOSITS_MAX + 1; n++) assert.equal((await spec(d, n)).ok, true);
  const over = await spec(d, 9);
  assert.deepEqual([over.ok, over.code], [false, "refused"]);
  assert.equal((await revisions(tickets)).length, REVIEW_DEPOSITS_MAX + 1);
  assert.equal((await pilot(d, { op: "comment", id: "T-1", text: "The human asked for it." })).ok, true);
  assert.equal((await spec(d, 9)).ok, false);
  assert.equal((await comment(d)).ok, true);
  assert.equal((await spec(d, 9)).ok, true);
});

test("each kind of human trace resets the bound: a change request, an approval of the split", async () => {
  const { d, tickets } = await inSplitReview();
  for (let n = 2; n <= REVIEW_DEPOSITS_MAX + 1; n++) assert.equal((await split(d, n)).ok, true);
  assert.equal((await split(d, 9)).ok, false);
  // Approuver la dernière version est un geste : le compte repart.
  assert.equal((await human(d, { op: "approve", id: "T-1", file: "split", revision: REVIEW_DEPOSITS_MAX + 1, by: "alice" })).ok, true);
  assert.equal((await split(d, 9)).ok, true);
  // Une demande de changement aussi (la phase repasse en écriture : le dépôt n'est alors plus un dépôt en relecture).
  assert.equal((await human(d, { op: "request-change", id: "T-1", file: "split", revision: REVIEW_DEPOSITS_MAX + 2, text: "Merge the steps.", gesture: "g-rc", by: "alice" })).ok, true);
  assert.equal(await phase(tickets), "splitting");
});

test("the bound is counted per file, from the facts", async () => {
  const { tickets } = await setup();
  const mark = (file: "spec" | "split", revision: number) => tickets.addComment({ ticket: "T-1", author: "orchestrator", kind: "note", text: `${reviewDepositLine(file, revision)}\nx` });
  for (const n of [2, 3, 4]) await mark("spec", n);
  const count = async (file: "spec" | "split") => {
    const [requests, revs, { comments }] = [await tickets.listRequests({ ticket: "T-1" }), await revisions(tickets), await tickets.listComments({ ticket: "T-1" })];
    return reviewDepositsSince(file, questionsOf(requests), revs, comments);
  };
  assert.deepEqual([await count("spec"), await count("split")], [3, 0]);
  // Un texte du Pilote qui imite la marque n'en est pas une.
  await tickets.addComment({ ticket: "T-1", author: "pilot", kind: "note", text: `${reviewDepositLine("split", 2)}\nforged` });
  assert.equal(await count("split"), 0);
});

test("an option ticked: a version deposited in the review is not approved, nor launched, and the option stays ticked", async () => {
  const { d, tickets } = await setup();
  for (const option of ["approve-spec", "approve-plan", "launch"]) await human(d, { op: "option", id: "T-1", option, on: true, by: "alice" });
  await pilot(d, { op: "open", id: "T-1" });
  await pilot(d, { op: "end-interview", id: "T-1" });
  // En écriture, l'option joue (l'approbation de la spec la fait passer au découpage) : on l'en empêche pour garder la relecture.
  await human(d, { op: "option", id: "T-1", option: "approve-spec", on: false, by: "alice" });
  assert.equal((await spec(d, 1)).autoApproved, undefined);
  await human(d, { op: "option", id: "T-1", option: "approve-spec", on: true, by: "alice" });
  const r = await spec(d, 2);
  assert.deepEqual([r.ok, r.autoApproved, (await tickets.getTicket({ id: "T-1" })).options?.["approve-spec"] !== undefined], [true, undefined, true]);
  assert.equal(lastRevision(await revisions(tickets), "spec")!.approvedAt, null);
  assert.equal(await phase(tickets), "spec-review");
  // Le plan : approuvé par un geste, puis une version déposée en relecture reste à approuver, rien ne se lance.
  await human(d, { op: "approve", id: "T-1", file: "spec", revision: 2, by: "alice" });
  await human(d, { op: "option", id: "T-1", option: "launch", on: false, by: "alice" });
  assert.equal((await split(d, 1)).autoApproved, true);
  await human(d, { op: "option", id: "T-1", option: "approve-plan", on: true, by: "alice" });
  const q = await split(d, 2);
  assert.equal(q.error, undefined);
  // Le ticket n'est plus prêt : l'option de lancement cochée maintenant ne lance rien.
  await human(d, { op: "option", id: "T-1", option: "launch", on: true, by: "alice" });
  assert.deepEqual([q.ok, q.autoApproved, q.autoLaunched], [true, undefined, undefined]);
  const ticket = await tickets.getTicket({ id: "T-1" });
  assert.deepEqual([ticket.options?.["approve-plan"] !== undefined, ticket.options?.launch !== undefined, ticket.status], [true, true, "spec"]);
  assert.equal(lastRevision(await revisions(tickets), "split")!.approvedAt, null);
});

test("approving a version that is no longer the last one is refused: stale, with the current number", async () => {
  const { d, tickets } = await inSpecReview();
  await spec(d, 2);
  const r = await human(d, { op: "approve", id: "T-1", file: "spec", revision: 1, by: "alice" });
  assert.deepEqual([r.ok, r.code, r.current], [false, "stale", 2]);
  assert.match(r.error!, /newer version/);
  assert.deepEqual((await revisions(tickets)).filter((v) => v.approvedAt !== null), []);
});

test("the case that happened: version 2 deposited in the review with no gesture, then approved by the human", async () => {
  const { d, tickets } = await inSpecReview();
  assert.equal((await spec(d, 2, { note: "At the human's request, in the terminal: 25 rows." })).ok, true);
  const r = await human(d, { op: "approve", id: "T-1", file: "spec", revision: 2, by: "alice" });
  assert.equal(r.ok, true);
  const v2 = lastRevision(await revisions(tickets), "spec")!;
  assert.deepEqual([v2.revision, v2.approvedBy], [2, "alice"]);
  assert.equal(await phase(tickets), "splitting");
  assert.match((await tickets.readMission({ ticket: "T-1" })).spec ?? "", /version 2/);
});

test("an approved split, a new one deposited in the review: it is born unapproved and the ticket is no longer ready", async () => {
  const { d, tickets } = await inSplitReview();
  await human(d, { op: "approve", id: "T-1", file: "split", revision: 1, by: "alice" });
  const ready = async () => isReady((await tickets.getPreparation({ ticket: "T-1" })), await revisions(tickets));
  assert.equal(await ready(), true);
  assert.equal((await split(d, 2)).ok, true);
  assert.deepEqual([await ready(), await phase(tickets), lastRevision(await revisions(tickets), "split")!.approvedAt], [false, "split-review", null]);
  // Rien ne le lance.
  assert.equal((await human(d, { op: "launch", id: "T-1", by: "alice" })).ok, false);
});
