import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import { mergedText } from "../../../shared/src/ticket/merged.ts";
import type { Connector } from "../src/tickets/connector.ts";
import {
  CONTAINS_MAX,
  mirrorStale,
} from "../src/orchestrator/waits.ts";
import {
  type ChannelDeps,
  handleChannel,
} from "../src/orchestrator/channel.ts";
import {
  FakeHost,
  memCursor,
  setup,
  status,
  texts,
  turn,
} from "./orchestrator-tick-helpers.ts";

// T-12 : le lancement qui attend (règle 3, les transitions).
async function waiter(tickets: Connector, on: string[]): Promise<void> {
  // setup() : T-1 et T-2 sont `dev`; T-3 attend `on`, prêt, une sous-tâche.
  const t = await tickets.createTicket({ title: "w", description: "d", priority: 4, repositories: [{ name: "web", base: "main" }] });
  await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });
  await tickets.setTicketStatus({ id: t.id, status: "dev" });
  await tickets.setTicketDependsOn!({ id: t.id, dependsOn: on });
}

const assignedTo = (r: { assigned: { subtask: string }[] }) => r.assigned.map((a) => a.subtask);

test("a ticket that waits is not launched until the last ticket it waits for is done, and its mirror fetched since", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1", "T-2"]);
  const host = new FakeHost(["a", "b", "c", "d"]);
  const satisfied = new Map<string, number>();
  let clock = 1000;
  const run = () => turn({ tickets, host, cursor: memCursor(), satisfied, now: () => clock });
  assert.equal(assignedTo(await run()).includes("T-3.1"), false);
  // Une seule attente satisfaite : toujours retenu.
  await tickets.setTicketStatus({ id: "T-1", status: "done" });
  assert.equal(assignedTo(await run()).includes("T-3.1"), false);
  // Les deux le sont, mais le miroir n'a pas été rafraîchi depuis : il ne part pas et le dit.
  await tickets.setTicketStatus({ id: "T-2", status: "done" });
  host.fetchedAt = 500;
  clock = 2000;
  const held = await run();
  assert.equal(assignedTo(held).includes("T-3.1"), false);
  assert.ok(held.problems.some((p) => p.ticket === "T-3" && p.code === "notice"));
  // Le miroir est rafraîchi après : il part.
  host.fetchedAt = 3000;
  clock = 3500;
  assert.deepEqual(assignedTo(await run()), ["T-3.1"]);
});

test("a pushed mirror is held until a push is received after the waits, never for good, whatever its fetchedAt says", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1", "T-2"]);
  await tickets.setTicketStatus({ id: "T-1", status: "done" });
  await tickets.setTicketStatus({ id: "T-2", status: "done" });
  const host = new FakeHost(["a", "b", "c", "d"]);
  host.fetchedAt = null; // un miroir né d'un envoi : aucun fetch
  host.pushedAt = null; // aucun envoi encore
  let clock = 2000;
  const satisfied = new Map<string, number>();
  const run = () => turn({ tickets, host, cursor: memCursor(), satisfied, now: () => clock });
  assert.equal(assignedTo(await run()).includes("T-3.1"), false);
  host.pushedAt = 500; // un envoi, mais d'avant les attentes
  assert.equal(assignedTo(await run()).includes("T-3.1"), false);
  host.pushedAt = 3000; // un envoi après : il part
  clock = 3500;
  assert.deepEqual(assignedTo(await run()), ["T-3.1"]);
});

// T-28 : le miroir qui contient la fusion ne retient pas le ticket, quelle que soit l'heure de son dernier fetch.
const MERGE = "a".repeat(40);

async function mergedWithCommits(tickets: Connector, id: string, oid: string): Promise<void> {
  await tickets.setTicketStatus({ id, status: "done" });
  const sub = (await tickets.listSubtasks({ ticket: id }))[0]!;
  await tickets.addComment({ ticket: id, author: "orchestrator", kind: "note", subtask: sub.id, text: mergedText([sub.id], new Map([[sub.id, [oid]]])) });
}

