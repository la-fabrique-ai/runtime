// Le sort des sous-tâches d'une version du plan, après le départ (T-146, sous-tâche 2), règles 1, 3 et 4 : le Pilote propose, seule
// l'approbation de l'humain, sur la dernière version, applique ; une liste non approuvée ne change rien ; seule la mission d'une
// sous-tâche refaite ou retirée est arrêtée ; une neuve prend sa place ; « jeter le travail » demande un oui et ne supprime rien ;
// les transitions reprennent et la QA repart entière. Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Connector } from "../src/tickets/connector.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { FakeHost, memCursor, setup, sub2, turn } from "./orchestrator-tick-helpers.ts";

type Reply = { ok: boolean; code?: string; error?: string; [k: string]: unknown };
const as = (d: ChannelDeps, who: "human" | "pilot", req: object) => handleChannel(d, JSON.stringify(req), who) as Promise<Reply>;
const human = (d: ChannelDeps, req: object) => as(d, "human", req);
const pilot = (d: ChannelDeps, req: object) => as(d, "pilot", req);
const channelOn = (tickets: Connector, host: FakeHost | null = null): ChannelDeps => ({ tickets, problems: () => [], log: () => {}, host } as ChannelDeps);
const stops = (host: FakeHost) => host.calls.filter((c) => c.startsWith("stop"));

// T-2 est parti : sa préparation est `launched`, sa spec et son plan sont approuvés (version 1).
async function launched(tickets: Connector, id = "T-2") {
  await tickets.setPreparation({ ticket: id, phase: "launched" });
  await tickets.addRevision({ ticket: id, file: "spec", text: "# Spec\n\nv1\n", note: "n" });
  await tickets.approveRevision({ ticket: id, file: "spec", revision: 1, by: "alice" });
  await tickets.addRevision({ ticket: id, file: "split", items: [{ repository: "web", title: "A step", text: "Do it.", covers: ["a point"] }], note: "n" });
  await tickets.approveRevision({ ticket: id, file: "split", revision: 1, by: "alice" });
}

const item = (over: object = {}) => ({ repository: "web", title: "A sub-task", text: "s1", covers: ["a point"], ...over });
const keep = (id: string, text: string) => item({ subtask: id, fate: "keep", text });

// T-2 est parti avec ses deux sous-tâches ; le changement de la spec est ouvert ; `a` tient la mission de la seconde.
async function changing(over: { first?: "done" | "in-dev"; status?: "dev" | "qa" | "human-review" } = {}) {
  const { tickets } = await setup();
  await launched(tickets);
  await tickets.setSubtaskStatus({ id: "T-2.1", status: over.first ?? "done" });
  await tickets.setSubtaskStatus({ id: "T-2.2", status: "in-dev" });
  await tickets.setTicketStatus({ id: "T-2", status: over.status ?? "dev" });
  const host = new FakeHost(["a", "b"]);
  host.executors[0]!.mission = { kind: "dev", ticket: "T-2", subtask: "T-2.2", repository: "web", branch: "agent/T-2.2", base: "agent/T-2.1" };
  host.executors[0]!.session = "working";
  const d = channelOn(tickets, host);
  assert.equal((await human(d, { op: "request-change", id: "T-2", file: "spec", revision: 1, text: "Change it.", gesture: "g-1", by: "alice" })).ok, true);
  return { tickets, host, d };
}
const deposit = (d: ChannelDeps, items: object[]) => pilot(d, { op: "propose-split", id: "T-2", subtasks: items, note: "n" });
const approve = (d: ChannelDeps, over: object = {}) => human(d, { op: "approve", id: "T-2", file: "split", revision: 2, by: "alice", ...over });
const texts = async (tickets: Connector) => (await tickets.listSubtasks({ ticket: "T-2" })).map((s) => [s.id, s.status, s.text]);

