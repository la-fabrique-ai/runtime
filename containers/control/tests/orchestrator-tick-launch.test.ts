import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import { ConnectorError } from "../../../shared/src/ticket/model.ts";
import type { Connector } from "../src/tickets/connector.ts";
import { HostError } from "../src/orchestrator/host-client.ts";
import type { SessionState } from "../../../shared/src/container-api/missions.ts";
import {
  clearWaits,
  PREPARE_FAILURES_ASIDE,
  PREPARE_ASIDE_MS,
  READ_REFUSALS_REPORTED,
  READ_REFUSAL_SKIP_TURNS,
} from "../src/orchestrator/tick.ts";
import { PROBABLY_A_READ } from "../../../shared/src/ticket/prepare-messages.ts";
import {
  FakeHost,
  finished,
  inQa,
  memCursor,
  setup,
  status,
  texts,
  turn,
} from "./orchestrator-tick-helpers.ts";

test("assign accepté mais réponse perdue : la sous-tâche repasse in-dev au tour suivant, son done est compté", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  host.loseReply = (m) => m.subtask === "T-2.1";
  const cursor = memCursor();
  const r1 = await turn({ tickets, host, cursor });
  assert.match(texts(r1)[0], /T-2\.1.*délai/);
  assert.equal(await status(tickets, "T-2.1"), "ready");
  host.loseReply = null;
  const r2 = await turn({ tickets, host, cursor });
  assert.deepEqual(r2.assigned, []);
  assert.equal(await status(tickets, "T-2.1"), "in-dev");
  // Même sans le tour de rattrapage, un done d'une sous-tâche ready tenue par l'émetteur compte.
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "ready" });
  host.finish("a");
  const r3 = await turn({ tickets, host, cursor });
  assert.deepEqual(r3.completed, ["T-2.1"]);
  assert.equal(await status(tickets, "T-2.1"), "done");
});

test("une reprise dont l'assign échoue n'est pas retentée dans le même tour", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  host.executors[1].session = "lost"; // b tient T-1.1
  host.failAssign = (m) => (m.subtask === "T-1.1" ? new HostError("refus") : null);
  host.calls = [];
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(r.recovered, []);
  assert.deepEqual(r.assigned, []);
  assert.equal(host.calls.filter((c) => c.startsWith("assign")).length, 1);
  // Point 5 (#190) : la reprise refusée ne libère pas b, qui tient toujours la
  // mission : la sous-tâche reste in-dev, à lui.
  assert.equal(await status(tickets, "T-1.1"), "in-dev");
  assert.equal(host.executors[1].mission?.subtask, "T-1.1");
  assert.ok(!host.calls.includes("release b"), host.calls.join(", "));
});

test("un exécuteur qui refuse tout assign ne bloque pas la distribution aux suivants", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  host.failAssign = (m, to) => (to === "a" ? new HostError(`refus ${m.subtask}`) : null);
  const r = await turn({ tickets, host, cursor: memCursor() });
  // a refuse T-2.1 ; T-1.1 va à b dans le même tour, a n'est pas retenté.
  assert.deepEqual(r.assigned, [{ subtask: "T-1.1", executor: "b" }]);
  assert.deepEqual(host.calls.filter((c) => c.startsWith("assign")), ["assign a T-2.1", "assign b T-1.1"]);
});

test("un seul exécuteur, un candidat prioritaire toujours refusé : le suivant part, et le refusé attend son délai sans repasser in-dev", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  host.failAssign = (m) => (m.ticket === "T-2" ? new HostError("unknown repository") : null);
  const cursor = memCursor();
  const refusals = new Map<string, number>();
  let t = 0;
  const now = () => t;
  const r1 = await turn({ tickets, host, cursor, refusals, now });
  // a refuse T-2.1, reste libre pour le tour : T-1.1 part sur a.
  assert.deepEqual(r1.assigned, [{ subtask: "T-1.1", executor: "a" }]);
  assert.equal(await status(tickets, "T-2.1"), "ready");
  // a finit T-1.1 ; au tour suivant, T-2.1 est encore dans son délai : rien ne
  // lui est tenté, elle ne repasse pas in-dev ; a prend la QA de T-1.
  host.finish("a");
  host.calls = [];
  t = 60_000;
  const r2 = await turn({ tickets, host, cursor, refusals, now });
  assert.deepEqual(r2.completed, ["T-1.1"]);
  assert.deepEqual(r2.assigned, []);
  assert.deepEqual(r2.qa, [{ ticket: "T-1", verdict: "started" }]);
  assert.ok(!host.calls.includes("assign a T-2.1"), host.calls.join("\n"));
  assert.equal(await status(tickets, "T-2.1"), "ready");
  // Le délai passé, et la QA de T-1 rendue à l'humain, elle est retentée.
  host.failAssign = null;
  await tickets.setTicketStatus({ id: "T-1", status: "human-review" });
  t = 6 * 60_000;
  const r3 = await turn({ tickets, host, cursor, refusals, now });
  assert.deepEqual(r3.assigned, [{ subtask: "T-2.1", executor: "a" }]);
});