test("a mirror that holds the merge commit does not hold the ticket back, fetched before the wait was seen satisfied; one that lacks it does", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1"]);
  await mergedWithCommits(tickets, "T-1", MERGE);
  const host = new FakeHost(["a", "b", "c"]);
  host.fetchedAt = 500; // avant l'instant où l'attente est vue satisfaite : la comparaison des heures retiendrait
  const satisfied = new Map<string, number>();
  const run = () => turn({ tickets, host, cursor: memCursor(), satisfied, now: () => 5000 });
  host.mirrorHolds = [];
  assert.equal(assignedTo(await run()).includes("T-3.1"), false);
  // Même rafraîchi après, un miroir sans la fusion retient : c'est le contenu qui décide.
  host.fetchedAt = 9000;
  assert.equal(assignedTo(await run()).includes("T-3.1"), false);
  host.fetchedAt = 500;
  host.mirrorHolds = [MERGE];
  assert.deepEqual(assignedTo(await run()), ["T-3.1"]);
});

test("an older host, or a merge with no recorded commit, keeps the comparison of times", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1"]);
  await mergedWithCommits(tickets, "T-1", MERGE);
  const host = new FakeHost(["a", "b", "c"]);
  host.mirrorHolds = undefined; // un hôte d'avant : pas de `contains`
  host.fetchedAt = 500;
  const satisfied = new Map<string, number>();
  const run = () => turn({ tickets, host, cursor: memCursor(), satisfied, now: () => 5000 });
  assert.equal(assignedTo(await run()).includes("T-3.1"), false);
  host.fetchedAt = 9000;
  assert.deepEqual(assignedTo(await run()), ["T-3.1"]);
  // Aucun commit noté (un ticket livré d'avant) : même un miroir qui « contient » ne dispense pas du fetch.
  const { tickets: t2 } = await setup();
  await waiter(t2, ["T-1"]);
  await t2.setTicketStatus({ id: "T-1", status: "done" });
  host.mirrorHolds = [MERGE];
  host.fetchedAt = 500;
  assert.equal(assignedTo(await turn({ tickets: t2, host, cursor: memCursor(), satisfied: new Map(), now: () => 5000 })).includes("T-3.1"), false);
});

test("a sub-task merged through two pull requests holds the ticket until the mirror has both merge commits", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1"]);
  await tickets.setTicketStatus({ id: "T-1", status: "done" });
  await tickets.addComment({ ticket: "T-1", author: "orchestrator", kind: "note", subtask: "T-1.1", text: mergedText(["T-1.1"], new Map([["T-1.1", [MERGE, "b".repeat(40)]]])) });
  const host = new FakeHost(["a", "b", "c"]);
  host.fetchedAt = 500;
  const run = () => turn({ tickets, host, cursor: memCursor(), satisfied: new Map(), now: () => 5000 });
  host.mirrorHolds = [MERGE]; // la première seulement
  assert.equal(assignedTo(await run()).includes("T-3.1"), false);
  host.mirrorHolds = [MERGE, "b".repeat(40)];
  assert.deepEqual(assignedTo(await run()), ["T-3.1"]);
});

test("a repository where the awaited tickets have no sub-task is not held back, whatever the last fetch", async () => {
  const { tickets } = await setup();
  const w = await tickets.createTicket({ title: "w", description: "d", priority: 4, repositories: [{ name: "web", base: "main" }] });
  await tickets.setTicketStatus({ id: w.id, status: "done" });
  await waiter(tickets, [w.id]);
  const host = new FakeHost(["a", "b", "c"]);
  host.mirrorHolds = [];
  host.fetchedAt = 500; // avant l'instant de l'attente satisfaite
  const r = await turn({ tickets, host, cursor: memCursor(), satisfied: new Map(), now: () => 5000 });
  assert.equal(assignedTo(r).includes("T-4.1"), true);
});

