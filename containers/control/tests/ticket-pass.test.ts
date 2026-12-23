// « Faire passer maintenant » (T-134, sous-tâche 3). Règle 3 (le tour : un ticket marqué passe devant, n'est jamais
// interrompu, attend quand tout est marqué), règle 1 (le canal du Pilote refuse le geste), règle 4 (deux temps : sans
// `confirm` rien n'est interrompu et le geste dit ce qu'il ferait ; confirmé il interrompt la mission dite), règle 2 (les
// lectures, l'adaptateur qui ne connaît pas la marque). Aucun test de mots.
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

const AT = "2026-12-23T10:00:00.000Z";
const LATER = "2026-12-23T11:00:00.000Z";
const STAMP = { by: "human", at: AT };
const assignedTo = (r: { assigned: { subtask: string }[] }) => r.assigned.map((a) => a.subtask);
const run = (tickets: Connector, host: FakeHost, cursor = memCursor()) => turn({ tickets, host, cursor, satisfied: new Map() });

// T-1 (priorité 2, une sous-tâche) et T-2 (priorité 1, deux) de `setup`, et T-3 (priorité 4, une), tous en `dev`.
async function three() {
  const { tickets } = await setup();
  const t = await tickets.createTicket({ title: "low", description: "d", priority: 4, repositories: [{ name: "web", base: "main" }] });
  await tickets.setTicketStatus({ id: t.id, status: "dev" });
  await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });
  return tickets;
}
// L'exécuteur `name` tient la sous-tâche `sub` (développement), comme après un assign.
async function hold(tickets: Connector, host: FakeHost, name: string, sub: string, kind: "dev" | "qa" = "dev") {
  const e = host.executors.find((x) => x.name === name)!;
  const ticket = sub.split(".")[0]!;
  e.mission = { kind, ticket, subtask: sub, repository: "web", branch: `agent/${sub}`, base: "origin/main" };
  e.session = "working";
  if (kind === "dev") await tickets.setSubtaskStatus({ id: sub, status: "in-dev" });
}
const channelOn = (tickets: Connector, host?: FakeHost): ChannelDeps => ({ tickets, problems: () => [], log: () => {}, host: host ?? null } as ChannelDeps);

// Règle 3 : l'ordre du tour.
test("a marked ticket is handed an executor before a more urgent one", async () => {
  const tickets = await three();
  assert.equal(assignedTo(await run(tickets, new FakeHost(["a"])))[0], "T-2.1");
  const t2 = await three();
  await t2.setTicketPass!({ id: "T-3", pass: STAMP });
  assert.deepEqual(assignedTo(await run(t2, new FakeHost(["a"]))), ["T-3.1"]);
});

test("among marked tickets the first marked goes first", async () => {
  const tickets = await three();
  await tickets.setTicketPass!({ id: "T-3", pass: { by: "human", at: LATER } });
  await tickets.setTicketPass!({ id: "T-1", pass: STAMP });
  assert.deepEqual(assignedTo(await run(tickets, new FakeHost(["a"]))), ["T-1.1"]);
});

test("a ticket that a marked ticket waits for goes before the others, and the marked one stays held back", async () => {
  const tickets = await three();
  const t = await tickets.createTicket({ title: "w", description: "d", priority: 4, repositories: [{ name: "web", base: "main" }] });
  await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });
  await tickets.setTicketStatus({ id: t.id, status: "dev" });
  await tickets.setTicketDependsOn!({ id: t.id, dependsOn: ["T-3"] });
  await tickets.setTicketPass!({ id: t.id, pass: STAMP });
  const r = await run(tickets, new FakeHost(["a"]));
  assert.deepEqual(assignedTo(r), ["T-3.1"]);
});

// Règle 4 : deux temps.
test("pass-ticket without confirm writes nothing, stops nothing and says which mission it would stop", async () => {
  const tickets = await three();
  const host = new FakeHost(["a", "b"]);
  await hold(tickets, host, "a", "T-2.1");
  await hold(tickets, host, "b", "T-3.1");
  const d = channelOn(tickets, host);
  const r = await human(d, { op: "pass-ticket", id: "T-1", pass: true, by: "alice" });
  assert.deepEqual([r.ok, r.confirmed, r.effect, r.interrupts], [true, false, "interrupts", { ticket: "T-3", subtask: "T-3.1", mission: "dev" }]);
  assert.equal((await tickets.getTicket({ id: "T-1" })).pass, undefined);
  assert.deepEqual(host.calls.filter((c) => c.startsWith("stop")), []);
});

