// « Enchaîner » (T-134, sous-tâche 2) : le ticket qui part du travail d'un autre attend sa revue validée, sauf avec l'option.
// Règle 3 (les transitions du tour), règle 1 (le canal du Pilote refuse le geste), règle 4 (deux temps, un non ne fait rien),
// règle 2 (le champ des lectures, l'adaptateur qui ne connaît pas l'option). Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execAdapter, serveLine } from "../src/tickets/adapter-protocol.ts";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import type { Connector } from "../src/tickets/connector.ts";
import { fakeContext } from "../../../tests/lib/fake-context.ts";
import { FakeHost, memCursor, setup, turn } from "./orchestrator-tick-helpers.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };
const human = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "human")) as Reply;
const pilot = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "pilot")) as Reply;

const STAMP = { by: "human", at: "2026-12-23T10:00:00.000Z" };
const assignedTo = (r: { assigned: { subtask: string }[] }) => r.assigned.map((a) => a.subtask);

// T-1 (une sous-tâche finie, dans l'état voulu) et T-3, prêt, qui n'attend que T-1 ; T-2 de `setup` occupe un exécuteur.
async function stacked(status: "dev" | "qa" | "human-review" | "pr-review" | "done", chain: boolean) {
  const { tickets } = await setup();
  const t = await tickets.createTicket({ title: "w", description: "d", priority: 4, repositories: [{ name: "web", base: "main" }] });
  await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });
  await tickets.setTicketStatus({ id: t.id, status: "dev" });
  await tickets.setTicketDependsOn!({ id: t.id, dependsOn: ["T-1"] });
  if (chain) await tickets.setTicketChain!({ id: t.id, chain: STAMP });
  await tickets.setSubtaskStatus({ id: "T-1.1", status: "done" });
  await tickets.setTicketStatus({ id: "T-1", status });
  const host = new FakeHost(["a", "b", "c", "d"]);
  host.fetchedAt = 1e15;
  return { tickets, host, id: t.id };
}
const baseOf = (host: FakeHost, subtask: string) => host.assigned.find((x) => x.mission.subtask === subtask)?.mission.base;

// Règle 3 : sans l'option, le ticket attend la livraison du ticket d'en dessous ; avec, il part dès sa QA.
test("without the option a ticket starts from the one it waits for once that one is delivered, not at its QA", async () => {
  for (const before of ["dev", "qa", "human-review"] as const) {
    const { tickets, host } = await stacked(before, false);
    const r = await turn({ tickets, host, cursor: memCursor(), satisfied: new Map() });
    assert.equal(assignedTo(r).includes("T-3.1"), false, before);
  }
  const { tickets, host } = await stacked("pr-review", false);
  assert.ok(assignedTo(await turn({ tickets, host, cursor: memCursor(), satisfied: new Map() })).includes("T-3.1"));
  assert.equal(baseOf(host, "T-3.1"), "agent/T-1.1");
});

test("with the option a ticket starts from its QA passed, and not before", async () => {
  for (const before of ["dev", "qa"] as const) {
    const { tickets, host } = await stacked(before, true);
    assert.equal(assignedTo(await turn({ tickets, host, cursor: memCursor(), satisfied: new Map() })).includes("T-3.1"), false, before);
  }
  const { tickets, host } = await stacked("human-review", true);
  assert.ok(assignedTo(await turn({ tickets, host, cursor: memCursor(), satisfied: new Map() })).includes("T-3.1"));
  assert.equal(baseOf(host, "T-3.1"), "agent/T-1.1");
});

test("a ticket already started on another's branch stays on it, with or without the option", async () => {
  for (const chain of [true, false]) {
    const { tickets, host } = await stacked("human-review", true);
    const cursor = memCursor();
    await turn({ tickets, host, cursor, satisfied: new Map() });
    assert.equal(baseOf(host, "T-3.1"), "agent/T-1.1");
    // L'option retirée en cours de route (ou gardée) ne le déplace pas : sa mission se poursuit sur la même base.
    if (!chain) await tickets.setTicketChain!({ id: "T-3", chain: null });
    host.finish(host.assigned.find((x) => x.mission.subtask === "T-3.1")!.to);
    await turn({ tickets, host, cursor, satisfied: new Map() });
    assert.equal((await tickets.listSubtasks({ ticket: "T-3" }))[0]!.status, "done");
  }
});

// Règle 4 : deux temps.
function channelOn(tickets: Connector): ChannelDeps {
  return { tickets, problems: () => [], log: () => {} } as ChannelDeps;
}