test("a proof larger than the host's bound is not sent: the comparison of times decides (bug: the host refused the request)", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1"]);
  const ticket = (await tickets.getTicket({ id: "T-3" }))!;
  const repo = ticket.repositories[0]!.name;
  const oids = Array.from({ length: CONTAINS_MAX + 1 }, (_, i) => i.toString(16).padStart(40, "0"));
  const seen: Array<string[] | undefined> = [];
  const host = new FakeHost(["a"]);
  const base = host.base.bind(host);
  host.base = async (r, b, c) => { seen.push(c); return base(r, b, c); };
  host.mirrorHolds = oids;
  host.fetchedAt = 500;
  assert.notEqual(await mirrorStale(ticket, host, 1000, new Map([[repo, oids.map((o) => [o])]]), 1000), null);
  assert.deepEqual(seen, [undefined]);
});

// T-28.2 : le conseil est celui du dépôt ; une retenue que l'hôte lève seul n'est un problème qu'au-delà de son délai.
test("a hold the host lifts by itself is a wait, not a problem, until its delay is over; a repository without a key is a problem at once", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1"]);
  await mergedWithCommits(tickets, "T-1", MERGE);
  const host = new FakeHost(["a", "b", "c"]);
  host.mirrorHolds = [];
  host.deployKey = true;
  host.refreshWithinMs = 600_000;
  const satisfied = new Map<string, number>();
  let clock = 1000;
  const run = () => turn({ tickets, host, cursor: memCursor(), satisfied, now: () => clock });
  const first = await run();
  assert.equal(assignedTo(first).includes("T-3.1"), false);
  assert.deepEqual(first.problems.filter((p) => p.ticket === "T-3"), []);
  assert.deepEqual(first.mirrorWaits.map((w) => w.ticket), ["T-3"]);
  // Le délai annoncé est passé : c'est un problème, qui ne dit plus d'attendre l'hôte.
  clock = 1000 + 600_001;
  const late = await run();
  assert.equal(late.mirrorWaits.length, 1); // toujours retenu, et maintenant un problème aussi
  const problem = late.problems.find((p) => p.ticket === "T-3");
  assert.match(problem?.text ?? "", /should have refreshed it within 10 minutes/);
  // Sans clé : seul le geste de l'humain lève la retenue, dit tout de suite.
  host.deployKey = false;
  host.refreshWithinMs = null;
  satisfied.clear();
  const manual = await run();
  assert.equal(manual.mirrorWaits.length, 1);
  assert.match(manual.problems.find((p) => p.ticket === "T-3")?.text ?? "", /run forge sync$/);
  // Le miroir a la fusion : il part.
  host.mirrorHolds = [MERGE];
  assert.deepEqual(assignedTo(await run()), ["T-3.1"]);
});

test("a ticket whose awaited ticket is cancelled does not start, and the problem names it", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1"]);
  await tickets.setTicketStatus({ id: "T-1", status: "cancelled" });
  const host = new FakeHost(["a", "b", "c"]);
  host.fetchedAt = Date.now() + 1e9;
  const r = await turn({ tickets, host, cursor: memCursor(), satisfied: new Map() });
  assert.equal(assignedTo(r).includes("T-3.1"), false);
  assert.ok(r.problems.some((p) => p.ticket === "T-3" && p.code === "ticket-invalid" && p.text.includes("T-1")));
});

test("removing the last unsatisfied wait launches the ticket", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1"]);
  const host = new FakeHost(["a", "b", "c"]);
  host.fetchedAt = 1e15;
  const satisfied = new Map<string, number>();
  assert.equal(assignedTo(await turn({ tickets, host, cursor: memCursor(), satisfied })).includes("T-3.1"), false);
  await tickets.setTicketDependsOn!({ id: "T-3", dependsOn: [] });
  assert.ok(assignedTo(await turn({ tickets, host, cursor: memCursor(), satisfied })).includes("T-3.1"));
});

test("a ticket already started is not held by a wait added later", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor }); // T-2.1 to a
  host.finish("a");
  await tickets.setTicketDependsOn!({ id: "T-2", dependsOn: ["T-1"] });
  const r = await turn({ tickets, host, cursor, satisfied: new Map() });
  assert.deepEqual(assignedTo(r), ["T-2.2"]);
});

