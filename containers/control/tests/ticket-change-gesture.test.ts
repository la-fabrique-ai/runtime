// Le changement ouvert d'un ticket parti (T-146, sous-tâche 1), règle 3 : demandé à toute étape après le départ, il pose une
// marque, écrit la demande, réveille le Pilote et ne change ni l'étape ni une mission ; l'humain le retire ; rien n'est livré
// tant qu'il est ouvert. Règle 2 : l'adaptateur qui ne garde pas la marque, les lectures. Règle 1 : seul l'humain a les verbes.
// Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Connector } from "../src/tickets/connector.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { FakeHost, setup } from "./orchestrator-tick-helpers.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };
const as = (d: ChannelDeps, who: "human" | "pilot", req: object) => handleChannel(d, JSON.stringify(req), who) as Promise<Reply>;
const human = (d: ChannelDeps, req: object) => as(d, "human", req);
const pilot = (d: ChannelDeps, req: object) => as(d, "pilot", req);
const channelOn = (tickets: Connector, host: FakeHost | null = null): ChannelDeps => ({ tickets, problems: () => [], log: () => {}, host } as ChannelDeps);
const ITEMS = [{ repository: "web", title: "A step", text: "Do it.", covers: ["a point"] }];
// Une version du plan d'un ticket parti dit le sort de chaque sous-tâche (T-146, sous-tâche 2) : ici, les deux sous-tâches de T-2 sont gardées.
const KEPT = ["T-2.1", "T-2.2"].map((subtask) => ({ ...ITEMS[0]!, subtask, fate: "keep" }));

// T-2 est parti : sa préparation est `launched`, sa spec et son plan sont approuvés (version 1).
export async function launched(tickets: Connector, id = "T-2") {
  await tickets.setPreparation({ ticket: id, phase: "launched" });
  await tickets.addRevision({ ticket: id, file: "spec", text: "# Spec\n\nv1\n", note: "n" });
  await tickets.approveRevision({ ticket: id, file: "spec", revision: 1, by: "alice" });
  await tickets.addRevision({ ticket: id, file: "split", items: ITEMS, note: "n" });
  await tickets.approveRevision({ ticket: id, file: "split", revision: 1, by: "alice" });
}
const ask = (d: ChannelDeps, over: object = {}) => human(d, { op: "request-change", id: "T-2", file: "spec", revision: 1, text: "Say 25 rows.", gesture: "g-1", by: "alice", ...over });

for (const status of ["dev", "qa", "human-review", "pr-review"] as const) {
  test(`a change asked on a ${status} ticket is open: the mark, the request, the Pilot is woken, the stage and the missions do not move`, async () => {
    const { tickets } = await setup();
    await launched(tickets);
    await tickets.setTicketStatus({ id: "T-2", status });
    const host = new FakeHost(["a"]);
    const r = await ask(channelOn(tickets, host));
    assert.deepEqual([r.ok, r.already, r.wake, r.phase], [true, false, true, "launched"]);
    const t = await tickets.getTicket({ id: "T-2" });
    assert.deepEqual([t.status, t.changing?.by, t.changing?.file, t.changing?.revision], [status, "alice", "spec", 1]);
    const c = (await tickets.listComments({ ticket: "T-2" })).comments.filter((x) => x.kind === "change-request");
    assert.equal(c.length, 1);
    assert.equal(c[0]!.text.split("\n")[1], "Say 25 rows.");
    // Aucune mission arrêtée, aucun fichier de mission réécrit.
    assert.deepEqual(host.calls.filter((x) => x.startsWith("stop") || x.startsWith("release")), []);
    assert.equal((await tickets.readMission({ ticket: "T-2" })).spec ?? null, null);
  });
}