test("un exécuteur qui refuse deux sous-tâches dans un tour en sort ; les autres continuent", async () => {
  const { tickets } = await setup();
  const t3 = await tickets.createTicket({ title: "t3", description: "d", priority: 3, repositories: [{ name: "web", base: "main" }] });
  await tickets.setTicketStatus({ id: t3.id, status: "dev" });
  await tickets.createSubtask({ ticket: t3.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });
  const host = new FakeHost(["a"]);
  host.failAssign = (m) => new HostError(`refus ${m.subtask}`);
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(r.assigned, []);
  assert.deepEqual(host.calls.filter((c) => c.startsWith("assign")), ["assign a T-2.1", "assign a T-1.1"]);
  assert.equal(await status(tickets, "T-3.1"), "ready");
});

test("une sous-tâche in-dev tenue par personne revient à ready et est redistribuée", async () => {
  const { tickets } = await setup();
  await tickets.setSubtaskStatus({ id: "T-1.1", status: "in-dev" });
  const host = new FakeHost(["a", "b"]);
  const r = await turn({ tickets, host, cursor: memCursor() });
  // T-1 est commencé (rang 3) : il passe avant le développement neuf de T-2 (rang 4).
  assert.deepEqual(r.assigned.map((x) => x.subtask), ["T-1.1", "T-2.1"]);
  assert.equal(await status(tickets, "T-1.1"), "in-dev");
});

test("une mission tenue dont la session est perdue est relancée en reprise sur le même exécuteur, sans être libérée d'abord (point 5)", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  host.executors[1].session = "lost"; // b tient T-1.1
  host.calls = [];
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(r.recovered, ["T-1.1"]);
  assert.deepEqual(r.assigned, []);
  assert.deepEqual(host.calls.filter((c) => c !== "status" && !c.startsWith("events")), ["assign b T-1.1"]);
  assert.match(host.assigned.at(-1)!.mission.instruction, /This mission resumes/);
});

test("assign qui lève : la sous-tâche revient à ready, un problème, l'autre ticket est distribué", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  host.failAssign = (m) => (m.ticket === "T-2" ? new HostError("unknown repository") : null);
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.equal(await status(tickets, "T-2.1"), "ready");
  assert.equal(texts(r).length, 1);
  assert.match(texts(r)[0], /T-2\.1.*unknown repository/);
  assert.deepEqual(r.assigned.map((x) => x.subtask), ["T-1.1"]);
});

test("la mission envoyée porte le spec.md de la base dans files.spec", async () => {
  const { tickets } = await setup();
  await tickets.writeMission({ ticket: "T-2", file: "spec", text: "# The spec\n" });
  const host = new FakeHost(["a"]);
  await turn({ tickets, host, cursor: memCursor() });
  const m = host.assigned[0].mission;
  assert.equal(m.subtask, "T-2.1");
  assert.deepEqual(m.files, { spec: "# The spec\n", answers: null, split: null });
  assert.ok(m.instruction.includes("/etc/forge/mission/spec.md"));
});

test("a sub-task handed out again after a request is launched as a resumed mission", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  host.ask("a", "Which limit?");
  await turn({ tickets, host, cursor });
  const [req] = await tickets.listRequests({ ticket: "T-2", open: true });
  await tickets.answerRequest({ ticket: "T-2", id: req.id, text: "50" });
  await turn({ tickets, host, cursor });
  const m = host.assigned.at(-1)!.mission;
  assert.equal(m.subtask, "T-2.1");
  assert.ok(m.instruction.includes("This mission resumes"), m.instruction);
});