// T-23 : un ticket qui en attend un seul part du sommet de sa pile, dès sa QA passée (règle 3).
async function waited(tickets: Connector, status: "dev" | "qa" | "human-review" | "pr-review" | "done" | "cancelled"): Promise<void> {
  // T-1 (une sous-tâche) finie, dans l'état voulu ; T-2 reste en dev et occupe un exécuteur de moins.
  await tickets.setSubtaskStatus({ id: "T-1.1", status: "done" });
  await tickets.setTicketStatus({ id: "T-1", status });
}

// T-134 : par défaut un ticket part de la pile attendue une fois sa revue validée ; ces tests suivent l'option « enchaîner ».
const chained = (tickets: Connector, id: string) => tickets.setTicketChain!({ id, chain: { by: "human", at: "2026-12-23T10:00:00.000Z" } });

const baseOf = (host: FakeHost, subtask: string) => host.assigned.find((x) => x.mission.subtask === subtask)?.mission.base;

test("a ticket that waits for one ticket starts from its top once that ticket has passed its QA, not before", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1"]);
  await chained(tickets, "T-3");
  const host = new FakeHost(["a", "b", "c", "d"]);
  host.fetchedAt = 1e15;
  for (const before of ["dev", "qa"] as const) {
    await waited(tickets, before);
    const r = await turn({ tickets, host, cursor: memCursor(), satisfied: new Map() });
    assert.equal(assignedTo(r).includes("T-3.1"), false, before);
  }
  await tickets.setTicketStatus({ id: "T-1", status: "human-review" });
  assert.ok(assignedTo(await turn({ tickets, host, cursor: memCursor(), satisfied: new Map() })).includes("T-3.1"));
  assert.equal(baseOf(host, "T-3.1"), "agent/T-1.1");
});

test("several awaited tickets: the ticket stays held until they are merged, whatever their state", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1", "T-2"]);
  await waited(tickets, "human-review");
  const host = new FakeHost(["a", "b", "c", "d"]);
  host.fetchedAt = 1e15;
  assert.equal(assignedTo(await turn({ tickets, host, cursor: memCursor(), satisfied: new Map() })).includes("T-3.1"), false);
});

test("a ticket that starts from another is put back on it when it conflicts with the rewritten branch, and not otherwise", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1"]);
  await chained(tickets, "T-3");
  await waited(tickets, "human-review");
  const host = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor, satisfied: new Map() });
  host.finish(host.assigned.find((x) => x.mission.subtask === "T-3.1")!.to);
  await turn({ tickets, host, cursor, satisfied: new Map() });
  assert.equal((await tickets.getTicket({ id: "T-3" })).status, "qa");
  await tickets.setTicketStatus({ id: "T-3", status: "human-review" });
  // La base n'a pas changé de sens : rien ne bouge.
  await turn({ tickets, host, cursor, satisfied: new Map() });
  assert.equal((await tickets.getTicket({ id: "T-3" })).status, "human-review");
  // Le ticket attendu est réécrit : la branche d'en dessous n'est plus sa base.
  host.stackStates.set("agent/T-3.1", { current: false, builtOn: "old" });
  host.executors.forEach((e) => { e.mission = null; e.session = "idle"; });
  host.assigned.length = 0;
  await turn({ tickets, host, cursor, satisfied: new Map() });
  assert.equal(await status(tickets, "T-3.1"), "ready");
  await turn({ tickets, host, cursor, satisfied: new Map() });
  assert.equal(await status(tickets, "T-3.1"), "in-dev");
  assert.deepEqual(host.assigned.filter((x) => x.mission.ticket === "T-3").map((x) => [x.mission.kind, x.mission.subtask, x.mission.base]), [["rebase", "T-3.1", "agent/T-1.1"]]);
});

