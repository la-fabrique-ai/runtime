// La pause d'un ticket (T-145, sous-tâche 2), règle 3 : ses missions en cours sont arrêtées par l'opération d'arrêt et leurs
// sous-tâches redeviennent prêtes ; ce que l'équipe rend pendant le délai est gardé et ne relance rien ; ce qui continue ; lancer
// (ou « faire passer maintenant ») la lève, répondre, approuver et commenter non ; reprendre remet le ticket à son rang ; le
// dernier geste l'emporte. Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import type { HostApi } from "../src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { FakeHost, finished, inQa, memCursor, setup, sub2, turn } from "./orchestrator-tick-helpers.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };
const as = (d: ChannelDeps, who: "human" | "pilot", req: object) => handleChannel(d, JSON.stringify(req), who) as Promise<Reply>;
const human = (d: ChannelDeps, req: object) => as(d, "human", req);
const pilot = (d: ChannelDeps, req: object) => as(d, "pilot", req);
const channelOn = (tickets: Connector, host: HostApi | null = null): ChannelDeps => ({ tickets, problems: () => [], log: () => {}, host } as ChannelDeps);
const assignedTo = (r: { assigned: { subtask: string }[] }) => r.assigned.map((a) => a.subtask);
const parkedOf = async (tickets: Connector, id: string) => (await tickets.getTicket({ id })).parked;

// T-2 (priorité 1, en tête de la file) : sa première sous-tâche est confiée à `a`.
async function working() {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  host.executors[0]!.mission = { kind: "dev", ticket: "T-2", subtask: "T-2.1", repository: "web", branch: "agent/T-2.1", base: "origin/main" };
  host.executors[0]!.session = "working";
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "in-dev" });
  return { tickets, host, d: channelOn(tickets, host) };
}

test("pausing stops the missions of the ticket (reason paused); the sub-task goes ready on the stopped event and nothing is handed out for it", async () => {
  const { tickets, host, d } = await working();
  const r = await human(d, { op: "pause-ticket", id: "T-2", by: "alice" });
  assert.deepEqual([r.ok, r.already, r.stopped], [true, false, [{ executor: "a", subtask: "T-2.1", mission: "dev" }]]);
  assert.deepEqual(host.calls.filter((c) => c.startsWith("stop")), ["stop a paused"]);
  assert.equal((await parkedOf(tickets, "T-2"))?.by, "alice");
  // L'hôte finit l'arrêt : l'évènement garde le compte rendu d'étape et la sous-tâche est prête.
  host.stopped("a", "interim", true, "paused");
  const t = await turn({ tickets, host, cursor: memCursor() });
  assert.equal((await sub2(tickets, "T-2.1")).status, "ready");
  assert.deepEqual(assignedTo(t), ["T-1.1"]);
  const notes = (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.subtask === "T-2.1");
  assert.equal(notes.length, 1);
});

test("a mission of another ticket is left alone; a ticket with no mission is paused with nothing to stop", async () => {
  const { host, d, tickets } = await working();
  const r = await human(d, { op: "pause-ticket", id: "T-1" });
  assert.deepEqual([r.ok, r.stopped], [true, []]);
  assert.deepEqual(host.calls.filter((c) => c.startsWith("stop")), []);
  assert.ok(await parkedOf(tickets, "T-1"));
});

test("a stop the host refuses leaves the mark, refuses the gesture, and sending it again stops what is left", async () => {
  const { tickets, host, d } = await working();
  host.failStop = true;
  const r = await human(d, { op: "pause-ticket", id: "T-2" });
  assert.deepEqual([r.ok, r.code], [false, "refused"]);
  assert.ok(await parkedOf(tickets, "T-2"));
  host.failStop = false;
  const again = await human(d, { op: "pause-ticket", id: "T-2" });
  assert.deepEqual([again.ok, again.already, (again.stopped as unknown[]).length], [true, true, 1]);
  // Le premier arrêt refusé, le second fait : deux demandes, une mission.
  assert.deepEqual(host.calls.filter((c) => c.startsWith("stop")), ["stop a paused", "stop a paused"]);
});

test("a mission the gesture did not see is stopped by the turn, at each turn while the executor holds it", async () => {
  const { tickets, host } = await working();
  await tickets.setTicketParked!({ id: "T-2", parked: { by: "alice", at: "2026-12-23T10:00:00.000Z" } });
  const first = await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(host.calls.filter((c) => c.startsWith("stop")), ["stop a paused"]);
  // `a` garde sa mission le temps du délai : il n'est pas libre, le ticket suivant prend `b`.
  assert.deepEqual(assignedTo(first), ["T-1.1"]);
  assert.deepEqual(host.assigned.map((x) => x.to), ["b"]);
  await turn({ tickets, host, cursor: memCursor() });
  assert.equal(host.calls.filter((c) => c.startsWith("stop")).length, 2);
  // Une mission d'un ticket qui n'est pas en pause n'est pas arrêtée.
  assert.ok(!host.calls.includes("stop b paused"));
});

