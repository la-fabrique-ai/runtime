// Reprendre un ticket annulé (T-146, sous-tâche 5), règles 1 à 4 et 6 : un ticket repris n'hérite d'aucune approbation, part du sommet
// de la pile de l'ancien, laisse l'ancien intact, et le lien se lit des deux côtés ; l'adaptateur sans le lien refuse avant de créer.
// Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Connector } from "../src/tickets/connector.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import type { HostApi } from "../src/orchestrator/host-client.ts";
import { setLinksOnHost } from "../../../host/src/services/briefs/write.ts";
import { readLinks } from "../../../shared/src/ticket/brief-links.ts";
import { stackedOn } from "../src/orchestrator/waits.ts";
import { FakeHost, memCursor, setup, sub2, turn } from "./orchestrator-tick-helpers.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };
const as = (d: ChannelDeps, who: "human" | "pilot", req: object) => handleChannel(d, JSON.stringify(req), who) as Promise<Reply>;
const human = (d: ChannelDeps, req: object) => as(d, "human", req);

// T-2 : annulé, avec une spec et un plan approuvés, des options cochées, un brief lié et une pile dont la première sous-tâche est finie et publiée.
async function cancelled(): Promise<{ d: ChannelDeps; tickets: Connector; store: string }> {
  const { tickets } = await setup();
  const store = mkdtempSync(join(tmpdir(), "forge-resume-briefs-"));
  mkdirSync(join(store, "shop"), { recursive: true });
  writeFileSync(join(store, "shop", "mock.md"), "mock\n");
  const host = { base: async () => ({ base: "main", present: true }), setLinks: async (t: string, b: string[]) => setLinksOnHost(store, t, b), status: async () => [] } as unknown as HostApi;
  const d: ChannelDeps = { tickets, problems: () => [], log: () => {}, host, briefs: store };
  setLinksOnHost(store, "T-2", ["shop/mock.md"]);
  await tickets.setPreparation({ ticket: "T-2", phase: "launched" });
  await tickets.addRevision({ ticket: "T-2", file: "spec", text: "# Spec\n\nold\n", note: "n" });
  await tickets.approveRevision({ ticket: "T-2", file: "spec", revision: 1, by: "alice" });
  await tickets.addRevision({ ticket: "T-2", file: "split", items: [{ repository: "web", title: "One", text: "s1", covers: [] }, { repository: "web", title: "Two", text: "s2", covers: [] }], note: "n" });
  await tickets.approveRevision({ ticket: "T-2", file: "split", revision: 1, by: "alice" });
  await tickets.setTicketOptions!({ id: "T-2", options: { launch: { by: "alice", at: "2026-12-23T10:00:00.000Z" } } });
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "done" });
  await tickets.setSubtaskLinks({ id: "T-2.1", branch: "agent/T-2.1" });
  await tickets.setTicketStatus({ id: "T-2", status: "cancelled" });
  return { d, tickets, store };
}
// `updatedAt` is left out: the presence probe of setTicketResumes rewrites the old ticket's own value, which only touches its date.
const snapshot = async (tickets: Connector, id: string) => JSON.stringify([
  { ...(await tickets.getTicket({ id })), updatedAt: null }, await tickets.listSubtasks({ ticket: id }), (await tickets.listComments({ ticket: id })).comments, await tickets.listRevisions({ ticket: id }),
]);

test("a resumed ticket is a new ticket linked to the old one, with its briefs, and nothing approved comes with it", async () => {
  const { d, tickets, store } = await cancelled();
  const r = await human(d, { op: "resume-cancelled", id: "T-2", gesture: "g1", by: "Ada" });
  assert.equal(r.ok, true);
  const id = r.ticket as string;
  assert.notEqual(id, "T-2");
  const t = await tickets.getTicket({ id });
  assert.equal(t.resumes, "T-2");
  assert.equal(t.status, "spec");
  assert.equal(t.options, undefined);
  assert.deepEqual(readLinks(store, id).map((l) => l.path), ["shop/mock.md"]);
  // First versions, to approve: the spec and the plan are proposed, none is approved, no mission file is written.
  const revisions = await tickets.listRevisions({ ticket: id });
  assert.deepEqual(revisions.map((v) => [v.file, v.revision, v.approvedAt ?? null]), [["spec", 1, null], ["split", 1, null]]);
  assert.equal(revisions[0]!.text, "# Spec\n\nold\n");
  assert.deepEqual(revisions[1]!.items!.map((i) => i.text), ["s2"]);
  assert.equal((await tickets.getPreparation({ ticket: id }))!.phase, "spec-review");
  assert.deepEqual(await tickets.readMission({ ticket: id }), { spec: null, answers: null, split: null });
  // A launch is refused: nothing is approved.
  assert.equal((await human(d, { op: "launch", id })).ok, false);
});