test("a ticket that starts from another is not put back while that ticket is back in dev or qa, only once it passed its QA again", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1"]);
  await chained(tickets, "T-3");
  await waited(tickets, "human-review");
  const host = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor, satisfied: new Map() });
  host.finish(host.assigned.find((x) => x.mission.subtask === "T-3.1")!.to);
  await turn({ tickets, host, cursor, satisfied: new Map() });
  await tickets.setTicketStatus({ id: "T-3", status: "human-review" });
  // The host says the first branch is stale (its base was rewritten or conflicts), the awaited ticket is back in dev.
  host.stackStates.set("agent/T-3.1", { current: false, builtOn: "old" });
  host.stackCalls.length = 0;
  await tickets.setTicketStatus({ id: "T-1", status: "dev" });
  await turn({ tickets, host, cursor, satisfied: new Map() });
  assert.equal(await status(tickets, "T-3.1"), "done");
  assert.equal(host.stackCalls.some((b) => b.branch === "agent/T-3.1" && b.fromTicket === true), true);
  await tickets.setTicketStatus({ id: "T-1", status: "qa" });
  await turn({ tickets, host, cursor, satisfied: new Map() });
  assert.equal(await status(tickets, "T-3.1"), "done");
  // Its QA passed again: the stale branch is put back.
  await tickets.setTicketStatus({ id: "T-1", status: "human-review" });
  await turn({ tickets, host, cursor, satisfied: new Map() });
  assert.equal(await status(tickets, "T-3.1"), "ready");
});

test("the awaited ticket cancelled: a ticket that has not started stops with a question, asked once", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1"]);
  await tickets.setTicketStatus({ id: "T-1", status: "cancelled" });
  const host = new FakeHost(["a", "b", "c"]);
  host.fetchedAt = 1e15;
  for (let i = 0; i < 2; i++) await turn({ tickets, host, cursor: memCursor(), satisfied: new Map() });
  const asked = (await tickets.listRequests({ ticket: "T-3" })).filter((r) => r.text.startsWith("[forge wait] cancelled T-1"));
  assert.equal(asked.length, 1);
  assert.equal(asked[0]!.subtask, "T-3.1");
  assert.equal(assignedTo({ assigned: host.assigned.map((x) => ({ subtask: x.mission.subtask })) }).includes("T-3.1"), false);
});

test("the awaited ticket cancelled: a developer request copying the first line does not silence the question", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1"]);
  await tickets.setTicketStatus({ id: "T-1", status: "cancelled" });
  await tickets.openRequest({ ticket: "T-3", subtask: "T-3.1", text: "[forge wait] cancelled T-1\nall is fine" });
  const host = new FakeHost(["a", "b", "c"]);
  host.fetchedAt = 1e15;
  await turn({ tickets, host, cursor: memCursor(), satisfied: new Map() });
  const real = (await tickets.listRequests({ ticket: "T-3" })).filter((r) => r.context !== null && r.text.startsWith("[forge wait] cancelled T-1"));
  assert.equal(real.length, 1);
});

test("the awaited ticket cancelled after the ticket started from it: it stops with a question, nothing is thrown away", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1"]);
  await chained(tickets, "T-3");
  await tickets.createSubtask({ ticket: "T-3", repository: "web", position: 2, rank: 2, kind: "implementation", title: "Second", text: "s2" });
  await waited(tickets, "human-review");
  const host = new FakeHost(["a", "b", "c", "d"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor, satisfied: new Map() });
  host.finish(host.assigned.find((x) => x.mission.subtask === "T-3.1")!.to);
  await tickets.setTicketStatus({ id: "T-1", status: "cancelled" });
  host.assigned.length = 0;
  await turn({ tickets, host, cursor, satisfied: new Map() });
  assert.equal(host.assigned.some((x) => x.mission.subtask === "T-3.2"), false);
  assert.equal((await tickets.listRequests({ ticket: "T-3", open: true })).length, 1);
  assert.equal(await status(tickets, "T-3.1"), "done");
});

