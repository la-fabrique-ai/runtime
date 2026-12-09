// Créer un ticket depuis un écran (spec 2026-12-05, décisions 96 à 98) : le
// verbe `new` du canal réservé, son rejeu, sa file, sa base vérifiée ; `cancel`
// qui répond comme un geste.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../cli/lib/tickets/markdown-base.ts";
import type { HostApi } from "../cli/lib/orchestrator/host.ts";
import { handleChannel, type ChannelDeps } from "../cli/lib/orchestrator/channel.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };

// L'hôte qui dit `main` présente, après un tour : deux envois croisés s'y rejoignent.
const present = { base: async () => { await new Promise((r) => setTimeout(r, 5)); return { base: "main", present: true }; } } as unknown as HostApi;
const empty = { base: async () => ({ base: null, present: false }) } as unknown as HostApi;

function setup(host: HostApi = present) {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-new-")));
  return { d: { tickets, problems: () => [], log: () => {}, host } as ChannelDeps, tickets };
}
const human = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "human")) as Reply;
const NEW = { op: "new", title: "Export the cart", text: "A CSV of the cart.\n", gesture: "new-1", repository: "web", by: "Ana" };

test("new creates a todo ticket with its gesture and its name, and nobody is woken", async () => {
  const { d, tickets } = setup();
  const r = await human(d, NEW);
  assert.deepEqual(r, { ok: true, ticket: "T-1", already: false, phase: null, wake: false });
  const t = await tickets.getTicket({ id: "T-1" });
  assert.deepEqual([t.status, t.priority, t.title, t.description, t.repositories, t.gesture, t.createdBy],
    ["todo", 0, "Export the cart", "A CSV of the cart.\n", [{ name: "web", base: "main" }], "new-1", "Ana"]);
  // Ce qu'un écran lit (§6) : createdBy dans la ligne de la liste.
  const listed = (await handleChannel(d, JSON.stringify({ op: "tickets" }))) as unknown as { tickets: { createdBy?: unknown }[] };
  assert.equal(listed.tickets[0]!.createdBy, "Ana");
  assert.match((await handleChannel(d, JSON.stringify(NEW))).error as string, /unknown|not a verb/, "the Pilot's channel has no new");
});

test("new sent again with the same gesture creates nothing, whatever the ticket became", async () => {
  const { d, tickets } = setup();
  await human(d, NEW);
  await tickets.setTicketStatus({ id: "T-1", status: "cancelled" });
  assert.deepEqual(await human(d, { ...NEW, title: "Another title" }), { ok: true, ticket: "T-1", already: true, phase: null, wake: false });
  assert.equal((await tickets.listTickets({})).tickets.length, 1);
});

test("decision 97: two sendings of the same gesture crossed create one ticket", async () => {
  const { d, tickets } = setup();
  const [a, b] = await Promise.all([human(d, NEW), human(d, NEW)]);
  assert.deepEqual([a.ticket, b.ticket, [a.already, b.already].sort()], ["T-1", "T-1", [false, true]]);
  assert.equal((await tickets.listTickets({})).tickets.length, 1);
});

test("new on a base the origin mirror does not have is refused with its sentence, and nothing is created", async () => {
  const { d, tickets } = setup(empty);
  const r = await human(d, NEW);
  assert.equal(r.ok, false);
  assert.equal(r.code, "refused");
  assert.match(r.error!, /web has no commit yet: push a first commit to it, then run forge sync from your machine$/);
  assert.equal((await tickets.listTickets({})).tickets.length, 0);
});

test("decision 98: cancel answers as a gesture: already on a cancelled ticket, the code phase on a done one", async () => {
  const { d, tickets } = setup();
  await human(d, NEW);
  assert.deepEqual(await human(d, { op: "cancel", id: "T-1" }), { ok: true, already: false, phase: null, wake: false });
  assert.deepEqual(await human(d, { op: "cancel", id: "T-1" }), { ok: true, already: true, phase: null, wake: false });
  await human(d, { ...NEW, gesture: "new-2" });
  await tickets.setTicketStatus({ id: "T-2", status: "done" });
  const r = await human(d, { op: "cancel", id: "T-2" });
  assert.deepEqual([r.ok, r.code], [false, "phase"]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "done");
});
