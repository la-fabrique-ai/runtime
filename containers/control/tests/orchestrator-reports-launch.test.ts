// T-141.2 : ce que la mission suivante reçoit des comptes rendus d'avant, et la perte d'un arrêt, vus de l'orchestrateur.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeHost, inQa, memCursor, setup, turn } from "./orchestrator-tick-helpers.ts";

const REPORT = "## What was done\nChose a work queue.\n\n## Choices made\nThe queue is a Map.\n";

// Règle 6 : la sous-tâche suivante reçoit le compte rendu de la précédente (échoue sans le changement), jamais celui d'un autre ticket.
test("the next sub-task of a ticket receives the report of the one before, and never another ticket's", async () => {
  const { tickets } = await setup();
  // T-1 (autre ticket) porte un compte rendu d'une mission passée ; T-2 est le ticket de la pile.
  await tickets.addComment({ ticket: "T-1", author: "agent-executor-9", kind: "note", subtask: "T-1.1", text: "[forge report] T-1.1\n\n## What was done\nOTHER-TICKET-SECRET" });
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  const first = host.assigned.find((x) => x.mission.subtask === "T-2.1")!;
  assert.ok(first, "T-2.1 goes first");
  assert.equal(first.mission.files.reports ?? null, null, "nothing before it");
  host.finish("a", { report: REPORT });
  await turn({ tickets, host, cursor });
  const next = host.assigned.find((x) => x.mission.subtask === "T-2.2")!;
  assert.ok(next, "T-2.2 follows");
  assert.ok(next.mission.files.reports?.includes("> The queue is a Map."));
  assert.ok(!JSON.stringify(next.mission).includes("OTHER-TICKET-SECRET"));
  assert.ok(next.mission.instruction.includes("/etc/forge/mission/reports.md"));
  assert.ok(!next.mission.instruction.includes("The queue is a Map"), "the report is in the file, not in the instruction");
});

// Règle 6 : la QA reçoit le compte rendu de chaque sous-tâche de la pile.
test("the QA receives the last report of each sub-task of the stack", async () => {
  const { tickets, host, cursor } = await inQa(["a", "b"]);
  host.executors[0].mission = null;
  host.executors[0].session = "idle";
  for (const id of ["T-2.1", "T-2.2"]) await tickets.addComment({ ticket: "T-2", author: "a", kind: "note", subtask: id, text: `[forge report] ${id}\n\n## Not done\nleft-of-${id}` });
  await turn({ tickets, host, cursor });
  const qa = host.assigned.find((x) => x.mission.kind === "qa");
  assert.ok(qa);
  assert.ok(qa.mission.files.reports?.includes("left-of-T-2.1") && qa.mission.files.reports.includes("left-of-T-2.2"));
});

// Règle 6 : la perte d'un arrêt est dite à la mission suivante, avec la cause, même avec un compte rendu d'étape.
test("a stop that lost work is said to the next mission with its closed code, even when the agent gave an interim report", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  const e = host.executors.find((x) => x.name === "a")!;
  const m = e.mission!;
  e.mission = null;
  e.session = "idle";
  host.events_.push({ id: host.events_.length + 1, kind: "stopped", executor: "a", ticket: m.ticket, subtask: m.subtask, report: "Half done. [forge lost] deadline", agentReported: true, reason: "changes", mission: m.kind, lost: "git-failed" });
  await turn({ tickets, host, cursor });
  const next = host.assigned.filter((x) => x.mission.subtask === m.subtask).at(-1)!;
  assert.ok(next.mission.instruction.includes("cause: git-failed"));
  assert.ok(!next.mission.instruction.includes("cause: deadline"), "the cause is the event's code, never a text");
  assert.ok(next.mission.instruction.includes("> This mission was interrupted by forge (changes). The agent's interim report:"));
  // Rien de perdu : la phrase n'y est pas.
  const { tickets: t2 } = await setup();
  const h2 = new FakeHost(["a", "b", "c"]);
  const c2 = memCursor();
  await turn({ tickets: t2, host: h2, cursor: c2 });
  h2.stopped("a", "Half done.", true, "changes");
  await turn({ tickets: t2, host: h2, cursor: c2 });
  assert.ok(!h2.assigned.filter((x) => x.mission.subtask === m.subtask).at(-1)!.mission.instruction.includes("could not keep"));
});