test("chain-ticket without confirm writes nothing and says what it would change; with confirm it sets the option with its author", async () => {
  const { tickets } = await stacked("human-review", false);
  const d = channelOn(tickets);
  const preview = await human(d, { op: "chain-ticket", id: "T-3", chain: true, by: "alice" });
  assert.deepEqual([preview.ok, preview.confirmed, preview.effect, preview.price, preview.waits], [true, false, "starts-now", "replaced-on-review", "T-1"]);
  assert.equal((await tickets.getTicket({ id: "T-3" })).chain, undefined);
  const done = await human(d, { op: "chain-ticket", id: "T-3", chain: true, confirm: true, by: "alice" });
  assert.deepEqual([done.ok, done.confirmed], [true, true]);
  const set = (await tickets.getTicket({ id: "T-3" })).chain!;
  assert.equal(set.by, "alice");
  assert.ok(!Number.isNaN(Date.parse(set.at)));
  // Le retirer : une lecture, puis l'écriture ; déjà fait, rien ne change.
  assert.equal((await human(d, { op: "chain-ticket", id: "T-3", chain: false })).effect, "waits");
  assert.ok((await tickets.getTicket({ id: "T-3" })).chain !== undefined);
  await human(d, { op: "chain-ticket", id: "T-3", chain: false, confirm: true });
  assert.equal((await tickets.getTicket({ id: "T-3" })).chain, undefined);
  const again = await human(d, { op: "chain-ticket", id: "T-3", chain: false, confirm: true });
  assert.deepEqual([again.ok, again.already], [true, true]);
});

test("chain-ticket on a ticket already started changes nothing now, and a finished ticket refuses it", async () => {
  const { tickets, host } = await stacked("human-review", true);
  await turn({ tickets, host, cursor: memCursor(), satisfied: new Map() });
  const d = channelOn(tickets);
  assert.equal((await human(d, { op: "chain-ticket", id: "T-3", chain: false })).effect, "none");
  await tickets.setTicketStatus({ id: "T-3", status: "cancelled" });
  const r = await human(d, { op: "chain-ticket", id: "T-3", chain: true, confirm: true });
  assert.deepEqual([r.ok, r.code], [false, "phase"]);
});

test("chain-ticket refuses a chain that is not a boolean, a confirm that is not true, and a name that is not a line", async () => {
  const { tickets } = await stacked("human-review", false);
  const d = channelOn(tickets);
  assert.equal((await human(d, { op: "chain-ticket", id: "T-3", chain: "yes" })).ok, false);
  assert.equal((await human(d, { op: "chain-ticket", id: "T-3", chain: true, confirm: "yes" })).ok, false);
  assert.equal((await human(d, { op: "chain-ticket", id: "T-3", chain: true, confirm: true, by: "a\nb" })).ok, false);
  assert.equal((await tickets.getTicket({ id: "T-3" })).chain, undefined);
});

// Règle 1 : le Pilote n'a aucun verbe qui pose l'option (l'exécuteur n'atteint pas le canal du contrôle).
test("the Pilot's channel refuses the chain gesture, with or without confirm, and writes nothing", async () => {
  const { tickets } = await stacked("human-review", false);
  const d = channelOn(tickets);
  for (const req of [{ op: "chain-ticket", id: "T-3", chain: true }, { op: "chain-ticket", id: "T-3", chain: true, confirm: true }]) {
    assert.equal((await pilot(d, req)).ok, false);
  }
  assert.equal((await tickets.getTicket({ id: "T-3" })).chain, undefined);
});

// Règle 2 : le champ des lectures, et un adaptateur qui ne connaît pas l'option.
test("the reads carry the option with its author, null without it", async () => {
  const { tickets } = await stacked("human-review", true);
  const d = channelOn(tickets);
  const line = ((await pilot(d, { op: "tickets", status: ["dev"] })).tickets as { id: string; chain: unknown }[]);
  assert.deepEqual(line.find((t) => t.id === "T-3")!.chain, STAMP);
  assert.equal(line.find((t) => t.id === "T-2")!.chain, null);
  assert.deepEqual(((await pilot(d, { op: "ticket", id: "T-3" })).ticket as { chain: unknown }).chain, STAMP);
});

test("the option goes through the adapter protocol; an adapter that does not know it makes the gesture refuse and the ticket wait", async () => {
  const base = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-chain-")));
  await base.createTicket({ title: "t", description: "", repositories: [{ name: "web", base: "main" }] });
  const ctx = fakeContext();
  ctx.exec = async (_a, o) => ({ code: 0, stdout: (await serveLine(base, o!.input!)) + "\n", stderr: "" });
  const c = execAdapter(ctx, { argv: ["adapter"] });
  assert.deepEqual((await c.setTicketChain!({ id: "T-1", chain: STAMP })).chain, STAMP);
  assert.deepEqual((await c.getTicket({ id: "T-1" })).chain, STAMP);
  assert.equal((await c.setTicketChain!({ id: "T-1", chain: null })).chain, undefined);
  await assert.rejects(c.setTicketChain!({ id: "T-1", chain: { by: "a\nb", at: STAMP.at } }));
  // Sans l'opération : le geste est refusé, rien n'est écrit.
  const { setTicketChain: _gone, ...without } = base;
  const r = await human({ tickets: without as Connector, problems: () => [], log: () => {} } as ChannelDeps, { op: "chain-ticket", id: "T-1", chain: true, confirm: true });
  assert.deepEqual([r.ok, r.code], [false, "refused"]);
});

test("the Pilot changing what a chained ticket waits for removes the option the human gave for the former wait", async () => {
  const { tickets } = await stacked("human-review", true);
  const d = channelOn(tickets);
  assert.equal((await pilot(d, { op: "set-depends-on", id: "T-3", on: ["T-2"] })).ok, true);
  assert.equal((await tickets.getTicket({ id: "T-3" })).chain, undefined);
});