test("a list that does not say the fate of every sub-task, or puts a new one before an existing one, is refused at the deposit; a fate before the launch is refused", async () => {
  const { tickets, d } = await changing();
  const missing = await deposit(d, [keep("T-2.1", "s1")]);
  assert.deepEqual([missing.ok, missing.error?.includes("T-2.2")], [false, true]);
  const early = await deposit(d, [item({ text: "new" }), keep("T-2.1", "s1"), keep("T-2.2", "s2")]);
  assert.equal(early.ok, false);
  assert.equal((await deposit(d, [keep("T-2.1", "s1"), keep("T-2.2", "s2"), keep("T-2.2", "s2")])).ok, false);
  assert.equal((await deposit(d, [keep("T-2.1", "s1"), keep("T-2.9", "x")])).ok, false);
  assert.equal((await tickets.listRevisions({ ticket: "T-2" })).filter((r) => r.file === "split").length, 1);
  // Avant le départ, une liste n'a pas de sort à dire.
  const fresh = await setup();
  await fresh.tickets.setPreparation({ ticket: "T-1", phase: "splitting" });
  assert.equal((await pilot(channelOn(fresh.tickets), { op: "propose-split", id: "T-1", subtasks: [keep("T-1.1", "s1")], note: "n" })).ok, false);
});

test("a list the human did not approve changes nothing: no sub-task, no mission, no mission file, the change stays open", async () => {
  const { tickets, host, d } = await changing();
  const before = await texts(tickets);
  assert.equal((await deposit(d, [keep("T-2.1", "s1"), item({ subtask: "T-2.2", fate: "redo", text: "new text" }), item({ text: "extra" })])).ok, true);
  assert.deepEqual(await texts(tickets), before);
  assert.deepEqual(stops(host), []);
  assert.equal((await tickets.readMission({ ticket: "T-2" })).split ?? null, null);
  assert.ok((await tickets.getTicket({ id: "T-2" })).changing);
});

test("approving a plan: the kept sub-task and its mission go on, the redone one is stopped with its new text, a new one takes its place, the transitions resume", async () => {
  const { tickets, host, d } = await changing({ first: "in-dev" });
  // `b` tient la première (gardée) : sa mission ne s'arrête pas.
  host.executors[1]!.mission = { kind: "dev", ticket: "T-2", subtask: "T-2.1", repository: "web", branch: "agent/T-2.1", base: "origin/main" };
  host.executors[1]!.session = "working";
  await deposit(d, [keep("T-2.1", "s1"), item({ subtask: "T-2.2", fate: "redo", text: "the new text" }), item({ text: "on top" })]);
  const r = await approve(d);
  assert.deepEqual([r.ok, r.changing], [true, null]);
  // Seule la mission refaite est arrêtée (par l'opération d'arrêt, raison « changes »).
  assert.deepEqual(stops(host), ["stop a changes"]);
  assert.equal(host.executors[1]!.session, "working");
  const all = await tickets.listSubtasks({ ticket: "T-2" });
  assert.deepEqual(all.map((s) => [s.id, s.status, s.text]), [["T-2.1", "in-dev", "s1"], ["T-2.2", "in-dev", "the new text"], ["T-2.3", "ready", "on top"]]);
  assert.deepEqual([all[2]!.position, all[2]!.rank], [3, 3]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).changing, undefined);
  assert.match((await tickets.readMission({ ticket: "T-2" })).split ?? "", /on top/);
  // La mission arrêtée rend la sous-tâche prête ; elle repart avec son nouveau texte, sans autre geste.
  host.stopped("a", "interim", true, "changes");
  host.executors[0]!.mission = null;
  const next = await turn({ tickets, host, cursor: memCursor() });
  assert.equal((await sub2(tickets, "T-2.2")).status, "ready");
  assert.ok(next.assigned.every((a) => a.subtask !== "T-2.1"));
});

test("a version of the spec alone keeps every sub-task: its mission file is written, nothing else moves, the transitions resume", async () => {
  const { tickets, host, d } = await changing();
  const before = await texts(tickets);
  await pilot(d, { op: "propose-spec", id: "T-2", text: "# Spec\n\nv2\n", note: "n" });
  const r = await human(d, { op: "approve", id: "T-2", file: "spec", revision: 2, by: "alice" });
  assert.deepEqual([r.ok, r.changing], [true, null]);
  assert.deepEqual(await texts(tickets), before);
  assert.deepEqual(stops(host), []);
  assert.match((await tickets.readMission({ ticket: "T-2" })).spec ?? "", /v2/);
  assert.equal((await tickets.getTicket({ id: "T-2" })).changing, undefined);
});