test("the awaited ticket cancelled: a ticket in any phase stops on the question, asked once, and nothing is launched for it", async () => {
  for (const phase of ["dev", "qa", "human-review", "pr-review"] as const) {
    const { tickets } = await setup();
    await waiter(tickets, ["T-1"]);
    await tickets.createSubtask({ ticket: "T-3", repository: "web", position: 2, rank: 2, kind: "implementation", title: "Second", text: "s2" });
    await tickets.setSubtaskStatus({ id: "T-3.1", status: "done" });
    await tickets.setTicketStatus({ id: "T-3", status: phase });
    if (phase !== "dev") await tickets.setSubtaskStatus({ id: "T-3.2", status: "done" });
    await tickets.setTicketStatus({ id: "T-1", status: "cancelled" });
    const host = new FakeHost(["a", "b", "c", "d"]);
    const cursor = memCursor();
    for (let i = 0; i < 2; i++) await turn({ tickets, host, cursor, satisfied: new Map() });
    const asked = (await tickets.listRequests({ ticket: "T-3" })).filter((r) => r.text.startsWith("[forge wait] cancelled T-1"));
    assert.equal(asked.length, 1, phase);
    assert.equal(asked[0]!.subtask, "T-3.1", phase);
    assert.equal(host.assigned.some((x) => x.mission.ticket === "T-3"), false, phase);
    assert.equal((await tickets.getTicket({ id: "T-3" })).status, phase, phase);
  }
});

test("the awaited ticket cancelled, then the wait removed by the human: the ticket is rebased onto the default branch, in every phase", async () => {
  for (const phase of ["dev", "qa", "human-review", "pr-review"] as const) {
    const { tickets } = await setup();
    await waiter(tickets, ["T-1"]);
    await tickets.setSubtaskStatus({ id: "T-3.1", status: "done" });
    await tickets.setTicketStatus({ id: "T-3", status: phase });
    await tickets.setTicketStatus({ id: "T-1", status: "cancelled" });
    const host = new FakeHost(["a", "b", "c", "d"]);
    const cursor = memCursor();
    await turn({ tickets, host, cursor, satisfied: new Map() });
    assert.equal((await tickets.listRequests({ ticket: "T-3", open: true })).length, 1, phase);
    const d = { tickets, problems: () => [], log: () => {} } as unknown as ChannelDeps;
    const r = await handleChannel(d, JSON.stringify({ op: "depends-remove", id: "T-3", on: "T-1" }), "human");
    assert.equal((r as { ok: boolean }).ok, true, phase);
    assert.equal((await tickets.listRequests({ ticket: "T-3", open: true })).length, 0, phase);
    await turn({ tickets, host, cursor, satisfied: new Map() });
    assert.deepEqual(host.assigned.filter((x) => x.mission.ticket === "T-3").map((x) => [x.mission.kind, x.mission.subtask, x.mission.base]), [["rebase", "T-3.1", "origin/main"]], phase);
  }
});

test("the awaited ticket cancelled, the wait removed while the first sub-task is in-dev: it is not rebased, and the ticket says so once", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1"]);
  await tickets.setSubtaskStatus({ id: "T-3.1", status: "in-dev" });
  await tickets.setTicketStatus({ id: "T-1", status: "cancelled" });
  const d = { tickets, problems: () => [], log: () => {} } as unknown as ChannelDeps;
  await handleChannel(d, JSON.stringify({ op: "depends-remove", id: "T-3", on: "T-1" }), "human");
  await handleChannel(d, JSON.stringify({ op: "depends-add", id: "T-3", on: "T-2" }), "human").catch(() => {});
  assert.equal(await status(tickets, "T-3.1"), "in-dev");
  const notes = (await tickets.listComments({ ticket: "T-3" })).comments.filter((c) => c.text.startsWith("[forge replace] T-3.1"));
  assert.equal(notes.length, 1);
});

test("a Pilot question that starts like the cancellation question does not silence it", async () => {
  const { tickets } = await setup();
  await waiter(tickets, ["T-1"]);
  await tickets.openRequest({ ticket: "T-3", subtask: null, text: "[forge wait] cancelled T-1\nnoise\n", context: "ctx" });
  await tickets.setTicketStatus({ id: "T-1", status: "cancelled" });
  const host = new FakeHost(["a", "b", "c"]);
  host.fetchedAt = 1e15;
  await turn({ tickets, host, cursor: memCursor(), satisfied: new Map() });
  const asked = (await tickets.listRequests({ ticket: "T-3" })).filter((r) => r.subtask === "T-3.1" && r.text.startsWith("[forge wait] cancelled T-1"));
  assert.equal(asked.length, 1);
});