test("pass-ticket confirmed marks the ticket with its author and stops the mission it said, with the reason priority; the ticket says which", async () => {
  const tickets = await three();
  const host = new FakeHost(["a", "b"]);
  await hold(tickets, host, "a", "T-2.1");
  await hold(tickets, host, "b", "T-3.1");
  const d = channelOn(tickets, host);
  const r = await human(d, { op: "pass-ticket", id: "T-1", pass: true, confirm: true, by: "alice" });
  assert.deepEqual([r.ok, r.confirmed, r.effect], [true, true, "interrupts"]);
  assert.deepEqual(host.calls.filter((c) => c.startsWith("stop")), ["stop b priority"]);
  const pass = (await tickets.getTicket({ id: "T-1" })).pass!;
  assert.equal(pass.by, "alice");
  assert.ok(!Number.isNaN(Date.parse(pass.at)));
  assert.deepEqual(pass.interrupted, { ticket: "T-3", subtask: "T-3.1", mission: "dev" });
  // Le jeu de l'hôte qui rend l'exécuteur : la sous-tâche interrompue redevient prête, et le ticket marqué prend l'exécuteur.
  host.stopped("b", "interim", true, "priority");
  const next = await run(tickets, host);
  assert.equal((await tickets.listSubtasks({ ticket: "T-3" }))[0]!.status, "ready");
  assert.deepEqual(assignedTo(next), ["T-1.1"]);
  // Elle ne reprend pas devant le ticket marqué : elle attend son rang.
  assert.ok(!assignedTo(next).includes("T-3.1"));
});

test("an executor that is free is taken, nothing is stopped", async () => {
  const tickets = await three();
  const host = new FakeHost(["a", "b"]);
  await hold(tickets, host, "a", "T-2.1");
  const r = await human(channelOn(tickets, host), { op: "pass-ticket", id: "T-1", pass: true, confirm: true });
  assert.equal(r.effect, "free-executor");
  assert.deepEqual(host.calls.filter((c) => c.startsWith("stop")), []);
  assert.equal((await tickets.getTicket({ id: "T-1" })).pass!.interrupted, undefined);
});

test("when every executor carries a marked ticket nothing is stopped and the ticket waits, first of the queue", async () => {
  const tickets = await three();
  const host = new FakeHost(["a"]);
  await hold(tickets, host, "a", "T-2.1");
  await tickets.setTicketPass!({ id: "T-2", pass: STAMP });
  const r = await human(channelOn(tickets, host), { op: "pass-ticket", id: "T-1", pass: true, confirm: true });
  assert.equal(r.effect, "waits");
  assert.deepEqual(host.calls.filter((c) => c.startsWith("stop")), []);
  assert.ok((await tickets.getTicket({ id: "T-1" })).pass !== undefined);
});

test("a QA is stopped only when no development can be: the worst placed unmarked mission goes first", async () => {
  const tickets = await three();
  for (const id of ["T-2.1", "T-2.2"]) await tickets.setSubtaskStatus({ id, status: "done" });
  await tickets.setTicketStatus({ id: "T-2", status: "qa" });
  const host = new FakeHost(["a", "b"]);
  await hold(tickets, host, "a", "T-2.2", "qa");
  await hold(tickets, host, "b", "T-3.1");
  const r = await human(channelOn(tickets, host), { op: "pass-ticket", id: "T-1", pass: true });
  assert.deepEqual(r.interrupts, { ticket: "T-3", subtask: "T-3.1", mission: "dev" });
});

test("a ticket with nothing to hand out is marked and the gesture says so: it launches nothing and lifts no wait", async () => {
  const tickets = await three();
  const t = await tickets.createTicket({ title: "n", description: "d", priority: 3, repositories: [{ name: "web", base: "main" }] });
  const host = new FakeHost(["a"]);
  const r = await human(channelOn(tickets, host), { op: "pass-ticket", id: t.id, pass: true, confirm: true });
  assert.equal(r.effect, "nothing");
  assert.ok((await tickets.getTicket({ id: t.id })).pass !== undefined);
  assert.equal((await tickets.getTicket({ id: t.id })).status, "todo");
  assert.deepEqual(host.calls.filter((c) => c.startsWith("stop") || c.startsWith("assign")), []);
});

test("a stop the host refuses leaves the mark, says the mission was not stopped, and sending again retries", async () => {
  const tickets = await three();
  const host = new FakeHost(["a"]);
  await hold(tickets, host, "a", "T-3.1");
  host.failStop = true;
  const d = channelOn(tickets, host);
  const r = await human(d, { op: "pass-ticket", id: "T-1", pass: true, confirm: true });
  assert.deepEqual([r.ok, r.code], [false, "refused"]);
  assert.ok((await tickets.getTicket({ id: "T-1" })).pass !== undefined);
  host.failStop = false;
  const again = await human(d, { op: "pass-ticket", id: "T-1", pass: true, confirm: true });
  assert.deepEqual([again.ok, again.already, again.effect], [true, true, "interrupts"]);
  assert.deepEqual((await tickets.getTicket({ id: "T-1" })).pass!.interrupted, { ticket: "T-3", subtask: "T-3.1", mission: "dev" });
});