test("a removed sub-task is cancelled and its mission stopped; its commits are not touched", async () => {
  const { tickets, host, d } = await changing();
  await deposit(d, [keep("T-2.1", "s1"), item({ subtask: "T-2.2", fate: "remove", text: "s2" })]);
  assert.equal((await approve(d)).ok, true);
  assert.deepEqual(stops(host), ["stop a cancelled"]);
  assert.deepEqual((await texts(tickets)).map((x) => x[1]), ["done", "cancelled"]);
  assert.deepEqual(host.calls.filter((c) => /delete|prune|reset|rename/.test(c)), []);
  assert.doesNotMatch((await tickets.readMission({ ticket: "T-2" })).split ?? "", /s2/);
});

test("a redone, removed or added sub-task sends a ticket under review back to development, for a whole QA; a plan that keeps everything does not", async () => {
  for (const [plan, expected] of [
    [[keep("T-2.1", "s1"), keep("T-2.2", "s2")], "qa"],
    [[keep("T-2.1", "s1"), keep("T-2.2", "s2"), item({ text: "more" })], "dev"],
  ] as const) {
    const { tickets, d } = await changing({ status: "qa" });
    await tickets.setSubtaskStatus({ id: "T-2.2", status: "done" });
    await deposit(d, [...plan]);
    assert.equal((await approve(d)).ok, true);
    assert.equal((await tickets.getTicket({ id: "T-2" })).status, expected);
  }
  const { tickets, d } = await changing({ status: "human-review" });
  await tickets.setSubtaskStatus({ id: "T-2.2", status: "done" });
  await deposit(d, [keep("T-2.1", "s1"), item({ subtask: "T-2.2", fate: "redo", text: "again" })]);
  await approve(d);
  assert.deepEqual([(await tickets.getTicket({ id: "T-2" })).status, (await sub2(tickets, "T-2.2")).status], ["dev", "ready"]);
});

test("a version older than the last, or deposited before the change, or approved with no change open, is refused and changes nothing", async () => {
  const { tickets, d } = await changing();
  await deposit(d, [keep("T-2.1", "s1"), item({ subtask: "T-2.2", fate: "remove", text: "s2" })]);
  await deposit(d, [keep("T-2.1", "s1"), keep("T-2.2", "s2")]);
  const stale = await approve(d, { revision: 2 });
  assert.deepEqual([stale.ok, stale.code, stale.current], [false, "stale", 3]);
  // La version 1 est celle d'avant le changement.
  const old = await human(d, { op: "approve", id: "T-2", file: "split", revision: 1 });
  assert.equal(old.ok, false);
  assert.deepEqual((await texts(tickets)).map((x) => x[1]), ["done", "in-dev"]);
  assert.ok((await tickets.getTicket({ id: "T-2" })).changing);
  await human(d, { op: "withdraw-change", id: "T-2" });
  const none = await approve(d, { revision: 3 });
  assert.deepEqual([none.ok, none.code], [false, "phase"]);
});

test("a Pilot cannot approve", async () => {
  const { d } = await changing();
  await deposit(d, [keep("T-2.1", "s1"), keep("T-2.2", "s2")]);
  assert.equal((await pilot(d, { op: "approve", id: "T-2", file: "split", revision: 2 })).ok, false);
});

