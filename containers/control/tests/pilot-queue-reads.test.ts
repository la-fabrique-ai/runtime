// T-161.1 : l'état rendu d'un ticket qui attend le Pilote, avec son rang, dans les lectures du canal ; une lecture de la file ne pose
// jamais `pilotReadAt` et `inbox` reste refusé hors de sa phase ; un dépôt retire le ticket de la file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import type { HostApi } from "../src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };
type Pilot = { state: string; on: string | null; since: string; queued?: true; rank?: number } | null;
const host = { base: async () => ({ base: "main", present: true }) } as unknown as HostApi;

async function setup(): Promise<{ d: ChannelDeps; tickets: Connector }> {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-queue-")));
  const repositories = [{ name: "web", base: "main" }];
  await tickets.createTicket({ title: "Low", description: "d", repositories, priority: 3 });
  await tickets.createTicket({ title: "Urgent", description: "d", repositories, priority: 1 });
  await tickets.createTicket({ title: "Plain", description: "d", repositories });
  return { d: { tickets, problems: () => [], log: () => {}, host }, tickets };
}
const pilot = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req))) as Reply;
const human = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "human")) as Reply;
const pilots = async (d: ChannelDeps) =>
  new Map(((await pilot(d, { op: "tickets" })).tickets as { id: string; pilot: Pilot }[]).map((t) => [t.id, t.pilot]));

test("the list gives each ticket that waits for the Pilot its place: priority first, then the older wait; a deposit takes it out", async () => {
  const { d, tickets } = await setup();
  await human(d, { op: "prepare", id: "T-1" });
  await human(d, { op: "prepare", id: "T-3" });
  await human(d, { op: "prepare", id: "T-2" });
  const first = await pilots(d);
  assert.deepEqual([first.get("T-2")!.rank, first.get("T-1")!.rank, first.get("T-3")!.rank], [1, 2, 3]);
  assert.deepEqual([first.get("T-2")!.state, first.get("T-2")!.queued, first.get("T-2")!.on], ["waiting", true, "questions"]);
  // The Pilot of T-2 asks: the ticket now waits for the human, and leaves the queue; the others move up.
  await pilot(d, { op: "ask", id: "T-2", questions: [{ text: "Rows?", context: "c", recommended: "20" }] });
  const second = await pilots(d);
  assert.deepEqual([second.get("T-2")!.queued, second.get("T-2")!.rank], [undefined, undefined]);
  assert.deepEqual([second.get("T-1")!.rank, second.get("T-3")!.rank], [1, 2]);
  // The one ticket's read says the same place.
  assert.equal((await pilot(d, { op: "ticket", id: "T-3" })).queueRank, 2);
  assert.equal((await pilot(d, { op: "ticket", id: "T-2" })).queueRank, null);
  assert.equal((await tickets.getPreparation({ ticket: "T-2" }))!.phase, "interview");
});

test("a read of the queue never marks a reading of the Pilot; only inbox does, and inbox stays refused before a preparation", async () => {
  const { d, tickets } = await setup();
  await human(d, { op: "prepare", id: "T-1" });
  await pilots(d);
  await pilot(d, { op: "ticket", id: "T-1" });
  assert.equal((await tickets.getPreparation({ ticket: "T-1" }))!.pilotReadAt, null);
  const refused = await pilot(d, { op: "inbox", id: "T-3" });
  assert.equal(refused.ok, false);
  assert.equal(await tickets.getPreparation({ ticket: "T-3" }), null);
  assert.equal((await pilot(d, { op: "inbox", id: "T-1" })).ok, true);
  assert.notEqual((await tickets.getPreparation({ ticket: "T-1" }))!.pilotReadAt, null);
  // The read without a deposit leaves it in the queue, first, and not 'working'.
  const after = (await pilots(d)).get("T-1")!;
  assert.deepEqual([after.state, after.queued, after.rank], ["waiting", true, 1]);
});