// Ce que l'équipe rend pendant le délai est gardé, et ne relance rien ni ne lève la pause.
test("what a developer returns during the delay is kept and starts nothing: a done, a question", async () => {
  const done = await working();
  await human(done.d, { op: "pause-ticket", id: "T-2" });
  done.host.finish("a");
  const t = await turn({ tickets: done.tickets, host: done.host, cursor: memCursor() });
  assert.equal((await sub2(done.tickets, "T-2.1")).status, "done");
  assert.ok(!assignedTo(t).includes("T-2.2"));
  assert.ok(await parkedOf(done.tickets, "T-2"));

  const asked = await working();
  await human(asked.d, { op: "pause-ticket", id: "T-2" });
  asked.host.ask("a", "Which one?");
  await turn({ tickets: asked.tickets, host: asked.host, cursor: memCursor() });
  assert.equal((await asked.tickets.listRequests({ ticket: "T-2", open: true })).length, 1);
  assert.ok(await parkedOf(asked.tickets, "T-2"));
  // Une question ouverte et la pause : « à vous, en pause ».
  const line = ((await pilot(asked.d, { op: "tickets" })).tickets as Record<string, unknown>[]).find((l) => l.id === "T-2")!;
  assert.deepEqual([line.state, line.stateReason], ["you", { code: "paused" }]);
});

test("a QA verdict returned during the delay counts, and no QA nor anything else follows while the ticket is paused", async () => {
  const { tickets, host, cursor } = await inQa();
  const d = channelOn(tickets, host);
  await human(d, { op: "pause-ticket", id: "T-2" });
  host.qaDone("a", { verdict: "ok", defects: [] });
  const t = await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  assert.ok(await parkedOf(tickets, "T-2"));
  assert.ok(!host.assigned.some((a) => a.mission.ticket === "T-2"));
});

test("what forge learns from outside is noted while the ticket is paused: a merge", async () => {
  const { tickets } = await finished("pr-review");
  const host = new FakeHost(["a"]);
  const gone = { kind: "no-object", onto: "a".repeat(40), commits: 1 } as const;
  host.inBaseReplies.set("agent/T-2.1", gone);
  host.inBaseReplies.set("agent/T-2.2", gone);
  const d = channelOn(tickets, host);
  await human(d, { op: "pause-ticket", id: "T-2" });
  assert.equal((await human(d, { op: "merge-ticket", id: "T-2", confirm: true })).ok, true);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "done");
});

test("resuming puts the ticket back at its rank: it takes the executor before the ticket of lower priority", async () => {
  // T-2 est en tête de la file (priorité 1) : en pause, la file passe à l'autre.
  const paused = await setup();
  await human(channelOn(paused.tickets), { op: "pause-ticket", id: "T-2" });
  assert.deepEqual(assignedTo(await turn({ tickets: paused.tickets, host: new FakeHost(["a"]), cursor: memCursor() })), ["T-1.1"]);
  // Repris, il repasse devant.
  const resumed = await setup();
  const d = channelOn(resumed.tickets);
  await human(d, { op: "pause-ticket", id: "T-2" });
  const r = await human(d, { op: "resume-ticket", id: "T-2" });
  assert.deepEqual([r.ok, r.already], [true, false]);
  assert.deepEqual(assignedTo(await turn({ tickets: resumed.tickets, host: new FakeHost(["a"]), cursor: memCursor() })), ["T-2.1"]);
});

// ------------------------------------------------------------------------------------------------ lancer lève la pause

const ITEMS = [{ repository: "web", title: "The pager", text: "Add the pager.", covers: ["20 rows per page"] }];
const launchHost = { base: async () => ({ base: "main", present: true }), status: async () => [] } as unknown as HostApi;

async function ready() {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-pause-launch-")));
  await tickets.createTicket({ title: "Paginate", description: "Page the list.", repositories: [{ name: "web", base: "main" }] });
  const d = channelOn(tickets, launchHost);
  await human(d, { op: "prepare", id: "T-1" });
  await pilot(d, { op: "end-interview", id: "T-1" });
  await pilot(d, { op: "propose-spec", id: "T-1", text: "# Spec\n\n20 rows.\n", note: "n" });
  await human(d, { op: "approve", id: "T-1", file: "spec", revision: 1 });
  await pilot(d, { op: "propose-split", id: "T-1", subtasks: ITEMS, note: "One step." });
  return { tickets, d };
}