test("tour : une QA prend l'exécuteur libre avant une sous-tâche prête d'un ticket plus prioritaire", async () => {
  const { tickets } = await setup();
  await tickets.setSubtaskStatus({ id: "T-1.1", status: "done" });
  await tickets.setTicketStatus({ id: "T-1", status: "qa" });
  const host = new FakeHost(["a"]);
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(texts(r), []);
  assert.deepEqual(r.qa, [{ ticket: "T-1", verdict: "started" }]);
  const [m] = host.assigned;
  assert.deepEqual([m.mission.kind, m.mission.subtask, m.mission.branch, m.mission.base], ["qa", "T-1.1", "agent/T-1.1", "origin/main"]);
  assert.match(m.mission.instruction, /^\[forge\] mission qa T-1\n/);
  assert.equal(await status(tickets, "T-2.1"), "ready");
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "qa");
});

test("tour : un ticket en qa dont une demande attend ne reçoit pas de QA", async () => {
  const { tickets, host, cursor } = await inQa();
  host.executors[0].mission = null;
  host.executors[0].session = "none";
  await tickets.openRequest({ ticket: "T-2", subtask: "T-2.2", text: "Which limit?" });
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(host.assigned.map((x) => x.mission.subtask), ["T-1.1"]);
  assert.deepEqual(r.qa, []);
});

// Plan c des briefs, tâche 1 : une sous-tâche annulée au milieu n'empêche pas la QA.
test("a ticket whose middle sub-task is cancelled and the others done goes to qa", async () => {
  const { tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  await tickets.createSubtask({ ticket: "T-2", repository: "web", position: 3, rank: 3, kind: "implementation", title: "A sub-task", text: "s3" });
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "done" });
  await tickets.setSubtaskStatus({ id: "T-2.2", status: "cancelled" });
  await tickets.setSubtaskStatus({ id: "T-2.3", status: "done" });
  const r = await turn({ tickets, host: new FakeHost([]), cursor: memCursor() });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa", texts(r).join("\n"));
});

// Plan c des briefs, tâche 4 : redécoupé, le ticket repart sur la dernière sous-tâche vivante d'en dessous.
test("once the brief-change request is answered, the next live sub-task is handed out on the branch of the last live one below", async () => {
  const { tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  await tickets.createSubtask({ ticket: "T-2", repository: "web", position: 3, rank: 3, kind: "implementation", title: "A sub-task", text: "s3" });
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "done" });
  await tickets.setSubtaskStatus({ id: "T-2.2", status: "cancelled" });
  const r = await tickets.openRequest({ ticket: "T-2", subtask: "T-2.3", text: "[forge brief] change 1\nshop/s.md\n" });
  await tickets.answerRequest({ ticket: "T-2", id: r.id, text: "Cancel T-2.2, keep T-2.3." });
  const host = new FakeHost(["a"]);
  await turn({ tickets, host, cursor: memCursor() });
  const m = host.assigned.at(-1)!.mission;
  assert.deepEqual([m.subtask, m.base], ["T-2.3", "agent/T-2.1"]);
});

// Plan c des briefs, tâche 5 : un ticket annulé libère son exécuteur ; son évènement ne fait rien.
test("a cancelled ticket: the next turn stops the mission of the executor that held its sub-task, hands it nothing; its done read afterwards changes nothing", async () => {
  const { tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  assert.equal(host.executors[0].mission?.subtask, "T-2.1");
  await tickets.setTicketStatus({ id: "T-2", status: "cancelled" });
  host.finish("a", { report: "a report" });
  await turn({ tickets, host, cursor });
  assert.ok(host.calls.includes("stop a cancelled"), host.calls.join("\n"));
  assert.ok(!host.calls.includes("release a"));
  assert.equal(host.assigned.length, 1, "nothing more handed out");
  assert.equal(await status(tickets, "T-2.1"), "in-dev", "the done of a cancelled ticket changes nothing");
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.length, 0);
  assert.equal(cursor.value, host.events_.length, "the event is consumed");
});

// #240, lot 3 : un passage par mission confiée, fermé par ce qui l'a finie.
const runsOf = async (tickets: Connector, ticket: string) =>
  (await tickets.listRuns({ ticket })).map((r) => [r.subtask, r.executor, r.kind, r.outcome]);

