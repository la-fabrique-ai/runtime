// L'ordre de distribution de bout en bout (T-134.1, règle 3) : replacements, QA, tickets commencés, neufs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import { FakeHost, memCursor, turn } from "./orchestrator-tick-helpers.ts";

type P = 0 | 1 | 2 | 3 | 4;
const base = () => openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-order-")));

// Un ticket en `dev` à `n` sous-tâches : les `done` premières finies, la suivante prête.
async function ticketWith(tickets: Connector, priority: P, total: number, done: number, reason?: "rebase"): Promise<string> {
  const t = await tickets.createTicket({ title: `p${priority}`, description: "d", priority, repositories: [{ name: "web", base: "main" }] });
  await tickets.setTicketStatus({ id: t.id, status: "dev" });
  let active = "";
  for (let i = 1; i <= total; i++) {
    const s = await tickets.createSubtask({ ticket: t.id, repository: "web", position: i, rank: i, kind: "implementation", title: `s${i}`, text: "s" });
    if (i <= done) await tickets.setSubtaskStatus({ id: s.id, status: "done" });
    else if (active === "") active = s.id;
  }
  if (reason === "rebase") await tickets.setSubtaskStatus({ id: active, status: "ready", reason: "rebase" });
  return active;
}

async function qaTicket(tickets: Connector, priority: P): Promise<string> {
  const t = await tickets.createTicket({ title: `qa${priority}`, description: "d", priority, repositories: [{ name: "web", base: "main" }] });
  await tickets.setTicketStatus({ id: t.id, status: "dev" });
  const s = await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "s", text: "s" });
  await tickets.setSubtaskStatus({ id: s.id, status: "done" });
  await tickets.setTicketStatus({ id: t.id, status: "qa" });
  return t.id;
}

test("order: QA, then begun tickets (fewest sub-tasks left first), then fresh ones, whatever the priority", async () => {
  const tickets = base();
  const fresh = await ticketWith(tickets, 1, 1, 0);
  const lots = await ticketWith(tickets, 4, 3, 1);
  const last = await ticketWith(tickets, 4, 2, 1);
  const qa = await qaTicket(tickets, 4);
  const host = new FakeHost(["a", "b", "c", "d"]);
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.equal(r.qa[0]?.ticket, qa);
  assert.deepEqual(r.assigned.map((x) => x.subtask), [last, lots, fresh]);
});

test("order: with one free executor the QA goes before a begun ticket, which goes before a more urgent fresh one", async () => {
  const tickets = base();
  await ticketWith(tickets, 1, 1, 0);
  const begun = await ticketWith(tickets, 4, 2, 1);
  const host = new FakeHost(["a"]);
  assert.deepEqual((await turn({ tickets, host, cursor: memCursor() })).assigned.map((x) => x.subtask), [begun]);
  const host2 = new FakeHost(["a"]);
  const tickets2 = base();
  await ticketWith(tickets2, 1, 1, 0);
  const qa = await qaTicket(tickets2, 4);
  const r2 = await turn({ tickets: tickets2, host: host2, cursor: memCursor() });
  assert.deepEqual(r2.qa, [{ ticket: qa, verdict: "started" }]);
  assert.deepEqual(r2.assigned, []);
});

test("order: a replacement entrusted to an agent goes before a QA", async () => {
  const tickets = base();
  const qa = await qaTicket(tickets, 1);
  const rebase = await ticketWith(tickets, 4, 2, 1, "rebase");
  const host = new FakeHost(["a"]);
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(r.assigned.map((x) => x.subtask), [rebase]);
  assert.deepEqual(r.qa, []);
  assert.ok(qa);
});
