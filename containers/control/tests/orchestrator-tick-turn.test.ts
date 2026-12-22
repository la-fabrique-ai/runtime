import { askedByLive } from "../src/orchestrator/rule.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import { HostError } from "../src/orchestrator/host-client.ts";
import {
  fileCursor,
  type Problem,
  clearWaits,
} from "../src/orchestrator/tick.ts";
import {
  FakeHost,
  inQa,
  memCursor,
  setup,
  status,
  stuck,
  texts,
  turn,
} from "./orchestrator-tick-helpers.ts";

test("deux tickets, deux exécuteurs libres : deux missions dans l'ordre de priorité", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["b", "a"]);
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(texts(r), []);
  assert.deepEqual(r.assigned, [{ subtask: "T-2.1", executor: "a" }, { subtask: "T-1.1", executor: "b" }]);
  assert.deepEqual(host.assigned.map((x) => [x.mission.base, x.mission.branch, x.mission.repository]), [
    ["origin/main", "agent/T-2.1", "web"],
    ["origin/main", "agent/T-1.1", "web"],
  ]);
  assert.equal(await status(tickets, "T-2.1"), "in-dev");
  assert.equal(await status(tickets, "T-1.1"), "in-dev");
});

test("un journal reparti de zéro (last < curseur) : curseur remis à 0 et relu dans le même tour", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  host.finish("a"); // T-2.1, id 1 dans le nouveau journal
  cursor.value = 7; // le curseur de l'ancien journal
  host.calls = [];
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(host.calls.filter((c) => c.startsWith("events")), ["events 7", "events 0"]);
  assert.deepEqual(r.completed, ["T-2.1"]);
  assert.equal(cursor.value, 1);
});

test("une erreur hors domaine est préfixée internal:", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  host.failStatus = new TypeError("boum");
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(r.problems.map((p) => p.code), ["internal"]);
});

test("events qui lève : le tour s'arrête sur un problème, sans écrire dans la base", async () => {
  const { dir, tickets } = await setup();
  const before = readFileSync(join(dir, "T-1", "subtasks", "1.md"), "utf8");
  const host = new FakeHost(["a"]);
  host.failEvents = true;
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.equal(texts(r).length, 1);
  assert.match(texts(r)[0], /connexion refusée/);
  assert.deepEqual(host.calls, ["events 0"]);
  assert.equal(readFileSync(join(dir, "T-1", "subtasks", "1.md"), "utf8"), before);
});

test("un fichier de sous-tâche illisible dans T-1 : T-2 est distribué, une ligne de problème pour T-1", async () => {
  const { dir, tickets } = await setup();
  writeFileSync(join(dir, "T-1", "subtasks", "2.md"), "pas un en-tête\n\nx");
  const host = new FakeHost(["a", "b"]);
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(r.assigned.map((x) => x.subtask), ["T-2.1"]);
  assert.equal(texts(r).length, 1);
  assert.match(texts(r)[0], /^T-1: /);
});

test("un ticket illisible est signalé, pas ignoré en silence", async () => {
  const { dir, tickets } = await setup();
  mkdirSync(join(dir, "T-9"));
  writeFileSync(join(dir, "T-9", "ticket.md"), "status: dev\n\nx");
  const r = await turn({ tickets, host: new FakeHost(["a", "b"]), cursor: memCursor() });
  assert.deepEqual(r.assigned.map((x) => x.subtask), ["T-2.1", "T-1.1"]);
  assert.equal(texts(r).length, 1);
  assert.match(texts(r)[0], /^T-9: /);
});

test("fileCursor : absent ou illisible vaut 0, écrit puis relu, avec les ids vus au-delà", () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-cursor-"));
  const path = join(dir, "cursor");
  const c = fileCursor(path);
  assert.deepEqual(c.read(), { after: 0, seen: [] });
  c.write({ after: 42, seen: [] });
  assert.deepEqual(fileCursor(path).read(), { after: 42, seen: [] });
  c.write({ after: 42, seen: [44, 45] });
  assert.equal(readFileSync(path, "utf8"), "42 44,45\n");
  assert.deepEqual(fileCursor(path).read(), { after: 42, seen: [44, 45] });
  writeFileSync(path, "abc");
  assert.deepEqual(c.read(), { after: 0, seen: [] });
});