test("a run opens when the host accepts an assign, and closes done with the done event; a refused assign opens none", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  host.failAssign = (m) => (m.subtask === "T-1.1" ? new HostError("refus") : null);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  assert.deepEqual(await runsOf(tickets, "T-2"), [["T-2.1", "a", "dev", null]]);
  assert.deepEqual(await runsOf(tickets, "T-1"), []);
  host.finish("a", { report: "Did it." });
  await turn({ tickets, host, cursor });
  assert.deepEqual((await runsOf(tickets, "T-2"))[0], ["T-2.1", "a", "dev", "done"]);
  // The event replayed closes nothing more.
  cursor.value = 0;
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.listRuns({ ticket: "T-2" })).filter((r) => r.outcome === "done").length, 1);
});

test("a run closes asked when the developer hands its work back with a question", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  host.ask("a", "Which limit?");
  await turn({ tickets, host, cursor });
  assert.deepEqual(await runsOf(tickets, "T-2"), [["T-2.1", "a", "dev", "asked"]]);
});

test("a lost session taken back: its run closes released, and the new one opens", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  host.executors[1].session = "lost"; // b tient T-1.1
  await turn({ tickets, host, cursor });
  assert.deepEqual(await runsOf(tickets, "T-1"), [["T-1.1", "b", "dev", "released"], ["T-1.1", "b", "dev", null]]);
});

// Les passages fermés d'un tour sortent dans son compte rendu, pour le Studio (agent-runs.ts).
test("the runs a turn closes are in its report; one released for a lost session says so", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  assert.deepEqual((await turn({ tickets, host, cursor })).closedRuns, []);
  host.finish("a");
  const done = await turn({ tickets, host, cursor });
  assert.deepEqual(done.closedRuns.map(({ run, lost }) => [run.ticket, run.subtask, run.outcome, run.endedAt !== null, lost]),
    [["T-2", "T-2.1", "done", true, false]]);
  host.executors[1].session = "lost"; // b tient T-1.1
  const taken = await turn({ tickets, host, cursor });
  assert.deepEqual(taken.closedRuns.map(({ run, lost }) => [run.subtask, run.executor, run.outcome, lost]), [["T-1.1", "b", "released", true]]);
});

test("a QA run: opened with the QA on the top of the stack, closed done with its verdict", async () => {
  const { tickets } = await setup();
  for (const id of ["T-2.1", "T-2.2"]) await tickets.setSubtaskStatus({ id, status: "done" });
  await tickets.setTicketStatus({ id: "T-2", status: "qa" });
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  assert.deepEqual(await runsOf(tickets, "T-2"), [["T-2.2", "a", "qa", null]]);
  host.qaDone("a", { verdict: "ok", defects: [] });
  await turn({ tickets, host, cursor });
  assert.deepEqual(await runsOf(tickets, "T-2"), [["T-2.2", "a", "qa", "done"]]);
});

test("a run that cannot be recorded is a problem, never a mission held back", async () => {
  const { tickets } = await setup();
  const broken: Connector = { ...tickets, openRun: async () => { throw new ConnectorError("runs are read-only"); } };
  const host = new FakeHost(["a"]);
  const r = await turn({ tickets: broken, host, cursor: memCursor() });
  assert.deepEqual(r.assigned, [{ subtask: "T-2.1", executor: "a" }]);
  assert.ok(texts(r).some((t) => t.startsWith("T-2: T-2.1: run not recorded: runs are read-only")), texts(r).join("\n"));
});

// Relecture de la PR A : un passage ne reste pas ouvert après une libération que
// l'orchestrateur n'a pas faite, et une mission dont la réponse s'est perdue en a un.
test("a sub-task in-dev that nobody holds any more (released by the human): its open run closes released", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  host.executors[0].mission = null; // forge team release a, without the orchestrator
  host.executors[0].session = "idle";
  const host2 = new FakeHost([]); // nobody to hand it to again
  host2.executors = [];
  await turn({ tickets, host: host2, cursor });
  assert.deepEqual(await runsOf(tickets, "T-2"), [["T-2.1", "a", "dev", "released"]]);
});

test("a new run for an executor first closes the one it left open on the ticket, released; a done closes only its sub-task's", async () => {
  const { tickets } = await setup();
  await tickets.openRun({ ticket: "T-2", subtask: "T-2.1", executor: "a", kind: "dev" }); // left open
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  assert.deepEqual(await runsOf(tickets, "T-2"), [["T-2.1", "a", "dev", "released"], ["T-2.1", "a", "dev", null]]);
});

test("an assign whose reply was lost gets its run when the next turn finds the sub-task held", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  host.loseReply = (m) => m.subtask === "T-2.1";
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  host.loseReply = null;
  assert.deepEqual(await runsOf(tickets, "T-2"), []);
  await turn({ tickets, host, cursor });
  assert.deepEqual(await runsOf(tickets, "T-2"), [["T-2.1", "a", "dev", null]]);
});

