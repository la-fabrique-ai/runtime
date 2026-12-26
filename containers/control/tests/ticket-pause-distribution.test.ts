// La pause d'un ticket (T-145, sous-tâche 1), règle 3 : un ticket en pause n'est distribué à aucun endroit du tour, et rien
// n'est réécrit de ses branches ; reprendre le remet dans la file. Règle 2 : l'adaptateur qui ne garde pas la marque.
// Règle 1 : le canal du Pilote n'a pas les verbes. Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { alignListText } from "../../../shared/src/ticket/aligned.ts";
import type { Connector } from "../src/tickets/connector.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { FakeHost, finished, memCursor, replayedOut, setup, sub2, turn } from "./orchestrator-tick-helpers.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };
const human = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "human")) as Reply;
const pilot = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "pilot")) as Reply;
const channelOn = (tickets: Connector, host: FakeHost | null = null): ChannelDeps => ({ tickets, problems: () => [], log: () => {}, host } as ChannelDeps);

const STAMP = { by: "alice", at: "2026-12-23T10:00:00.000Z" };
const park = (tickets: Connector, id: string) => tickets.setTicketParked!({ id, parked: STAMP });
const unpark = (tickets: Connector, id: string) => tickets.setTicketParked!({ id, parked: null });
const assignedTo = (r: { assigned: { subtask: string }[] }) => r.assigned.map((a) => a.subtask);

// Le développement : un ticket en pause ne reçoit aucune sous-tâche ; repris, il repart à son rang.
test("a paused ticket is handed no development, a resumed one is", async () => {
  const { tickets } = await setup();
  await park(tickets, "T-1");
  await park(tickets, "T-2");
  const host = new FakeHost(["a", "b"]);
  assert.deepEqual(assignedTo(await turn({ tickets, host, cursor: memCursor() })), []);
  // Un seul repris : l'autre reste.
  await unpark(tickets, "T-2");
  assert.deepEqual(assignedTo(await turn({ tickets, host, cursor: memCursor() })), ["T-2.1"]);
});