test("approving does not lift the pause; launching does, and the ticket starts", async () => {
  const { tickets, d } = await ready();
  assert.equal((await human(d, { op: "pause-ticket", id: "T-1", by: "alice" })).ok, true);
  assert.equal((await human(d, { op: "approve", id: "T-1", file: "split", revision: 1 })).ok, true);
  assert.ok(await parkedOf(tickets, "T-1"));
  const r = await human(d, { op: "launch", id: "T-1", by: "Ada" });
  assert.deepEqual([r.ok, r.already, r.resumed, r.subtasks], [true, false, true, ["T-1.1"]]);
  assert.equal(await parkedOf(tickets, "T-1"), undefined);
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "dev");
});

test("answering a developer's question does not lift the pause", async () => {
  const { tickets, host, d } = await working();
  await human(d, { op: "pause-ticket", id: "T-2" });
  host.ask("a", "Which one?");
  await turn({ tickets, host, cursor: memCursor() });
  const open = (await tickets.listRequests({ ticket: "T-2", open: true }))[0]!;
  assert.equal((await human(d, { op: "answer", id: "T-2", request: open.id, text: "That one." })).ok, true);
  assert.ok(await parkedOf(tickets, "T-2"));
  assert.deepEqual(assignedTo(await turn({ tickets, host, cursor: memCursor() })).filter((s) => s.startsWith("T-2")), []);
});

test("a launch that is refused keeps the pause", async () => {
  const { tickets, d } = await ready();
  await human(d, { op: "pause-ticket", id: "T-1" });
  const r = await human(d, { op: "launch", id: "T-1" });
  assert.equal(r.ok, false);
  assert.ok(await parkedOf(tickets, "T-1"));
});

test("launching a ticket already launched lifts its pause too", async () => {
  const { tickets, d } = await ready();
  await human(d, { op: "approve", id: "T-1", file: "split", revision: 1 });
  await human(d, { op: "launch", id: "T-1" });
  await human(d, { op: "pause-ticket", id: "T-1" });
  const r = await human(d, { op: "launch", id: "T-1" });
  assert.deepEqual([r.ok, r.already, r.resumed], [true, true, true]);
  assert.equal(await parkedOf(tickets, "T-1"), undefined);
});

test("pause and launch at the same time: the gesture that arrived last wins", async () => {
  // Le lancement arrive le premier, la pause ensuite : le ticket est parti, puis en pause.
  const first = await ready();
  await human(first.d, { op: "approve", id: "T-1", file: "split", revision: 1 });
  const [launched, paused] = await Promise.all([human(first.d, { op: "launch", id: "T-1" }), human(first.d, { op: "pause-ticket", id: "T-1", by: "bob" })]);
  assert.deepEqual([launched.ok, paused.ok], [true, true]);
  assert.equal((await parkedOf(first.tickets, "T-1"))?.by, "bob");
  assert.equal((await first.tickets.getTicket({ id: "T-1" })).status, "dev");

  // La pause arrive la première, le lancement ensuite : la pause tombe.
  const second = await ready();
  await human(second.d, { op: "approve", id: "T-1", file: "split", revision: 1 });
  await Promise.all([human(second.d, { op: "pause-ticket", id: "T-1", by: "bob" }), human(second.d, { op: "launch", id: "T-1" })]);
  assert.equal(await parkedOf(second.tickets, "T-1"), undefined);
  assert.equal((await second.tickets.getTicket({ id: "T-1" })).status, "dev");
});

// ------------------------------------------------------------------------------------------------ « faire passer maintenant »

test("passing a paused ticket now lifts the pause; the reading without confirm says it would and changes nothing", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const d = channelOn(tickets, host);
  await human(d, { op: "pause-ticket", id: "T-1" });
  const read = await human(d, { op: "pass-ticket", id: "T-1", pass: true });
  assert.deepEqual([read.ok, read.confirmed, read.resumes], [true, false, true]);
  assert.ok(await parkedOf(tickets, "T-1"));
  const done = await human(d, { op: "pass-ticket", id: "T-1", pass: true, confirm: true });
  assert.deepEqual([done.ok, done.confirmed, done.resumes], [true, true, true]);
  assert.equal(await parkedOf(tickets, "T-1"), undefined);
  assert.ok((await tickets.getTicket({ id: "T-1" })).pass);
  // Retirer la marque « maintenant » n'est pas demander d'avancer.
  await human(d, { op: "pause-ticket", id: "T-1" });
  await human(d, { op: "pass-ticket", id: "T-1", pass: false, confirm: true });
  assert.ok(await parkedOf(tickets, "T-1"));
});

// ------------------------------------------------------------------------------------------------ règle 1

test("neither the Pilot nor a mission can lift a pause: the Pilot has no verb, and what an agent returns leaves the mark", async () => {
  const { tickets, host, d } = await working();
  await human(d, { op: "pause-ticket", id: "T-2" });
  for (const op of ["resume-ticket", "pause-ticket", "launch"]) assert.equal((await pilot(d, { op, id: "T-2" })).ok, false, op);
  host.finish("a");
  await turn({ tickets, host, cursor: memCursor() });
  assert.ok(await parkedOf(tickets, "T-2"));
});