test("an assign whose reply never came may have been accepted: its executor is not offered to the next candidate in the same turn (#190)", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  host.loseReply = (m) => m.subtask === "T-2.1";
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(host.calls.filter((c) => c.startsWith("assign")), ["assign a T-2.1"]);
  assert.deepEqual(r.assigned, []);
});

test("a QA assign whose reply never came: its executor is not offered the next dev candidate in the same turn (#190)", async () => {
  const { tickets, host, cursor } = await inQa();
  host.executors[0].mission = null;
  host.executors[0].session = "idle";
  host.loseReply = (m) => m.kind === "qa";
  await turn({ tickets, host, cursor });
  assert.deepEqual(host.calls.filter((c) => c.startsWith("assign")), ["assign a T-2.2"]);
});

test("a resumed assign whose reply never came, after a release: the executor is not offered anything else in the same turn (#190)", async () => {
  const { tickets } = await setup();
  const t3 = await tickets.createTicket({ title: "t3", description: "d", priority: 3, repositories: [{ name: "web", base: "main" }] });
  await tickets.setTicketStatus({ id: t3.id, status: "dev" });
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  await tickets.createSubtask({ ticket: t3.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });
  // b tient T-1.1 sur une autre base : la reprise libère d'abord.
  host.executors[1].mission = { ...host.executors[1].mission!, base: "origin/other" };
  host.executors[1].session = "lost";
  host.loseReply = (m) => m.subtask === "T-1.1";
  host.calls = [];
  await turn({ tickets, host, cursor });
  assert.deepEqual(host.calls.filter((c) => c.startsWith("assign")), ["assign b T-1.1"]);
});

// Relecture de la #245, point 1 : une sous-tâche n'a qu'une mission à la fois.
test("a QA released by the human and taken again by another executor: the first run closes released", async () => {
  const { tickets } = await setup();
  for (const id of ["T-2.1", "T-2.2"]) await tickets.setSubtaskStatus({ id, status: "done" });
  await tickets.setTicketStatus({ id: "T-2", status: "qa" });
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  const cursor = memCursor();
  await turn({ tickets, host: new FakeHost(["a"]), cursor });
  // forge team release a, without the orchestrator; the QA goes to b.
  await turn({ tickets, host: new FakeHost(["b"]), cursor });
  assert.deepEqual(await runsOf(tickets, "T-2"), [["T-2.2", "a", "qa", "released"], ["T-2.2", "b", "qa", null]]);
});

test("point 12 (#190): three restarts of the same sub-task, then none: the mission stays held, a problem agent-crashing; Retry what is stuck starts again", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  const restarts = new Map<string, number>();
  await turn({ tickets, host, cursor, restarts });
  for (let i = 0; i < 3; i++) {
    host.executors[1].session = "lost"; // b tient T-1.1
    assert.deepEqual((await turn({ tickets, host, cursor, restarts })).recovered, ["T-1.1"], `restart ${i + 1}`);
  }
  host.executors[1].session = "lost";
  host.calls = [];
  const r = await turn({ tickets, host, cursor, restarts });
  assert.deepEqual(r.recovered, []);
  assert.deepEqual(host.calls.filter((c) => c.startsWith("assign") || c.startsWith("release")), []);
  assert.equal(host.executors[1].mission?.subtask, "T-1.1");
  const p = r.problems.find((x) => x.code === "agent-crashing");
  assert.deepEqual([p?.ticket, p?.subtask], ["T-1", "T-1.1"], JSON.stringify(r.problems));
  // ticket.retry T-1 : le compte repart de zéro, la reprise revient.
  assert.ok(clearWaits(new Map(), new Map(), "T-1", restarts) >= 1);
  assert.deepEqual((await turn({ tickets, host, cursor, restarts })).recovered, ["T-1.1"]);
});

test("point 13 (#190): a sub-task whose rank comes before the one below it in the stack is a ticket-invalid problem, and nothing is assigned", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-tick-"));
  const tickets = openMarkdownBase(dir);
  const t = await tickets.createTicket({ title: "t", description: "d", priority: 1, repositories: [{ name: "web", base: "main" }] });
  await tickets.setTicketStatus({ id: t.id, status: "dev" });
  await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 2, kind: "implementation", title: "Below", text: "s1" });
  await tickets.createSubtask({ ticket: t.id, repository: "web", position: 2, rank: 1, kind: "implementation", title: "Above", text: "s2" });
  const host = new FakeHost(["a"]);
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(host.assigned, []);
  const p = r.problems.find((x) => x.code === "ticket-invalid");
  assert.match(p?.text ?? "", /T-1: T-1\.2 .*T-1\.1.* not done/, JSON.stringify(r.problems));
});