test("a change cannot be asked on a ticket that is done or cancelled; nothing is written", async () => {
  const { tickets } = await setup();
  await launched(tickets);
  for (const status of ["done", "cancelled"] as const) {
    await tickets.setTicketStatus({ id: "T-2", status });
    const r = await ask(channelOn(tickets));
    assert.deepEqual([r.ok, r.code], [false, "phase"], status);
  }
  assert.equal((await tickets.getTicket({ id: "T-2" })).changing, undefined);
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.length, 0);
});

test("the same gesture sent again is replayed, and finishes the mark when it stopped after the request; a second change is refused", async () => {
  const { tickets } = await setup();
  await launched(tickets);
  const d = channelOn(tickets);
  assert.equal((await ask(d)).already, false);
  const stamp = (await tickets.getTicket({ id: "T-2" })).changing!;
  assert.equal((await ask(d, { by: "bob" })).already, true);
  assert.deepEqual((await tickets.getTicket({ id: "T-2" })).changing, stamp);
  const other = await ask(d, { gesture: "g-2" });
  assert.deepEqual([other.ok, other.code], [false, "refused"]);
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.filter((x) => x.kind === "change-request").length, 1);
  // Arrêté entre la demande et la marque : renvoyé, il pose la marque.
  await tickets.setTicketChanging!({ id: "T-2", changing: null });
  assert.equal((await ask(d)).already, true);
  assert.equal((await tickets.getTicket({ id: "T-2" })).changing?.revision, 1);
});

test("a change is asked on the last version only", async () => {
  const { tickets } = await setup();
  await launched(tickets);
  const r = await ask(channelOn(tickets), { revision: 3 });
  assert.deepEqual([r.ok, r.code, r.current], [false, "stale", 1]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).changing, undefined);
});

test("withdrawing the change lifts the mark and nothing else; sent again, it is replayed; a Pilot cannot withdraw", async () => {
  const { tickets } = await setup();
  await launched(tickets);
  const d = channelOn(tickets);
  await ask(d);
  assert.equal((await pilot(d, { op: "withdraw-change", id: "T-2" })).ok, false);
  assert.ok((await tickets.getTicket({ id: "T-2" })).changing);
  const r = await human(d, { op: "withdraw-change", id: "T-2", by: "alice" });
  assert.deepEqual([r.ok, r.already, r.changing], [true, false, null]);
  const t = await tickets.getTicket({ id: "T-2" });
  assert.deepEqual([t.changing, t.status], [undefined, "dev"]);
  assert.equal((await human(d, { op: "withdraw-change", id: "T-2" })).already, true);
  // Le geste d'origine, renvoyé après le retrait, ne rouvre rien.
  assert.equal((await ask(d)).already, true);
  assert.equal((await tickets.getTicket({ id: "T-2" })).changing, undefined);
});

test("nothing is shipped while a change is open, and shipping goes on once it is withdrawn", async () => {
  const { tickets } = await setup();
  await launched(tickets);
  for (const id of ["T-2.1", "T-2.2"]) await tickets.setSubtaskStatus({ id, status: "done" });
  await tickets.setTicketStatus({ id: "T-2", status: "human-review" });
  const d = channelOn(tickets);
  const prs = [{ subtask: "T-2.1", url: "https://example.test/pr/1" }, { subtask: "T-2.2", url: "https://example.test/pr/2" }];
  await ask(d);
  const held = await human(d, { op: "shipped", id: "T-2", prs });
  assert.deepEqual([held.ok, held.code], [false, "refused"]);
  assert.deepEqual([(await tickets.getTicket({ id: "T-2" })).status, (await tickets.listSubtasks({ ticket: "T-2" })).map((s) => s.pr)], ["human-review", [null, null]]);
  await human(d, { op: "withdraw-change", id: "T-2" });
  assert.equal((await human(d, { op: "shipped", id: "T-2", prs })).ok, true);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "pr-review");
});