test("fileCursor : un rename en échec ne laisse pas de temporaire", () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-cursor-"));
  const path = join(dir, "cursor");
  mkdirSync(path); // un dossier non vide à la place du fichier : le rename échoue
  writeFileSync(join(path, "x"), "");
  assert.throws(() => fileCursor(path).write({ after: 3, seen: [] }));
  assert.deepEqual(readdirSync(dir), ["cursor"]);
});

// T-48.12 : la question ouverte d'une sous-tâche annulée ne retient plus le ticket.
test("an open question of a cancelled sub-task does not hold the ticket: the next sub-task is handed out", async () => {
  const { tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  await tickets.openRequest({ ticket: "T-2", subtask: "T-2.1", text: "Is this still needed?" });
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "cancelled" });
  const host = new FakeHost(["a"]);
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.equal(host.assigned.at(-1)?.mission.subtask, "T-2.2", texts(r).join("\n"));
});

// T-48.17 : une demande de l'orchestrateur ne part pas avec la sous-tâche qui la porte.
test("a changed-brief request on a cancelled sub-task still holds the ticket and stays readable", async () => {
  const { tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  const r0 = await tickets.openRequest({ ticket: "T-2", subtask: "T-2.1", text: "[forge brief] change 1\nbrief.md\nRead it\n" });
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "cancelled" });
  const host = new FakeHost(["a"]);
  await turn({ tickets, host, cursor: memCursor() });
  assert.equal(host.assigned.length, 0, "the next sub-task is not handed out");
  assert.equal((await tickets.listRequests({ ticket: "T-2", open: true })).some((r) => r.id === r0.id), true);
  assert.equal(askedByLive(await tickets.listSubtasks({ ticket: "T-2" }), await tickets.listRequests({ ticket: "T-2", open: true })).length, 1);
});

test("a [forge wait] cancelled request on a cancelled sub-task still holds the ticket", async () => {
  const { tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  await tickets.openRequest({ ticket: "T-2", subtask: "T-2.1", context: "T-9 is cancelled", text: "[forge wait] cancelled T-9\nDecide.\n" });
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "cancelled" });
  const host = new FakeHost(["a"]);
  await turn({ tickets, host, cursor: memCursor() });
  assert.equal(host.assigned.length, 0, "the next sub-task is not handed out");
  assert.equal(askedByLive(await tickets.listSubtasks({ ticket: "T-2" }), await tickets.listRequests({ ticket: "T-2", open: true })).length, 1);
});

test("a live fix of a cancelled sub-task goes with it: no rule error, the ticket goes on", async () => {
  const { tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  await tickets.createSubtask({ ticket: "T-2", repository: "web", position: 1, rank: 0, kind: "fix", title: "A fix", text: "f", fixes: "T-2.1" });
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "cancelled" });
  const host = new FakeHost(["a"]);
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.equal(host.assigned.at(-1)?.mission.subtask, "T-2.2", texts(r).join("\n"));
});