test("a resume the host keeps refusing stays a refusal: it opens no run, never counts as a crash (#190, points 5 and 12)", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  const restarts = new Map<string, number>();
  await turn({ tickets, host, cursor, restarts });
  const before = (await runsOf(tickets, "T-1")).length;
  host.failAssign = (m) => (m.subtask === "T-1.1" ? new HostError("the clone diverged") : null);
  for (let i = 0; i < 5; i++) {
    host.executors[1].session = "lost";
    const r = await turn({ tickets, host, cursor, restarts });
    assert.deepEqual(r.problems.map((p) => p.code).filter((c) => c !== "notice"), ["mission-refused"], `turn ${i + 1}`);
  }
  assert.equal((await runsOf(tickets, "T-1")).length, before);
  assert.equal(await status(tickets, "T-1.1"), "in-dev");
  assert.equal(restarts.get("T-1.1"), undefined);
});

test("squad paused in Le Studio: a new ticket waits, a started one goes on; resumed, the new one starts", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  // T-2 started: its first sub-task given to a, then done; a second executor comes.
  await turn({ tickets, host, cursor });
  host.finish("a"); // T-2.1
  host.executors.push({ name: "b", mission: null, session: "none" as SessionState });
  let paused = true;
  const r = await turn({ tickets, host, cursor, paused: () => paused });
  assert.deepEqual(r.assigned, [{ subtask: "T-2.2", executor: "a" }]);
  assert.ok(r.problems.some((p) => p.ticket === "T-1" && /squad is paused/.test(p.text)), texts(r).join("\n"));
  assert.equal(await status(tickets, "T-1.1"), "ready");
  paused = false;
  const r2 = await turn({ tickets, host, cursor, paused: () => paused });
  assert.deepEqual(r2.assigned, [{ subtask: "T-1.1", executor: "b" }]);
});

// --------------------------------------------------------------- la préparation d'un clone qui échoue (T-44)

const PREPARE = (to: string) => new HostError(`${to}: cannot prepare the clone of web: a git is still running in ${to} (git): nothing is touched; wait for it to end, then retry`);

test("la préparation échoue sur a : la mission part sur b dans le même tour, et le problème est celui de a, pas de chaque ticket", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  host.failAssign = (_m, to) => (to === "a" ? PREPARE("a") : null);
  const r = await turn({ tickets, host, cursor: memCursor(), prep: new Map(), refusals: new Map() });
  assert.deepEqual(r.assigned, [{ subtask: "T-2.1", executor: "b" }]);
  assert.deepEqual(r.problems.map((p) => [p.code, p.ticket]), [["executor-failing", null]]);
  assert.match(r.problems[0]!.text, /^a: preparing its clone failed .*the mission goes to another executor/);
  assert.equal(await status(tickets, "T-2.1"), "in-dev");
});

test("trois préparations de suite en échec : a est mis de côté et signalé, sans délai de refus pour les tickets ; le délai passé, un essai", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  let fail = true;
  host.failAssign = () => (fail ? PREPARE("a") : null);
  const prep = new Map();
  const refusals = new Map<string, number>();
  let t = 0;
  const now = () => t;
  const cursor = memCursor();
  const tryA = async () => {
    host.calls = [];
    const r = await turn({ tickets, host, cursor, prep, refusals, now });
    t += 1000;
    return { r, assigns: host.calls.filter((c) => c.startsWith("assign a")).length };
  };
  for (let i = 1; i <= PREPARE_FAILURES_ASIDE; i++) assert.equal((await tryA()).assigns, 1, `tour ${i}`);
  assert.equal(refusals.size, 0, "un échec de préparation n'est pas un refus du ticket");
  // Mis de côté : a n'est plus essayé, un seul problème par tour, le sien, pas un par ticket.
  const aside = await tryA();
  assert.equal(aside.assigns, 0);
  const mine = aside.r.problems.filter((p) => p.code === "executor-failing");
  assert.equal(mine.length, 1);
  assert.equal(aside.r.problems.length, 1);
  assert.match(mine[0]!.text, /^a: set aside, preparing its clone failed for 3 missions in a row/);
  // Son délai passé : un seul essai, et un échec le remet de côté tout de suite.
  t += PREPARE_ASIDE_MS;
  assert.equal((await tryA()).assigns, 1);
  assert.equal((await tryA()).assigns, 0);
  // Réparé : l'essai suivant réussit et lève la mise de côté.
  fail = false;
  t += PREPARE_ASIDE_MS;
  assert.equal((await tryA()).assigns, 1);
  assert.equal(prep.has("a"), false);
});