test("the Pilot deposits the new version of the open change, which approves nothing and moves nothing; without a change it is refused", async () => {
  const { tickets } = await setup();
  await launched(tickets);
  const d = channelOn(tickets);
  const refused = await pilot(d, { op: "propose-spec", id: "T-2", text: "# Spec\n\nv2\n", note: "n" });
  assert.deepEqual([refused.ok, refused.code], [false, "phase"]);
  await ask(d);
  // Une option encore cochée après le départ n'approuve rien seule.
  await tickets.setTicketOptions!({ id: "T-2", options: { "approve-spec": { by: "alice", at: "2026-12-23T10:00:00.000Z" } } });
  const v = await pilot(d, { op: "propose-spec", id: "T-2", text: "# Spec\n\nv2\n", note: "n" });
  assert.deepEqual([v.ok, v.revision, v.autoApproved], [true, 2, undefined]);
  const p = await pilot(d, { op: "propose-split", id: "T-2", subtasks: KEPT, note: "n" });
  assert.deepEqual([p.ok, p.revision], [true, 2]);
  assert.equal((await tickets.getPreparation({ ticket: "T-2" }))!.phase, "launched");
  const revisions = await tickets.listRevisions({ ticket: "T-2" });
  assert.deepEqual(revisions.filter((r) => r.revision === 2).map((r) => r.approvedAt), [null, null]);
  assert.equal((await tickets.readMission({ ticket: "T-2" })).spec ?? null, null);
  // Le Pilote lit la demande et la marque dans sa boîte de réception.
  const box = await pilot(d, { op: "inbox", id: "T-2" }) as unknown as { ticket: { changing: { file: string } }; news: { texts: { kind: string }[] } };
  assert.equal(box.ticket.changing.file, "spec");
  assert.deepEqual(box.news.texts.map((x) => x.kind), ["change-request"]);
  // Un changement du plan seul : la spec ne se redépose pas.
  await human(d, { op: "withdraw-change", id: "T-2" });
  await ask(d, { file: "split", revision: 2, gesture: "g-3" });
  assert.equal((await pilot(d, { op: "propose-spec", id: "T-2", text: "# Spec\n\nv3\n", note: "n" })).ok, false);
  assert.equal((await pilot(d, { op: "propose-split", id: "T-2", subtasks: KEPT, note: "n" })).ok, true);
});

test("a ticket base that does not keep the open change refuses the request, and writes nothing", async () => {
  const { tickets } = await setup();
  await launched(tickets);
  const bare = { ...tickets } as Connector;
  bare.setTicketChanging = async () => undefined as never;
  const r = await ask(channelOn(bare));
  assert.deepEqual([r.ok, r.code], [false, "refused"]);
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.length, 0);
});

test("the reads carry the open change: the mark, the state « you » with the reason change, no waiting time", async () => {
  const { tickets } = await setup();
  await launched(tickets);
  const d = channelOn(tickets);
  await ask(d);
  const stamp = (await tickets.getTicket({ id: "T-2" })).changing!;
  const lines = (await pilot(d, { op: "tickets" })).tickets as Record<string, unknown>[];
  const t2 = lines.find((l) => l.id === "T-2")!;
  assert.deepEqual(t2.changing, stamp);
  assert.deepEqual([t2.state, t2.stateReason, t2.stateSince, t2.waitingSince, t2.status], ["you", { code: "change" }, stamp.at, null, "dev"]);
  assert.equal(lines.find((l) => l.id === "T-1")!.changing, null);
});

test("the gesture sent again after the change was settled does not hold the ticket again", async () => {
  const { tickets } = await setup();
  await launched(tickets);
  const d = channelOn(tickets);
  await ask(d);
  // Réglé : la marque levée et la note de forge écrite (ce que fait l'approbation de la nouvelle version).
  await tickets.setTicketChanging!({ id: "T-2", changing: null });
  await tickets.addComment({ ticket: "T-2", author: "forge", kind: "note", subtask: null, text: "[forge change] settled by alice: the spec of version 2 goes on" });
  assert.equal((await ask(d)).already, true);
  assert.equal((await tickets.getTicket({ id: "T-2" })).changing, undefined);
});