// Plan c des briefs, tâche 3 : une demande de brief changé arrête le ticket ;
// répondue, la sous-tâche part en mission neuve, la réponse parmi les questions répondues.
test("a ticket with an open brief-change request gets no mission; answered, its sub-task is a new mission with the answer", async () => {
  const { tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  const r = await tickets.openRequest({ ticket: "T-2", subtask: "T-2.1", text: "[forge brief] change 1\nshop/s1.md\n" });
  const host = new FakeHost(["a"]);
  await turn({ tickets, host, cursor: memCursor() });
  assert.equal(host.assigned.length, 0);
  await tickets.answerRequest({ ticket: "T-2", id: r.id, text: "No impact: a typo." });
  await turn({ tickets, host, cursor: memCursor() });
  const m = host.assigned.at(-1)!.mission;
  assert.equal(m.subtask, "T-2.1");
  assert.ok(!m.instruction.includes("This mission resumes"), m.instruction);
  assert.ok(m.instruction.includes("No impact: a typo."), m.instruction);
});

// Le marqueur du verdict garde ce que la QA a lancé : l'humain le lit dans le ticket.
test("the verdict marker carries what the QA ran", async () => {
  const { tickets, host, cursor } = await inQa();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  host.qaDone("a", { verdict: "ok", defects: [], ran: ["npm start, then the list page in Chrome", "curl /api/list: 200"] });
  await turn({ tickets, host, cursor });
  const marker = (await tickets.listComments({ ticket: "T-2" })).comments.find((c) => c.author === "orchestrator")!.text;
  assert.ok(marker.startsWith("[forge qa] ok event 1: to human review\nSub-tasks done when decided: 2.\n"), marker);
  assert.ok(marker.includes("\nRan:\n- npm start, then the list page in Chrome\n- curl /api/list: 200\n"), marker);
});

// Première installation, plan 1, tâche 3 : un ticket bloqué dit pourquoi, et « Retry what is stuck » réessaie tout de suite.
test("un assign refusé est un problème du ticket et de la sous-tâche, avec sa prochaine tentative, redit tant qu'il attend ; clearWaits l'oublie", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  host.failAssign = (m) => (m.ticket === "T-2" ? new HostError("web has no branch main: push it, then run forge sync from your machine") : null);
  host.refreshReply = { refreshed: [], failed: [{ repository: "web", error: "Permission denied (publickey)" }] };
  const cursor = memCursor();
  const refusals = new Map<string, number>();
  const why = new Map<string, Problem>();
  let t = Date.parse("2026-11-30T10:00:00Z");
  const now = () => t;
  const r1 = await turn({ tickets, host, cursor, refusals, why, now });
  const stuck = r1.problems.find((p) => p.subtask === "T-2.1")!;
  assert.deepEqual([stuck.ticket, stuck.retryAt], ["T-2", "2026-11-30T10:05:00.000Z"]);
  assert.match(stuck.text, /^T-2: assign T-2\.1 to a: .*no branch main/);
  assert.deepEqual(r1.problems.find((p) => p.text.startsWith("web: refresh"))?.ticket, null);
  // Un tour plus tard, toujours dans son délai : le problème est redit, avec la même prochaine tentative.
  host.refreshReply = { refreshed: [], failed: [] };
  t += 60_000;
  const r2 = await turn({ tickets, host, cursor, refusals, why, now });
  assert.deepEqual(r2.problems.filter((p) => p.ticket === "T-2").map((p) => p.retryAt), ["2026-11-30T10:05:00.000Z"]);
  // ticket.retry : l'attente est oubliée, le tour suivant retente aussitôt.
  assert.equal(clearWaits(refusals, why, "T-2"), 1);
  assert.equal(clearWaits(refusals, why, "T-2"), 0);
  host.failAssign = null;
  host.finish("a");
  t += 1_000;
  const r3 = await turn({ tickets, host, cursor, refusals, why, now });
  assert.ok(r3.assigned.some((a) => a.subtask === "T-2.1") || host.calls.includes("assign a T-2.1"), host.calls.join("\n"));
  assert.ok(!r3.problems.some((p) => p.ticket === "T-2" && p.retryAt !== null));
});

// #240, lot 3 : chaque problème a le code de ce que l'humain doit faire.
test("each problem gets the code of what the human must do: a base branch missing, another refusal, a refresh", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  host.failAssign = (m) => (m.ticket === "T-2" ? new HostError("hôte, assign : web has no branch main: push it, then run forge sync from your machine")
    : new HostError("hôte, assign : agent-executor-1 is busy"));
  host.refreshReply = { refreshed: [], failed: [{ repository: "web", error: "Permission denied (publickey)" }] };
  const r = await turn({ tickets, host, cursor: memCursor() });
  const code = (start: string) => r.problems.find((p) => p.text.startsWith(start))?.code;
  assert.equal(code("T-2: assign T-2.1"), "branch-missing");
  assert.equal(code("T-1: assign T-1.1"), "mission-refused");
  assert.equal(code("web: refresh"), "repository-refresh");
});

// Relecture de la PR 226, point 5 : un refus n'est redit que tant que sa mission est encore à faire.
test("un refus n'est plus redit une fois son ticket annulé, et son attente est oubliée", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  host.failAssign = (m) => (m.ticket === "T-2" ? new HostError("refused") : null);
  const cursor = memCursor();
  const refusals = new Map<string, number>();
  const why = new Map<string, Problem>();
  let t = Date.parse("2026-12-01T10:00:00Z");
  const now = () => t;
  const r1 = await turn({ tickets, host, cursor, refusals, why, now });
  assert.ok(r1.problems.some((p) => p.subtask === "T-2.1"));
  await tickets.setTicketStatus({ id: "T-2", status: "cancelled" });
  t += 60_000;
  const r2 = await turn({ tickets, host, cursor, refusals, why, now });
  assert.deepEqual(r2.problems.filter((p) => p.ticket === "T-2"), []);
  assert.ok(!refusals.has("T-2.1") && !why.has("T-2.1"));
});