test("the awaited ticket cancelled, then the ticket cancelled by the human: nothing is launched for it", async () => {
  for (const phase of ["dev", "qa", "human-review", "pr-review"] as const) {
    const { tickets } = await setup();
    await waiter(tickets, ["T-1"]);
    await tickets.setSubtaskStatus({ id: "T-3.1", status: "done" });
    await tickets.setTicketStatus({ id: "T-3", status: phase });
    await tickets.setTicketStatus({ id: "T-1", status: "cancelled" });
    const host = new FakeHost(["a", "b", "c", "d"]);
    const cursor = memCursor();
    await turn({ tickets, host, cursor, satisfied: new Map() });
    const d = { tickets, problems: () => [], log: () => {} } as unknown as ChannelDeps;
    await handleChannel(d, JSON.stringify({ op: "cancel", id: "T-3" }), "human");
    await turn({ tickets, host, cursor, satisfied: new Map() });
    assert.equal((await tickets.getTicket({ id: "T-3" })).status, "cancelled", phase);
    assert.equal(host.assigned.some((x) => x.mission.ticket === "T-3"), false, phase);
  }
});

// T-79 : la priorité effective ordonne la distribution (règle 3, les transitions).
// T-1 et T-2 : même priorité propre (4), T-1 d'abord par l'ordre d'entrée ; T-3 (priorité 1) attend T-2.
let effectiveDir = "";

async function effectiveBase(): Promise<Connector> {
  effectiveDir = mkdtempSync(join(tmpdir(), "forge-tick-"));
  const tickets = openMarkdownBase(effectiveDir);
  for (const priority of [4, 4, 1] as const) {
    const t = await tickets.createTicket({ title: `p${priority}`, description: "d", priority, repositories: [{ name: "web", base: "main" }] });
    await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });
    if (t.id !== "T-3") await tickets.setTicketStatus({ id: t.id, status: "dev" });
  }
  await tickets.setTicketDependsOn!({ id: "T-3", dependsOn: ["T-2"] });
  return tickets;
}

const firstOf = async (tickets: Connector, extra: object = {}) => {
  const r = await turn({ tickets, host: new FakeHost(["a"]), cursor: memCursor(), ...extra });
  return { assigned: assignedTo(r), texts: texts(r) };
};

test("a ticket waited for by a more urgent ticket goes before one of the same own priority", async () => {
  const tickets = await effectiveBase();
  assert.deepEqual((await firstOf(tickets)).assigned, ["T-2.1"]);
});

test("the effective priority falls when the wait is lifted", async () => {
  const tickets = await effectiveBase();
  await tickets.setTicketDependsOn!({ id: "T-3", dependsOn: [] });
  assert.deepEqual((await firstOf(tickets)).assigned, ["T-1.1"]);
});

test("the effective priority falls when the waiter is done", async () => {
  const tickets = await effectiveBase();
  await tickets.setTicketStatus({ id: "T-3", status: "done" });
  assert.deepEqual((await firstOf(tickets)).assigned, ["T-1.1"]);
});

test("a chain of two waits carries the priority down to the last ticket waited for", async () => {
  const tickets = await effectiveBase();
  // T-4 (priorité 4) attend T-1 ; T-2 attend T-4 : T-3 → T-2 → T-4 → T-1 ; T-1 tient P1 par la chaîne.
  const t = await tickets.createTicket({ title: "chain", description: "d", priority: 4, repositories: [{ name: "web", base: "main" }] });
  await tickets.setTicketStatus({ id: t.id, status: "dev" });
  await tickets.setTicketDependsOn!({ id: "T-2", dependsOn: [t.id] });
  await tickets.setTicketDependsOn!({ id: t.id, dependsOn: ["T-1"] });
  await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });
  // T-1 passe avant T-2 (retenu) et T-4 (retenu) : c'est lui qui part.
  assert.deepEqual((await firstOf(tickets)).assigned, ["T-1.1"]);
});

