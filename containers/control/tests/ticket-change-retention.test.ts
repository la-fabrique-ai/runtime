// Le changement ouvert d'un ticket parti (T-146, sous-tâche 1), règle 3 : un seul ensemble, dans le tour, retient les transitions
// (aucune sous-tâche ne part, la QA ne démarre pas, rien ne passe en revue, aucun replacement) sans arrêter une mission ; une QA en
// cours finit et son verdict ne fait rien avancer ; l'exécuteur que la mission rend part sur un autre ticket ; retirer reprend.
// Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Connector } from "../src/tickets/connector.ts";
import { FakeHost, finished, inQa, memCursor, replayedOut, setup, sub2, turn } from "./orchestrator-tick-helpers.ts";

const STAMP = { by: "alice", at: "2026-12-23T10:00:00.000Z", file: "spec" as const, revision: 1 };
const open = (tickets: Connector, id: string) => tickets.setTicketChanging!({ id, changing: STAMP });
const close = (tickets: Connector, id: string) => tickets.setTicketChanging!({ id, changing: null });
const assignedTo = (r: { assigned: { subtask: string }[] }) => r.assigned.map((a) => a.subtask);
const stops = (host: FakeHost) => host.calls.filter((c) => c.startsWith("stop"));

// T-2 (priorité 1, en tête de la file) tient une mission sur sa première sous-tâche ; `b` est libre.
async function working() {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  host.executors[0]!.mission = { kind: "dev", ticket: "T-2", subtask: "T-2.1", repository: "web", branch: "agent/T-2.1", base: "origin/main" };
  host.executors[0]!.session = "working";
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "in-dev" });
  return { tickets, host };
}

test("a change open on a ticket in development stops no mission; the mission ends normally, nothing else of the ticket starts, the free executor goes to another ticket", async () => {
  const { tickets, host } = await working();
  await open(tickets, "T-2");
  const first = await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(stops(host), []);
  assert.equal(host.executors[0]!.mission?.subtask, "T-2.1");
  // `b` est libre et ne reste pas en réserve : il prend l'autre ticket.
  assert.deepEqual(assignedTo(first), ["T-1.1"]);
  // La mission rend sa sous-tâche ; la suivante du ticket ne part pas.
  host.finish("a");
  const cursor = memCursor();
  const second = await turn({ tickets, host, cursor });
  assert.equal((await sub2(tickets, "T-2.1")).status, "done");
  assert.ok(!assignedTo(second).includes("T-2.2"));
  assert.equal((await sub2(tickets, "T-2.2")).status, "ready");
  assert.deepEqual(stops(host), []);
  // Le changement retiré : la sous-tâche suivante repart, sans autre geste.
  await close(tickets, "T-2");
  host.executors[0]!.mission = null;
  host.executors[0]!.session = "idle";
  assert.ok(assignedTo(await turn({ tickets, host, cursor })).includes("T-2.2"));
});

test("a change open on a ticket whose sub-tasks are all done: it does not go to QA, and goes once the change is withdrawn", async () => {
  const { tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  for (const id of ["T-2.1", "T-2.2"]) await tickets.setSubtaskStatus({ id, status: "done" });
  await open(tickets, "T-2");
  const host = new FakeHost(["a"]);
  await turn({ tickets, host, cursor: memCursor() });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
  await close(tickets, "T-2");
  await turn({ tickets, host, cursor: memCursor() });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
});

test("a change open on a ticket in QA: the QA does not start, no replacement, no stop; it starts again once the change is withdrawn", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.replies.set("agent/T-2.1", replayedOut(1));
  await open(tickets, "T-2");
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual([r.qa, host.assigned], [[], []]);
  assert.ok(!host.calls.some((c) => c.startsWith("replace")), host.calls.join("\n"));
  assert.deepEqual(stops(host), []);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
  await close(tickets, "T-2");
  await turn({ tickets, host, cursor });
  assert.ok(host.calls.some((c) => c.startsWith("replace")) || host.assigned.length > 0, host.calls.join("\n"));
});

test("a QA under way when the change arrives finishes; its verdict advances nothing, whatever it says, and its executor is freed", async () => {
  for (const verdict of ["ok", "ko"] as const) {
    const { tickets, host, cursor } = await inQa(["a", "b"]);
    await open(tickets, "T-2");
    await turn({ tickets, host, cursor });
    assert.deepEqual(stops(host), [], "the running QA is not stopped");
    host.qaDone("a", verdict === "ok" ? { verdict: "ok", defects: [] } : { verdict: "ko", defects: [{ subtask: "T-2.1", text: "broken" }] });
    await turn({ tickets, host, cursor });
    const t = await tickets.getTicket({ id: "T-2" });
    assert.equal(t.status, "qa", verdict);
    // Ni correctif, ni revue, ni verdict gardé : la QA repart une fois le changement réglé.
    assert.equal((await tickets.listSubtasks({ ticket: "T-2" })).filter((s) => s.kind === "fix").length, 0, verdict);
    assert.equal(host.executors[0]!.mission, null, verdict);
    await close(tickets, "T-2");
    await turn({ tickets, host, cursor });
    assert.ok(host.assigned.some((x) => x.mission.kind === "qa" && x.mission.ticket === "T-2"), `${verdict}: the QA runs again`);
  }
});

for (const status of ["human-review", "pr-review"] as const) {
  test(`a change open on a ${status} ticket: its branches are not replaced, no examination starts, no mission is stopped`, async () => {
    const { tickets, host, cursor } = await finished(status);
    host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
    host.replies.set("agent/T-2.1", replayedOut(1));
    host.arrivedReply = { tip: "2".repeat(40) };
    await open(tickets, "T-2");
    await turn({ tickets, host, cursor });
    assert.ok(!host.calls.some((c) => c.startsWith("replace")), host.calls.join("\n"));
    assert.deepEqual([host.arrivedCalls, host.assigned, stops(host)], [[], [], []]);
    assert.equal((await tickets.getTicket({ id: "T-2" })).status, status);
    await close(tickets, "T-2");
    await turn({ tickets, host, cursor });
    // T-190 : un ticket livré en conflit n'est pas replacé seul : il attend le geste.
    if (status === "pr-review") assert.ok(!host.calls.some((c) => c.startsWith("replace")), host.calls.join("\n"));
    else assert.ok(host.calls.some((c) => c.startsWith("replace")) || host.arrivedCalls.length > 0 || host.assigned.length > 0, host.calls.join("\n"));
  });
}

test("the lost mission of a ticket with a change open is watched as before: it is launched again, not released", async () => {
  const { tickets, host } = await working();
  host.executors[0]!.session = "lost";
  await open(tickets, "T-2");
  await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(stops(host), []);
  assert.ok(host.assigned.some((x) => x.mission.subtask === "T-2.1"), "the mission goes on");
});