test("pass false removes the mark in two steps; a finished ticket refuses the gesture; bad arguments write nothing", async () => {
  const tickets = await three();
  const d = channelOn(tickets, new FakeHost(["a"]));
  await tickets.setTicketPass!({ id: "T-1", pass: STAMP });
  assert.equal((await human(d, { op: "pass-ticket", id: "T-1", pass: false })).confirmed, false);
  assert.ok((await tickets.getTicket({ id: "T-1" })).pass !== undefined);
  await human(d, { op: "pass-ticket", id: "T-1", pass: false, confirm: true });
  assert.equal((await tickets.getTicket({ id: "T-1" })).pass, undefined);
  assert.equal((await human(d, { op: "pass-ticket", id: "T-1", pass: false, confirm: true })).already, true);
  assert.equal((await human(d, { op: "pass-ticket", id: "T-1", pass: "yes" })).ok, false);
  assert.equal((await human(d, { op: "pass-ticket", id: "T-1", pass: true, confirm: "yes" })).ok, false);
  assert.equal((await human(d, { op: "pass-ticket", id: "T-1", pass: true, confirm: true, by: "a\nb" })).ok, false);
  assert.equal((await tickets.getTicket({ id: "T-1" })).pass, undefined);
  await tickets.setTicketStatus({ id: "T-1", status: "cancelled" });
  const r = await human(d, { op: "pass-ticket", id: "T-1", pass: true, confirm: true });
  assert.deepEqual([r.ok, r.code], [false, "phase"]);
});

// Règle 1 : seul le canal de l'humain pose la marque.
test("the Pilot's channel refuses the pass-now gesture, with or without confirm, and writes nothing", async () => {
  const tickets = await three();
  const host = new FakeHost(["a"]);
  await hold(tickets, host, "a", "T-3.1");
  const d = channelOn(tickets, host);
  for (const req of [{ op: "pass-ticket", id: "T-1", pass: true }, { op: "pass-ticket", id: "T-1", pass: true, confirm: true }]) {
    assert.equal((await pilot(d, req)).ok, false);
  }
  assert.equal((await tickets.getTicket({ id: "T-1" })).pass, undefined);
  assert.deepEqual(host.calls.filter((c) => c.startsWith("stop")), []);
  // Le verbe `priority` du Pilote reste, et n'interrompt rien.
  assert.equal((await pilot(d, { op: "priority", id: "T-1", priority: 1 })).ok, true);
  assert.deepEqual(host.calls.filter((c) => c.startsWith("stop")), []);
});

// Règle 2 : les lectures, et un adaptateur qui ne connaît pas la marque.
test("the reads carry the mark with its author and the mission it stopped, null without it", async () => {
  const tickets = await three();
  const stamp = { ...STAMP, interrupted: { ticket: "T-3", subtask: "T-3.1", mission: "dev" as const } };
  await tickets.setTicketPass!({ id: "T-1", pass: stamp });
  const d = channelOn(tickets);
  const line = ((await pilot(d, { op: "tickets", status: ["dev"] })).tickets as { id: string; pass: unknown }[]);
  assert.deepEqual(line.find((t) => t.id === "T-1")!.pass, stamp);
  assert.equal(line.find((t) => t.id === "T-2")!.pass, null);
  assert.deepEqual(((await pilot(d, { op: "ticket", id: "T-1" })).ticket as { pass: unknown }).pass, stamp);
});

test("the mark goes through the adapter protocol; an adapter that does not know it makes the gesture refuse", async () => {
  const base = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-pass-")));
  await base.createTicket({ title: "t", description: "", repositories: [{ name: "web", base: "main" }] });
  const ctx = fakeContext();
  ctx.exec = async (_a, o) => ({ code: 0, stdout: (await serveLine(base, o!.input!)) + "\n", stderr: "" });
  const c = execAdapter(ctx, { argv: ["adapter"] });
  assert.deepEqual((await c.setTicketPass!({ id: "T-1", pass: STAMP })).pass, STAMP);
  assert.deepEqual((await c.getTicket({ id: "T-1" })).pass, STAMP);
  assert.equal((await c.setTicketPass!({ id: "T-1", pass: null })).pass, undefined);
  await assert.rejects(c.setTicketPass!({ id: "T-1", pass: { by: "a\nb", at: AT } }));
  const { setTicketPass: _gone, ...without } = base;
  const r = await human({ tickets: without as Connector, problems: () => [], log: () => {} } as ChannelDeps, { op: "pass-ticket", id: "T-1", pass: true, confirm: true });
  assert.deepEqual([r.ok, r.code], [false, "refused"]);
});