test("a loop of waits does not block the turn and is said as a problem", async () => {
  const tickets = await effectiveBase();
  // Écrit à la main (le canal le refuse) : T-2 attend T-3, qui attend T-2.
  const file = join(effectiveDir, "T-2", "ticket.md");
  writeFileSync(file, readFileSync(file, "utf8").replace(/^(priority:.*)$/m, "$1\ndepends-on: T-3"));
  const r = await firstOf(tickets);
  assert.equal(r.assigned.length, 1);
  assert.ok(r.texts.some((x) => x.includes("loop") && x.includes("T-2") && x.includes("T-3")));
});

// T-74.3 : la correspondance que `forge ship` a donnée, gardée dans le ticket, est présentée à l'hôte au tour de l'orchestrateur.
test("alignement : la liste d'un ticket livré est présentée à l'hôte ; réglée, elle n'est plus redemandée ; un hôte qui attend ou refuse", async () => {
  const { alignListText } = await import("../../../shared/src/ticket/aligned.ts");
  const { tickets } = await setup();
  await tickets.setSubtaskStatus({ id: "T-1.1", status: "done" });
  await tickets.setTicketStatus({ id: "T-1", status: "pr-review" });
  const oid = (c: string) => c.repeat(40);
  const list = { repository: "web", branch: "agent/T-1.1", pairs: [[oid("a"), oid("b")], [oid("c"), oid("d")]] as [string, string][] };
  const give = (l: typeof list) => tickets.addComment({ ticket: "T-1", author: "orchestrator", kind: "note", subtask: null, text: alignListText(l) });
  const notes = async () => (await tickets.listComments({ ticket: "T-1" })).comments.map((c) => c.text.split("\n", 1)[0]);
  await give(list);
  const host = new FakeHost(["a"]);
  const cursor = memCursor();

  // Le miroir d'origine n'a pas encore le commit signé : rien n'est réglé, une seule ligne d'attente, à chaque tour la même demande.
  host.alignReply = { kind: "refused", reason: "not-in-mirror", branch: "agent/T-1.1", detail: "bbbbbbbbbbbb is not in the origin mirror" };
  await turn({ tickets, host, cursor });
  await turn({ tickets, host, cursor });
  assert.equal(host.alignCalls.length, 2);
  assert.deepEqual(host.alignCalls[0], { repository: "web", branches: [{ branch: "agent/T-1.1", pairs: list.pairs }] });
  assert.equal((await notes()).filter((n) => n.startsWith("[forge align] waiting:")).length, 1);
  assert.ok(!(await notes()).some((n) => n.startsWith("[forge align] done")));

  // L'hôte aligne : la liste est réglée, et plus jamais redemandée.
  host.alignReply = { kind: "aligned", branches: [{ branch: "agent/T-1.1", oldTip: oid("c"), tip: oid("d") }] };
  await turn({ tickets, host, cursor });
  assert.equal((await notes()).filter((n) => n.startsWith("[forge align] done:")).length, 1);
  const calls = host.alignCalls.length;
  await turn({ tickets, host, cursor });
  assert.equal(host.alignCalls.length, calls);

  // Une nouvelle livraison donne une autre liste : redemandée. Un refus définitif la règle, avec sa raison, sans la redemander.
  await give({ ...list, pairs: [[oid("e"), oid("f")]] });
  host.alignReply = { kind: "refused", reason: "tree-differs", branch: "agent/T-1.1", detail: "pair 1 differs" };
  await turn({ tickets, host, cursor });
  assert.equal(host.alignCalls.length, calls + 1);
  assert.ok((await notes()).some((n) => n.startsWith("[forge align] refused:")));
  await turn({ tickets, host, cursor });
  assert.equal(host.alignCalls.length, calls + 1);
});