// L'ordre de distribution (T-15) : priorité 1 à 4, puis 0, puis le numéro ;
// à égalité, un ticket déjà revu avant un jamais revu ; la QA avant une
// sous-tâche neuve ; une mission tenue n'est jamais retirée.
async function ticketIn(tickets: Connector, priority: 0 | 1 | 2 | 3 | 4, status: "dev" | "qa" = "dev"): Promise<string> {
  const t = await tickets.createTicket({ title: `p${priority}`, description: "d", priority, repositories: [{ name: "web", base: "main" }] });
  await tickets.setTicketStatus({ id: t.id, status: "dev" });
  const s = await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });
  if (status === "qa") {
    await tickets.setSubtaskStatus({ id: s.id, status: "done" });
    await tickets.setTicketStatus({ id: t.id, status: "qa" });
  }
  return s.id;
}

const reviewedBefore = (tickets: Connector, ticket: string) =>
  tickets.addComment({ ticket, author: "orchestrator", kind: "note", subtask: null, text: "[forge qa] ok event 1: to human review\nSub-tasks done when decided: 1.\n" });

const firstAssigned = async (tickets: Connector, host: FakeHost) => (await turn({ tickets, host, cursor: memCursor() })).assigned;

test("ordre : 1 à 4 d'abord, puis 0, puis le numéro", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-prio-"));
  const tickets = openMarkdownBase(dir);
  const zero = await ticketIn(tickets, 0);
  const four = await ticketIn(tickets, 4);
  const two = await ticketIn(tickets, 2);
  const two2 = await ticketIn(tickets, 2);
  const host = new FakeHost(["a", "b", "c", "d"]);
  assert.deepEqual((await firstAssigned(tickets, host)).map((x) => x.subtask), [two, two2, four, zero]);
});

test("ordre : à priorité égale, un ticket renvoyé de la revue passe avant un jamais revu, même de numéro plus grand", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-prio-"));
  const tickets = openMarkdownBase(dir);
  const never = await ticketIn(tickets, 2);
  const back = await ticketIn(tickets, 2);
  await reviewedBefore(tickets, back.split(".")[0]);
  const host = new FakeHost(["a", "b"]);
  assert.deepEqual((await firstAssigned(tickets, host)).map((x) => x.subtask), [back, never]);
});

test("ordre : un ticket revu ne passe pas devant une priorité plus haute", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-prio-"));
  const tickets = openMarkdownBase(dir);
  const back = await ticketIn(tickets, 3);
  await reviewedBefore(tickets, back.split(".")[0]);
  const urgent = await ticketIn(tickets, 1);
  const host = new FakeHost(["a"]);
  assert.deepEqual((await firstAssigned(tickets, host)).map((x) => x.subtask), [urgent]);
});

test("ordre : la QA d'un ticket peu prioritaire passe avant la sous-tâche neuve d'un ticket prioritaire", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-prio-"));
  const tickets = openMarkdownBase(dir);
  await ticketIn(tickets, 1);
  await ticketIn(tickets, 4, "qa");
  const host = new FakeHost(["a"]);
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(r.qa, [{ ticket: "T-2", verdict: "started" }]);
  assert.deepEqual(r.assigned, []);
});

test("ordre : une mission en cours n'est jamais retirée quand une autre priorité monte", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-prio-"));
  const tickets = openMarkdownBase(dir);
  const low = await ticketIn(tickets, 4);
  await ticketIn(tickets, 0);
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  assert.deepEqual((await turn({ tickets, host, cursor })).assigned, [{ subtask: low, executor: "a" }]);
  await tickets.setTicketPriority!({ id: "T-2", priority: 1 });
  host.executors[0].session = "working";
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(r.assigned, []);
  assert.deepEqual(host.calls.filter((c) => c.startsWith("release")), []);
  assert.equal(host.executors[0].mission?.subtask, low);
  // L'exécuteur libéré, la nouvelle priorité décide.
  host.executors[0].mission = null;
  assert.deepEqual((await turn({ tickets, host, cursor })).assigned, [{ subtask: "T-2.1", executor: "a" }]);
});
