// Le commentaire de l'humain à toute étape (T-145, sous-tâche 3), règles 1, 2 et 3 : accepté à chaque statut d'un ticket (un
// ticket en pause, terminé ou annulé aussi), gardé une fois par geste avec son auteur, jamais lu comme un geste (rien ne change
// de ce que le ticket est), borné comme les autres textes du canal, refusé au canal du Pilote ; `note` et `tell` restent reçus.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import { CHANNEL_TEXT_MAX, handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { TICKET_STATUSES } from "../../../shared/src/ticket/model.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };
const as = (d: ChannelDeps, who: "human" | "pilot", req: object) => handleChannel(d, JSON.stringify(req), who) as Promise<Reply>;

async function base() {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-comment-")));
  const t = await tickets.createTicket({ title: "t", description: "d", repositories: [{ name: "web", base: "main" }] });
  const d = { tickets, problems: () => [], log: () => {}, host: null } as unknown as ChannelDeps;
  return { tickets, d, id: t.id };
}

test("a comment is accepted at every status of a ticket, kept with its author, once per gesture", async () => {
  const { tickets, d, id } = await base();
  for (const status of TICKET_STATUSES) {
    await tickets.setTicketStatus({ id, status });
    const r = await as(d, "human", { op: "comment-ticket", id, text: `at ${status}`, gesture: `g-${status}`, by: "Ada" });
    assert.deepEqual([r.ok, r.already], [true, false], status);
    assert.equal((await as(d, "human", { op: "comment-ticket", id, text: `at ${status}`, gesture: `g-${status}`, by: "Ada" })).already, true, status);
  }
  const mine = (await tickets.listComments({ ticket: id })).comments.filter((c) => c.gesture !== undefined && c.gesture !== null);
  assert.equal(mine.length, TICKET_STATUSES.length);
  assert.ok(mine.every((c) => c.author === "human" && c.kind === "detail" && c.by === "Ada"));
});

test("a comment is only a text: whatever it says, the ticket, its pause and its preparation are untouched", async () => {
  const { tickets, d, id } = await base();
  await tickets.setTicketStatus({ id, status: "dev" });
  assert.equal((await as(d, "human", { op: "pause-ticket", id, by: "Ada" })).ok, true);
  const before = await tickets.getTicket({ id });
  for (const [n, words] of ["launch", "resume", "approve", "cancel", "pause-ticket"].entries()) {
    assert.equal((await as(d, "human", { op: "comment-ticket", id, text: words, gesture: `g-${n}` })).ok, true);
  }
  const { updatedAt: _a, ...kept } = before;
  const { updatedAt: _b, ...after } = await tickets.getTicket({ id });
  assert.deepEqual(after, kept);
  assert.ok(after.parked);
  assert.equal(await tickets.getPreparation({ ticket: id }), null);
});

test("the text is bounded like the other texts of the channel, and a gesture id is required", async () => {
  const { d, id } = await base();
  assert.equal((await as(d, "human", { op: "comment-ticket", id, text: "x".repeat(CHANNEL_TEXT_MAX + 1), gesture: "g-big" })).ok, false);
  assert.equal((await as(d, "human", { op: "comment-ticket", id, text: "x" })).ok, false);
  assert.equal((await as(d, "human", { op: "comment-ticket", id, text: "x", gesture: "g", extra: 1 })).ok, false);
});

test("the Pilot's channel has no comment verb of the human", async () => {
  const { d, id } = await base();
  const r = await as(d, "pilot", { op: "comment-ticket", id, text: "x", gesture: "g" });
  assert.equal(r.ok, false);
  assert.match(String(r.error), /is not a verb/);
});

test("note and tell are still received before the launch, and refused after it, as before", async () => {
  const { tickets, d, id } = await base();
  // Un ticket `todo` sans préparation : une note passe, un message non.
  assert.equal((await as(d, "human", { op: "note", id, text: "a", gesture: "n-1" })).ok, true);
  assert.equal((await as(d, "human", { op: "tell", id, text: "a", gesture: "t-1" })).ok, false);
  await as(d, "human", { op: "prepare", id });
  assert.equal((await as(d, "human", { op: "note", id, text: "b", gesture: "n-2" })).ok, true);
  assert.equal((await as(d, "human", { op: "tell", id, text: "b", gesture: "t-2" })).ok, true);
  const kinds = (await tickets.listComments({ ticket: id })).comments.filter((c) => c.gesture != null).map((c) => c.kind);
  assert.deepEqual(kinds, ["detail", "detail", "message"]);
  await tickets.setPreparation({ ticket: id, phase: "launched" });
  assert.equal((await as(d, "human", { op: "note", id, text: "c", gesture: "n-3" })).code, "phase");
  assert.equal((await as(d, "human", { op: "tell", id, text: "c", gesture: "t-3" })).code, "phase");
  assert.equal((await as(d, "human", { op: "comment-ticket", id, text: "c", gesture: "c-3" })).ok, true);
});