// Un correctif est une sous-tâche prête comme une autre, sur un ticket en `dev` dont la pile est finie.
test("a paused ticket is handed no fix", async () => {
  const { tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  for (const id of ["T-2.1", "T-2.2"]) await tickets.setSubtaskStatus({ id, status: "done" });
  await tickets.createSubtask({ ticket: "T-2", repository: "web", position: 3, rank: 3, kind: "fix", fixes: "T-2.1", title: "A fix", text: "fix it" });
  await park(tickets, "T-2");
  const host = new FakeHost(["a"]);
  assert.deepEqual(assignedTo(await turn({ tickets, host, cursor: memCursor() })), []);
  await unpark(tickets, "T-2");
  assert.deepEqual(assignedTo(await turn({ tickets, host, cursor: memCursor() })), ["T-2.3"]);
});

// Un ticket dont la pile est finie ne passe pas en QA tout seul pendant la pause.
test("a paused ticket whose sub-tasks are all done does not go to QA", async () => {
  const { tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  for (const id of ["T-2.1", "T-2.2"]) await tickets.setSubtaskStatus({ id, status: "done" });
  await park(tickets, "T-2");
  const host = new FakeHost(["a"]);
  await turn({ tickets, host, cursor: memCursor() });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
  await unpark(tickets, "T-2");
  await turn({ tickets, host, cursor: memCursor() });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
});

// La QA (et, avec elle, la vérification de CI et le replacement qui la précèdent) : rien ne part.
test("a paused ticket in QA is handed no QA, no replacement, no CI check", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.replies.set("agent/T-2.1", replayedOut(1));
  await park(tickets, "T-2");
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(r.qa, []);
  assert.deepEqual(host.assigned, []);
  assert.ok(!host.calls.some((c) => c.startsWith("replace") || c.startsWith("stack")), host.calls.join("\n"));
  await unpark(tickets, "T-2");
  const after = await turn({ tickets, host, cursor });
  assert.ok(host.calls.some((c) => c.startsWith("replace")) || after.qa.length > 0 || host.assigned.length > 0);
});

// Les replacements par le programme et les examens d'un ticket relu : aucune branche n'est réécrite.
for (const status of ["human-review", "pr-review"] as const) {
  test(`a paused ${status} ticket: its branches are not replaced, no agent is asked, no examination starts`, async () => {
    const { tickets, host, cursor } = await finished(status);
    // En retard et en conflit avec sa base : le replacement par le programme ; puis une base qui avance : l'examen.
    host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
    host.replies.set("agent/T-2.1", replayedOut(1));
    host.arrivedReply = { tip: "2".repeat(40) };
    await park(tickets, "T-2");
    await turn({ tickets, host, cursor });
    assert.ok(!host.calls.some((c) => c.startsWith("replace")), host.calls.join("\n"));
    assert.deepEqual(host.arrivedCalls, []);
    assert.deepEqual(host.assigned, []);
    assert.equal((await tickets.getTicket({ id: "T-2" })).status, status);
    // Repris, le tour le replace comme avant.
    await unpark(tickets, "T-2");
    await turn({ tickets, host, cursor });
    // T-190 : un ticket livré en conflit n'est pas replacé seul : il attend le geste.
    if (status === "pr-review") assert.ok(!host.calls.some((c) => c.startsWith("replace")), host.calls.join("\n"));
    else assert.ok(host.calls.some((c) => c.startsWith("replace")) || host.arrivedCalls.length > 0 || host.assigned.length > 0, host.calls.join("\n"));
  });
}

// L'alignement des branches livrées réécrit des branches de l'équipe : il attend la reprise.
test("a paused ticket's delivered branches are not aligned", async () => {
  const { tickets } = await setup();
  await tickets.setSubtaskStatus({ id: "T-1.1", status: "done" });
  await tickets.setTicketStatus({ id: "T-1", status: "pr-review" });
  await tickets.addComment({ ticket: "T-1", author: "orchestrator", kind: "note", subtask: null,
    text: alignListText({ repository: "web", branch: "agent/T-1.1", pairs: [["a".repeat(40), "b".repeat(40)]] }) });
  await park(tickets, "T-1");
  const host = new FakeHost(["a"]);
  await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(host.alignCalls, []);
  await unpark(tickets, "T-1");
  await turn({ tickets, host, cursor: memCursor() });
  assert.equal(host.alignCalls.length, 1);
});

// Une mission perdue d'un ticket en pause n'est pas relancée : elle est libérée, sa sous-tâche reste prête.
test("the lost mission of a paused ticket is released, not launched again", async () => {
  const { tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  const host = new FakeHost(["a", "b"]);
  host.executors[0]!.mission = { kind: "dev", ticket: "T-2", subtask: "T-2.1", repository: "web", branch: "agent/T-2.1", base: "origin/main" };
  host.executors[0]!.session = "lost";
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "in-dev" });
  await park(tickets, "T-2");
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(assignedTo(r), []);
  assert.equal(host.executors[0]!.mission, null);
  assert.equal((await sub2(tickets, "T-2.1")).status, "ready");
});

// Rien d'automatique : ni approbation, ni lancement, quand le ticket est en pause (les options restent cochées).
test("a paused ticket is neither approved nor launched by its options", async () => {
  const { tickets } = await setup();
  const d = channelOn(tickets);
  const t = await tickets.createTicket({ title: "p", description: "d", repositories: [{ name: "web", base: "main" }] });
  const id = t.id;
  for (const o of ["approve-spec", "approve-plan", "launch"]) assert.equal((await human(d, { op: "option", id, option: o, on: true })).ok, true);
  await pilot(d, { op: "open", id });
  await pilot(d, { op: "end-interview", id });
  await park(tickets, id);
  const s = await pilot(d, { op: "propose-spec", id, text: "# Spec\n\nx\n", note: "n" });
  assert.equal(s.ok, true);
  assert.equal(s.autoApproved, undefined);
  assert.deepEqual(Object.keys((await tickets.getTicket({ id })).options!).sort(), ["approve-plan", "approve-spec", "launch"]);
  assert.equal((await tickets.getTicket({ id })).status !== "dev", true);
});

