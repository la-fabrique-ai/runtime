import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeHost, memCursor, setup, status, turn } from "./orchestrator-tick-helpers.ts";
import { stageAndState } from "../../../shared/src/ticket/stage-state.ts";
import { RESEARCH_CONTEXT } from "../../../shared/src/ticket/research-questions.ts";
import type { Connector } from "../src/tickets/connector.ts";

// T-144 (règle 3, machine à états) : les questions qu'une recherche rend avec `done` retiennent la suite de son ticket
// (la sous-tâche suivante, la QA), pas les autres tickets ; seule la réponse d'un geste de l'humain lève la retenue ;
// elle atteint les missions suivantes du ticket ; l'étape et l'état la disent.
const REPORT = "## Needs your attention\nNothing.\n\n## What was done\nRead the API.\n\n## No commit\nA research: see api.ts:12.\n";
const Q = { type: "functional" as const, question: "Which page size?", decides: "The pagination", choices: ["50", "100"], recommended: "100" };

function research(host: FakeHost, name: string, noCommit: boolean): void {
  const m = host.executors.find((x) => x.name === name)!.mission!;
  host.executors.find((x) => x.name === name)!.session = "done";
  host.events_.push({
    id: host.events_.length + 1, kind: "done", executor: name, ticket: m.ticket, subtask: m.subtask, branch: m.branch,
    report: REPORT, mission: "dev", qa: null, questions: [Q], ...(noCommit ? { noCommit: true as const } : {}),
  });
}
const open = async (tickets: Connector) => (await tickets.listRequests({ ticket: "T-2", open: true }));
const to = (host: FakeHost, subtask: string) => host.assigned.find((x) => x.mission.subtask === subtask);

test("an open question holds the next sub-task and the QA of its ticket, not the other tickets; the answer lifts it and reaches the next missions", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  research(host, to(host, "T-2.1")!.to, true);
  await turn({ tickets, host, cursor });
  assert.equal(await status(tickets, "T-2.1"), "cancelled");
  const asked = await open(tickets);
  assert.equal(asked.length, 1);
  assert.deepEqual([asked[0]!.subtask, asked[0]!.context, asked[0]!.type, asked[0]!.recommended], ["T-2.1", RESEARCH_CONTEXT, "functional", "100"]);
  assert.match(asked[0]!.text, /Which page size\?[\s\S]*Decides: The pagination[\s\S]*- 50\n- 100/);
  // Les tours suivants : T-2.2 ne part pas, T-2 reste en dev ; les autres tickets avancent.
  await turn({ tickets, host, cursor });
  assert.equal(to(host, "T-2.2"), undefined);
  host.finish(to(host, "T-1.1")!.to);
  await turn({ tickets, host, cursor });
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "qa");
  assert.ok(host.assigned.some((a) => a.mission.kind === "qa" && a.mission.ticket === "T-1"));
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
  assert.equal(to(host, "T-2.2"), undefined);
  // Rien n'écrit la réponse à la place de l'humain : une lecture répétée la laisse ouverte.
  cursor.value = 0;
  await turn({ tickets, host, cursor });
  assert.equal((await open(tickets)).length, 1);
  assert.equal((await tickets.listRequests({ ticket: "T-2" })).length, 1);
  // Le geste de l'humain lève la retenue.
  await tickets.answerRequest({ ticket: "T-2", id: asked[0]!.id, text: "Use 100.", by: "human" });
  await turn({ tickets, host, cursor });
  const next = to(host, "T-2.2")!;
  assert.ok(next !== undefined);
  assert.match(next.mission.instruction, /## Questions already answered[\s\S]*Which page size\?[\s\S]*Answer:\nUse 100\./);
  // Relu après la réponse, l'évènement ne rouvre rien.
  cursor.value = 0;
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.listRequests({ ticket: "T-2" })).length, 1);
  assert.equal((await open(tickets)).length, 0);
});

test("a research that is the last sub-task keeps the QA waiting until the answer, with a commit or without", async () => {
  for (const noCommit of [true, false]) {
    const { tickets } = await setup();
    const host = new FakeHost(["a", "b", "c"]);
    const cursor = memCursor();
    await turn({ tickets, host, cursor });
    host.finish(to(host, "T-2.1")!.to);
    await turn({ tickets, host, cursor });
    research(host, to(host, "T-2.2")!.to, noCommit);
    await turn({ tickets, host, cursor });
    await turn({ tickets, host, cursor });
    assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev", String(noCommit));
    assert.ok(!host.assigned.some((a) => a.mission.kind === "qa" && a.mission.ticket === "T-2"));
    const q = (await open(tickets))[0]!;
    assert.equal(q.subtask, "T-2.2");
    await tickets.answerRequest({ ticket: "T-2", id: q.id, text: "Use 100.", by: "human" });
    await turn({ tickets, host, cursor });
    await turn({ tickets, host, cursor });
    assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa", String(noCommit));
    const qa = host.assigned.find((a) => a.mission.kind === "qa" && a.mission.ticket === "T-2");
    assert.match(qa!.mission.instruction, /Answer:\nUse 100\./);
  }
});

test("while the question is open the ticket is in development, and it is yours with the reason question; the answer ends it", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  research(host, to(host, "T-2.1")!.to, true);
  await turn({ tickets, host, cursor });
  const read = async () => {
    const subtasks = await tickets.listSubtasks({ ticket: "T-2" });
    const requests = await tickets.listRequests({ ticket: "T-2" });
    return stageAndState({
      status: "dev", prep: null, held: false, requests, revisions: [], comments: [], refusedFixes: 0, problems: [], dependsOn: [], retained: false,
      subtasks, paused: [], ready: 1, working: 0,
    });
  };
  const r = await read();
  assert.deepEqual([r.stage, r.state, r.reason?.code], ["development", "you", "question"]);
  await tickets.answerRequest({ ticket: "T-2", id: (await open(tickets))[0]!.id, text: "ok", by: "human" });
  assert.notEqual((await read()).state, "you");
});

test("an executor that ends a later mission, or returns the research as without object, does not answer or lift the hold", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  const t1 = to(host, "T-2.1")!.to;
  research(host, t1, false);
  await turn({ tickets, host, cursor });
  host.events_.push({ id: 99, kind: "no-object", executor: t1, ticket: "T-2", subtask: "T-2.1", text: "nothing", mission: "dev" });
  await turn({ tickets, host, cursor });
  assert.equal((await open(tickets)).length, 1);
  assert.equal((await tickets.listRequests({ ticket: "T-2" }))[0]!.answer, null);
  assert.equal(to(host, "T-2.2"), undefined);
});