test("throwing the work away asks for a yes and says what it sets aside; without the yes nothing happens; with it no commit is deleted and the old branch is still there", async () => {
  const { tickets, host, d } = await changing();
  await tickets.setSubtaskStatus({ id: "T-2.2", status: "done" });
  host.executors[0]!.mission = null;
  host.executors[0]!.session = "idle";
  await deposit(d, [keep("T-2.1", "s1"), item({ subtask: "T-2.2", fate: "redo", text: "from scratch" })]);
  const before = await texts(tickets);
  const no = await approve(d, { discard: ["T-2.2"] });
  assert.deepEqual([no.ok, no.code], [false, "refused"]);
  assert.match(String(no.error), /agent\/T-2\.2/);
  assert.deepEqual(await texts(tickets), before);
  assert.ok((await tickets.getTicket({ id: "T-2" })).changing);
  assert.equal((await tickets.listRevisions({ ticket: "T-2" })).find((r) => r.file === "split" && r.revision === 2)!.approvedAt, null);
  const bad = await approve(d, { discard: ["T-2.1"], confirm: true });
  assert.equal(bad.ok, false);
  const yes = await approve(d, { discard: ["T-2.2"], confirm: true });
  assert.equal(yes.ok, true);
  const all = await tickets.listSubtasks({ ticket: "T-2" });
  // L'ancienne reste, annulée, avec sa branche : la refaite est une sous-tâche neuve qui part de la base.
  assert.deepEqual(all.map((s) => [s.id, s.status]), [["T-2.1", "done"], ["T-2.2", "cancelled"], ["T-2.3", "ready"]]);
  assert.equal(all[2]!.text, "from scratch");
  assert.deepEqual(host.calls.filter((c) => /delete|prune|reset|rename/.test(c)), []);
  // Le même geste renvoyé ne crée pas une quatrième sous-tâche.
  const again = await approve(d, { discard: ["T-2.2"], confirm: true });
  assert.equal(again.already, true);
  assert.equal((await tickets.listSubtasks({ ticket: "T-2" })).length, 3);
});

test("an approval sent again does not skip the yes of a discard the first pass did not make", async () => {
  const { tickets, host, d } = await changing();
  await tickets.setSubtaskStatus({ id: "T-2.2", status: "done" });
  host.executors[0]!.mission = null;
  await deposit(d, [keep("T-2.1", "s1"), item({ subtask: "T-2.2", fate: "redo", text: "from scratch" })]);
  // La version est approuvée, le geste s'est arrêté avant d'appliquer (le changement reste ouvert).
  await tickets.approveRevision({ ticket: "T-2", file: "split", revision: 2, by: "alice" });
  const no = await approve(d, { discard: ["T-2.2"] });
  assert.deepEqual([no.ok, no.code], [false, "refused"]);
  assert.deepEqual((await texts(tickets)).map((x) => x[1]), ["done", "done"]);
  assert.equal((await approve(d, { discard: ["T-2.2"], confirm: true })).ok, true);
  assert.deepEqual((await texts(tickets)).map((x) => x[1]), ["done", "cancelled", "ready"]);
});

test("work is not thrown away under a sub-task stacked on it that the plan keeps", async () => {
  const { tickets, d } = await changing();
  await deposit(d, [item({ subtask: "T-2.1", fate: "redo", text: "again" }), keep("T-2.2", "s2")]);
  const r = await approve(d, { discard: ["T-2.1"], confirm: true });
  assert.deepEqual([r.ok, r.code], [false, "refused"]);
  assert.deepEqual((await texts(tickets)).map((x) => x[1]), ["done", "in-dev"]);
});

test("an adapter that does not keep the text of a sub-task refuses a version that redoes one, before approving it", async () => {
  const { tickets, d } = await changing();
  await deposit(d, [keep("T-2.1", "s1"), item({ subtask: "T-2.2", fate: "redo", text: "again" })]);
  const bare = { ...tickets } as Connector;
  bare.setSubtaskText = async () => undefined as never;
  const r = await approve(channelOn(bare, d.host as FakeHost));
  assert.deepEqual([r.ok, r.code], [false, "refused"]);
  assert.equal((await tickets.listRevisions({ ticket: "T-2" })).find((x) => x.file === "split" && x.revision === 2)!.approvedAt, null);
});

test("the Pilot reads the stack in its inbox while a change is open; a plan with no fate for it is refused", async () => {
  const { d } = await changing();
  const box = await pilot(d, { op: "inbox", id: "T-2" }) as unknown as { stack: { id: string }[] };
  assert.deepEqual(box.stack.map((s) => s.id), ["T-2.1", "T-2.2"]);
  assert.equal((await deposit(d, [item({ text: "only new" })])).ok, false);
});