// Règle 1 : le canal du Pilote n'a ni le verbe qui met en pause, ni celui qui reprend ; l'humain, si, avec son auteur.
test("the Pilot's channel has no verb that pauses or resumes a ticket", async () => {
  const { tickets } = await setup();
  const d = channelOn(tickets);
  for (const op of ["pause-ticket", "resume-ticket"]) assert.equal((await pilot(d, { op, id: "T-1" })).ok, false);
  assert.equal((await tickets.getTicket({ id: "T-1" })).parked, undefined);
  const r = await human(d, { op: "pause-ticket", id: "T-1", by: "alice" });
  assert.deepEqual([r.ok, r.already], [true, false]);
  const stamp = (await tickets.getTicket({ id: "T-1" })).parked!;
  assert.equal(stamp.by, "alice");
  // Rejoué : ni l'auteur ni l'heure ne changent.
  assert.equal((await human(d, { op: "pause-ticket", id: "T-1", by: "bob" })).already, true);
  assert.deepEqual((await tickets.getTicket({ id: "T-1" })).parked, stamp);
  assert.equal((await human(d, { op: "resume-ticket", id: "T-1" })).already, false);
  assert.equal((await tickets.getTicket({ id: "T-1" })).parked, undefined);
  assert.equal((await human(d, { op: "resume-ticket", id: "T-1" })).already, true);
});

test("a ticket that is done or cancelled is not paused", async () => {
  const { tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "cancelled" });
  const r = await human(channelOn(tickets), { op: "pause-ticket", id: "T-1" });
  assert.deepEqual([r.ok, r.code], [false, "phase"]);
  assert.equal((await tickets.getTicket({ id: "T-1" })).parked, undefined);
});

// Règle 2 : un adaptateur qui ne garde pas la marque refuse le geste, jamais en silence.
test("a ticket base that does not keep the pause refuses the gesture", async () => {
  const { tickets } = await setup();
  const bare = { ...tickets } as Connector;
  delete bare.setTicketParked;
  const r = await human(channelOn(bare), { op: "pause-ticket", id: "T-1" });
  assert.deepEqual([r.ok, r.code], [false, "refused"]);
});

// Règle 2 : les lectures portent la marque ; l'état est « à vous, en pause » même avec une question ouverte ; le ticket
// retenu ne compte pas dans le temps où un ticket attend l'humain ; celui qui l'attend dit lequel est en pause.
test("the reads carry the pause: the mark, the state, no waiting time, and the ticket that waits for it", async () => {
  const { tickets } = await setup();
  const d = channelOn(tickets);
  await tickets.openRequest({ ticket: "T-2", subtask: "T-2.1", text: "?" });
  await tickets.setTicketDependsOn!({ id: "T-1", dependsOn: ["T-2"] });
  await human(d, { op: "pause-ticket", id: "T-2", by: "alice" });
  const lines = (await pilot(d, { op: "tickets" })).tickets as Record<string, unknown>[];
  const t2 = lines.find((l) => l.id === "T-2")!;
  const stamp = (await tickets.getTicket({ id: "T-2" })).parked!;
  assert.deepEqual(t2.parked, stamp);
  assert.deepEqual([t2.state, t2.stateReason, t2.stateSince, t2.waitingSince], ["you", { code: "paused" }, stamp.at, null]);
  const t1 = lines.find((l) => l.id === "T-1")!;
  assert.equal(t1.parked, null);
  assert.deepEqual(t1.dependsOn, [{ id: "T-2", status: "dev", satisfied: false, parked: true }]);
  assert.equal(t1.state, "waiting");
});
