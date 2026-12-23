// Approuver, puis lancer (T-133) : approuver le plan ne crée rien ; lancer est un geste de l'humain, refusé tant que
// la spec et le plan en cours ne sont pas approuvés ; la reprise d'un lancement interrompu passe au geste de lancement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import type { HostApi } from "../src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { stageAndState } from "../../../shared/src/ticket/stage-state.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };

const host = { base: async () => ({ base: "main", present: true }) } as unknown as HostApi;

async function setup(): Promise<{ d: ChannelDeps; tickets: Connector }> {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-launch-")));
  await tickets.createTicket({ title: "Paginate", description: "Page the list.", repositories: [{ name: "web", base: "main" }] });
  return { d: { tickets, problems: () => [], log: () => {}, host }, tickets };
}

const pilot = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req))) as Reply;
const human = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "human")) as Reply;

const ITEMS = [
  { repository: "web", title: "The pager", text: "Add the pager.", covers: ["20 rows per page"] },
  { repository: "web", title: "The sort", text: "Add the sort.", covers: ["sorting"] },
];

// Jusqu'à la revue du plan : la spec approuvée, le plan v1 proposé (pas approuvé).
async function toSplitReview(d: ChannelDeps): Promise<void> {
  await human(d, { op: "prepare", id: "T-1" });
  await pilot(d, { op: "end-interview", id: "T-1" });
  await human(d, { op: "spec-request", id: "T-1" });
  await pilot(d, { op: "propose-spec", id: "T-1", text: "# Spec\n\n20 rows.\n", note: "n" });
  await human(d, { op: "approve", id: "T-1", file: "spec", revision: 1 });
  await pilot(d, { op: "propose-split", id: "T-1", subtasks: ITEMS, note: "Two steps." });
}

const stageOf = async (tickets: Connector) => {
  const [prep, revisions] = await Promise.all([tickets.getPreparation({ ticket: "T-1" }), tickets.listRevisions({ ticket: "T-1" })]);
  const t = await tickets.getTicket({ id: "T-1" });
  const r = stageAndState({
    status: t.status, prep, revisions, held: false, requests: [], comments: [], refusedFixes: 0, problems: [], dependsOn: [], retained: false,
    subtasks: [], paused: [], ready: 0, working: 0,
  });
  return [r.stage, r.state, r.reason?.code];
};

test("approving the split creates nothing: the plan is kept, the phase stays, the ticket is ready", async () => {
  const { d, tickets } = await setup();
  await toSplitReview(d);
  assert.deepEqual(await stageOf(tickets), ["plan", "you", "split-approval"]);
  const r = await human(d, { op: "approve", id: "T-1", file: "split", revision: 1, by: "Ada" });
  assert.deepEqual([r.ok, r.already, r.phase], [true, false, "split-review"]);
  assert.deepEqual(await tickets.listSubtasks({ ticket: "T-1" }), []);
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "spec");
  assert.equal((await tickets.readMission({ ticket: "T-1" })).split ?? null, null);
  assert.deepEqual(await stageOf(tickets), ["ready", "you", "launch"]);
  // Approuver deux fois : rien de plus.
  assert.deepEqual([(await human(d, { op: "approve", id: "T-1", file: "split", revision: 1 })).already], [true]);
  assert.deepEqual(await tickets.listSubtasks({ ticket: "T-1" }), []);
});

test("launch creates the stack once, passes the ticket to dev and the phase to launched; a second launch is already", async () => {
  const { d, tickets } = await setup();
  await toSplitReview(d);
  await human(d, { op: "approve", id: "T-1", file: "split", revision: 1 });
  const r = await human(d, { op: "launch", id: "T-1", by: "Ada" });
  assert.deepEqual([r.ok, r.already, r.phase, r.subtasks], [true, false, "launched", ["T-1.1", "T-1.2"]]);
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "dev");
  assert.ok((await tickets.readMission({ ticket: "T-1" })).split!.includes("The pager"));
  const again = await human(d, { op: "launch", id: "T-1" });
  assert.deepEqual([again.ok, again.already, again.subtasks], [true, true, ["T-1.1", "T-1.2"]]);
  assert.equal((await tickets.listSubtasks({ ticket: "T-1" })).length, 2);
});

test("launch is refused while the spec or the plan in progress is not approved, and creates nothing", async () => {
  const { d, tickets } = await setup();
  await human(d, { op: "prepare", id: "T-1" });
  assert.equal((await human(d, { op: "launch", id: "T-1" })).code, "phase", "in the interview");
  await toSplitReview(d);
  const noPlan = await human(d, { op: "launch", id: "T-1" });
  assert.deepEqual([noPlan.ok, noPlan.code], [false, "phase"]);
  assert.match(noPlan.error!, /split/);
  // Le plan approuvé, puis la spec changée : la nouvelle spec et le nouveau plan reviennent à l'humain.
  await human(d, { op: "approve", id: "T-1", file: "split", revision: 1 });
  await human(d, { op: "request-change", id: "T-1", file: "spec", revision: 1, text: "Say 25.", gesture: "g-1" });
  assert.equal((await human(d, { op: "launch", id: "T-1" })).code, "phase");
  await pilot(d, { op: "propose-spec", id: "T-1", text: "# Spec\n\nv2\n", note: "n" });
  assert.equal((await human(d, { op: "launch", id: "T-1" })).code, "phase");
  assert.deepEqual(await tickets.listSubtasks({ ticket: "T-1" }), []);
});

test("a version overtaken is refused to approve (stale) and launches nothing", async () => {
  const { d, tickets } = await setup();
  await toSplitReview(d);
  await human(d, { op: "request-change", id: "T-1", file: "split", revision: 1, text: "Three steps.", gesture: "g-2" });
  await pilot(d, { op: "propose-split", id: "T-1", subtasks: ITEMS, note: "v2" });
  const stale = await human(d, { op: "approve", id: "T-1", file: "split", revision: 1 });
  assert.deepEqual([stale.ok, stale.code], [false, "stale"]);
  assert.equal((await human(d, { op: "launch", id: "T-1" })).ok, false);
  assert.deepEqual(await tickets.listSubtasks({ ticket: "T-1" }), []);
});

test("a launch cut after the stack is finished by launching again, even once the ticket went on to qa", async () => {
  const { d, tickets } = await setup();
  await toSplitReview(d);
  await human(d, { op: "approve", id: "T-1", file: "split", revision: 1 });
  await human(d, { op: "launch", id: "T-1" });
  // L'orchestrateur arrêté avant la phase ; le tour a avancé le ticket depuis.
  await tickets.setPreparation({ ticket: "T-1", phase: "split-review" });
  await tickets.setTicketStatus({ id: "T-1", status: "qa" });
  const r = await human(d, { op: "launch", id: "T-1" });
  assert.deepEqual([r.ok, r.already, r.phase, r.subtasks], [true, false, "launched", ["T-1.1", "T-1.2"]]);
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "qa");
  assert.equal((await tickets.listSubtasks({ ticket: "T-1" })).length, 2);
});

test("the Pilot's channel has no launch, and the human's launch needs a prepared ticket", async () => {
  const { d } = await setup();
  const r = await pilot(d, { op: "launch", id: "T-1" });
  assert.equal(r.ok, false);
  assert.match(r.error!, /not a verb|unknown/i);
  assert.equal((await human(d, { op: "launch", id: "T-1" })).code, "phase");
});
