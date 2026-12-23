// La pause d'un ticket (T-145, correctif de la sous-tâche 2), règle 2 : la lecture du Pilote (`inbox`) porte la marque,
// un contrat que le Pilote lit ; nulle sans pause.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Connector } from "../src/tickets/connector.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";

type Reply = { ok: boolean; error?: string; ticket?: { parked: { by: string; at: string } | null }; [k: string]: unknown };
const channelOn = (tickets: Connector): ChannelDeps => ({ tickets, problems: () => [], log: () => {}, host: null } as ChannelDeps);
const send = (d: ChannelDeps, who: "human" | "pilot", req: object) => handleChannel(d, JSON.stringify(req), who) as Promise<Reply>;

test("the inbox of the Pilot carries the pause mark, null once resumed", async () => {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-pause-inbox-")));
  await tickets.createTicket({ title: "Paginate", description: "Page the list.", repositories: [{ name: "web", base: "main" }] });
  const d = channelOn(tickets);
  assert.equal((await send(d, "human", { op: "prepare", id: "T-1", by: "alice" })).ok, true);
  const before = await send(d, "pilot", { op: "inbox", id: "T-1" });
  assert.equal(before.ok, true, before.error);
  assert.equal(before.ticket?.parked, null);
  await send(d, "human", { op: "pause-ticket", id: "T-1", by: "alice" });
  assert.equal((await send(d, "pilot", { op: "inbox", id: "T-1" })).ticket?.parked?.by, "alice");
  await send(d, "human", { op: "resume-ticket", id: "T-1" });
  assert.equal((await send(d, "pilot", { op: "inbox", id: "T-1" })).ticket?.parked, null);
});