// T-58.2 / T-58.7 : un refus « sans doute une lecture de forge » est un échec de préparation sans le compte :
// la mission va à l'exécuteur suivant dans le même tour, aucune entrée dans `refusals`, aucun `retryAt`, rien de côté.
const READ_REFUSAL = (to: string) => new HostError(`${to}: cannot prepare the clone of web: ${PROBABLY_A_READ}: a git (git) started less than 10 s ago keeps running in ${to}`);

test("règle 3 : une sous-tâche refusée en lecture par a passe à b dans le même tour ; une seule Map refusals gardée, aucun délai posé", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  host.failAssign = (_m, to) => (to === "a" ? READ_REFUSAL("a") : null);
  const prep = new Map();
  const refusals = new Map<string, number>();
  const r = await turn({ tickets, host, cursor: memCursor(), prep, refusals });
  assert.deepEqual(r.assigned, [{ subtask: "T-2.1", executor: "b" }]);
  assert.equal(refusals.size, 0);
  assert.equal(r.problems.some((p) => p.retryAt !== null), false);
  assert.equal(await status(tickets, "T-2.1"), "in-dev");
});

test("règle 3 : deux exécuteurs refusés en lecture : aucun délai, la sous-tâche est reprise au tour suivant, sans compte", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  let busy = true;
  host.failAssign = (_m, to) => (busy ? READ_REFUSAL(to) : null);
  const prep = new Map();
  const refusals = new Map<string, number>();
  const cursor = memCursor();
  const r1 = await turn({ tickets, host, cursor, prep, refusals });
  assert.deepEqual(r1.assigned, []);
  assert.equal(refusals.size, 0);
  assert.equal(r1.problems.some((p) => p.retryAt !== null), false);
  assert.equal(await status(tickets, "T-2.1"), "ready");
  busy = false;
  const r2 = await turn({ tickets, host, cursor, prep, refusals });
  assert.ok(r2.assigned.some((x) => x.subtask === "T-2.1"));
  assert.equal(prep.has("a"), false);
});

test("règle 3, la QA : refusée en lecture par a, elle part sur b dans le même tour, sans délai dans refusals", async () => {
  const { tickets, cursor } = await finished("qa");
  const host = new FakeHost(["a", "b"]);
  host.failAssign = (m, to) => (m.kind === "qa" && to === "a" ? READ_REFUSAL("a") : null);
  const refusals = new Map<string, number>();
  const r = await turn({ tickets, host, cursor, prep: new Map(), refusals });
  assert.equal(host.assigned.at(-1)?.to, "b");
  assert.equal(host.assigned.at(-1)?.mission.kind, "qa");
  assert.equal(refusals.size, 0);
  assert.equal(r.problems.some((p) => p.retryAt !== null), false);
});

test("règle 3, la QA : refusée en lecture par tous, aucun délai, reprise au tour suivant", async () => {
  const { tickets, cursor } = await finished("qa");
  const host = new FakeHost(["a"]);
  let busy = true;
  host.failAssign = (m, to) => (busy && m.kind === "qa" ? READ_REFUSAL(to) : null);
  const refusals = new Map<string, number>();
  const prep = new Map();
  await turn({ tickets, host, cursor, prep, refusals });
  assert.equal(refusals.size, 0);
  busy = false;
  await turn({ tickets, host, cursor, prep, refusals });
  assert.equal(host.assigned.at(-1)?.mission.kind, "qa");
});