test("the old ticket does not change, and the same gesture sent again creates nothing", async () => {
  const { d, tickets } = await cancelled();
  const before = await snapshot(tickets, "T-2");
  const first = await human(d, { op: "resume-cancelled", id: "T-2", gesture: "g1" });
  const again = await human(d, { op: "resume-cancelled", id: "T-2", gesture: "g1" });
  assert.equal(again.ticket, first.ticket);
  assert.equal(again.already, true);
  assert.equal(await snapshot(tickets, "T-2"), before);
  assert.equal((await tickets.listTickets({})).tickets.filter((t) => t.resumes === "T-2").length, 1);
});

test("only a cancelled ticket is resumed, once at a time, and an adapter without the link refuses before creating a ticket", async () => {
  const { d, tickets } = await cancelled();
  const count = async () => (await tickets.listTickets({})).tickets.length;
  const n = await count();
  const live = await human(d, { op: "resume-cancelled", id: "T-1", gesture: "g0" });
  assert.deepEqual([live.ok, live.code], [false, "phase"]);
  const without = { ...tickets, setTicketResumes: async () => undefined } as unknown as Connector;
  const refused = await human({ ...d, tickets: without }, { op: "resume-cancelled", id: "T-2", gesture: "g1" });
  assert.deepEqual([refused.ok, refused.code], [false, "refused"]);
  assert.equal(await count(), n);
  assert.equal((await human(d, { op: "resume-cancelled", id: "T-2", gesture: "g2" })).ok, true);
  assert.equal((await human(d, { op: "resume-cancelled", id: "T-2", gesture: "g3" })).ok, false);
  // The Pilot has no such verb.
  assert.equal((await as(d, "pilot", { op: "resume-cancelled", id: "T-2", gesture: "g4" })).ok, false);
});

test("the resumed ticket starts from the top of the old stack in the team mirror, and its first mission is based on it", async () => {
  const { d, tickets } = await cancelled();
  const id = (await human(d, { op: "resume-cancelled", id: "T-2", gesture: "g1" })).ticket as string;
  const t = await tickets.getTicket({ id });
  // The top is the last sub-task of the old stack that has a published branch.
  assert.equal(await stackedOn(tickets, t, false), "agent/T-2.1");
  await tickets.setTicketStatus({ id, status: "dev" });
  await tickets.createSubtask({ ticket: id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "Rest", text: "go on" });
  await tickets.setTicketStatus({ id: "T-1", status: "cancelled" });
  const host = new FakeHost(["a"]);
  const r = await turn({ tickets, host, cursor: memCursor() });
  const sub = (await tickets.listSubtasks({ ticket: id }))[0]!;
  assert.deepEqual(r.assigned.map((a) => a.subtask), [sub.id]);
  assert.equal(host.assigned[0]!.mission.base, "agent/T-2.1");
  assert.equal((await sub2(tickets, "T-2.2")).status, "ready");
});

test("the link reads from both sides: resumes on the new ticket, resumedBy on the old one", async () => {
  const { d } = await cancelled();
  const id = (await human(d, { op: "resume-cancelled", id: "T-2", gesture: "g1" })).ticket as string;
  const read = (op: string, t: string) => as(d, "pilot", { op, id: t });
  const list = (await as(d, "pilot", { op: "tickets" })).tickets as { id: string; resumes: unknown; resumedBy: string[] }[];
  assert.deepEqual(list.find((t) => t.id === id)!.resumes, { ticket: "T-2", branch: "agent/T-2.1" });
  assert.deepEqual(list.find((t) => t.id === "T-2")!.resumedBy, [id]);
  const one = await read("ticket", id);
  assert.deepEqual(one.resumes, { ticket: "T-2", branch: "agent/T-2.1" });
  assert.deepEqual((await read("ticket", "T-2")).resumedBy, [id]);
  // The Pilot reads the old stack to propose the plan.
  const inbox = await read("inbox", id);
  assert.equal((inbox.resumes as { ticket: string }).ticket, "T-2");
});

test("a gesture stopped between the creation and the link is finished by the same gesture; a ticket of another origin with that gesture is refused", async () => {
  const { d, tickets } = await cancelled();
  const old = await tickets.getTicket({ id: "T-2" });
  // The first sending stopped after the creation, before the link.
  const half = await tickets.createTicket({ title: old.title, description: old.description, repositories: old.repositories, gesture: "g-half" });
  const r = await human(d, { op: "resume-cancelled", id: "T-2", gesture: "g-half" });
  assert.equal(r.ticket, half.id);
  assert.equal((await tickets.getTicket({ id: half.id })).resumes, "T-2");
  await tickets.createTicket({ title: "Other", description: "x", repositories: old.repositories, gesture: "g-other" });
  assert.equal((await human(d, { op: "resume-cancelled", id: "T-2", gesture: "g-other" })).ok, false);
});