test("règle 3 : des refus de lecture de suite sur un même exécuteur : jamais mis de côté, une ligne dès READ_REFUSALS_REPORTED, effacée par une réussite", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  let busy = true;
  host.failAssign = () => (busy ? READ_REFUSAL("a") : null);
  const prep = new Map();
  const cursor = memCursor();
  const lines = async () => {
    host.calls = [];
    const r = await turn({ tickets, host, cursor, prep, refusals: new Map() });
    return r.problems.filter((p) => p.code === "executor-failing");
  };
  for (let i = 1; i < READ_REFUSALS_REPORTED; i++) assert.equal((await lines()).length, 0, `refus ${i}`);
  const l = await lines();
  assert.equal(l.length, 1);
  assert.match(l[0]!.text, /^a: \d+ preparations in a row were cut by a young git/);
  assert.doesNotMatch(l[0]!.text, /^a: set aside/);
  assert.equal(prep.get("a").until, null);
  // Sauté pendant READ_REFUSAL_SKIP_TURNS tours, puis une réussite le libère.
  for (let i = 0; i < READ_REFUSAL_SKIP_TURNS; i++) await lines();
  busy = false;
  await lines();
  assert.equal(prep.has("a"), false);
});

test("règle 3 : READ_REFUSALS_REPORTED refus de suite, READ_REFUSAL_SKIP_TURNS tours sautés sans assign, puis un nouvel essai", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  host.failAssign = () => READ_REFUSAL("a");
  const prep = new Map();
  const cursor = memCursor();
  const run = async () => {
    host.calls = [];
    const r = await turn({ tickets, host, cursor, prep, refusals: new Map() });
    return { tried: host.calls.filter((c) => c.startsWith("assign a")).length, lines: r.problems.filter((p) => p.code === "executor-failing") };
  };
  for (let i = 0; i < READ_REFUSALS_REPORTED; i++) assert.equal((await run()).tried, 1, `refus ${i + 1}`);
  for (let i = 0; i < READ_REFUSAL_SKIP_TURNS; i++) {
    const r = await run();
    assert.equal(r.tried, 0, `tour sauté ${i + 1}`);
    assert.equal(r.lines.length, 1, `la ligne reste au tour sauté ${i + 1}`);
    assert.match(r.lines[0]!.text, /skipped for \d+ more turns/);
  }
  const retry = await run();
  assert.equal(retry.tried, 1, "un nouvel essai");
  assert.equal((await run()).tried, 0, "refusé encore : sauté de nouveau");
});

test("règle 3 : la ligne des refus de lecture s'efface quand l'exécuteur n'est pas essayé ou tient une mission, et ne revient qu'avec de nouveaux refus", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  host.failAssign = () => READ_REFUSAL("a");
  const prep = new Map();
  const cursor = memCursor();
  const turnLines = async () => (await turn({ tickets, host, cursor, prep, refusals: new Map() })).problems.filter((p) => p.code === "executor-failing");
  for (let i = 0; i < READ_REFUSALS_REPORTED; i++) await turnLines();
  assert.equal(prep.get("a").reads, READ_REFUSALS_REPORTED);
  // « a » tient une mission : aucune tentative sur lui ; la ligne ne reste pas et le compte s'efface.
  host.executors[0]!.mission = { ticket: "T-9", subtask: "T-9.1", kind: "dev", repository: "web", branch: "agent/T-9.1", base: "origin/main" } as never;
  host.executors[0]!.session = "working";
  assert.equal((await turnLines()).length, 0);
  assert.equal(prep.has("a"), false);
  // Il se libère : la suite repart de zéro, la ligne n'attend pas moins de READ_REFUSALS_REPORTED nouveaux refus.
  host.executors[0]!.mission = null;
  host.executors[0]!.session = "none";
  for (let i = 1; i < READ_REFUSALS_REPORTED; i++) assert.equal((await turnLines()).length, 0, `refus ${i}`);
  assert.equal((await turnLines()).length, 1);
});

test("un refus qui ne tient pas au clone (pas la phrase de préparation) n'est jamais compté contre l'exécuteur", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  host.failAssign = () => new HostError("a: /workspace/web has 1 uncommitted change: commit or discard them");
  const prep = new Map();
  for (let i = 0; i < PREPARE_FAILURES_ASIDE + 1; i++) await turn({ tickets, host, cursor: memCursor(), prep, refusals: new Map() });
  assert.equal(prep.size, 0);
});

test("l'hôte dit les verrous levés : une note dans le ticket, sur la sous-tâche", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  host.cleared = [".git/index.lock"];
  await turn({ tickets, host, cursor: memCursor() });
  const { comments } = await tickets.listComments({ ticket: "T-2" });
  assert.ok(comments.some((c) => c.text.startsWith("[forge host] a: removed an orphan git lock") && c.text.includes(".git/index.lock")), JSON.stringify(comments));
});
