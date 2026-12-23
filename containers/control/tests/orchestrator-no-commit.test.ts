import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeHost, memCursor, setup, status, turn } from "./orchestrator-tick-helpers.ts";

// T-144 (règle 3, machine à états) : une sous-tâche finie par `done --no-commit` n'a pas de branche à livrer ; elle sort de
// la pile comme une sous-tâche sans objet, avec sa propre marque ; la suivante part de la même base ; la QA lit la raison.
const REPORT = "## Needs your attention\nNothing.\n\n## What was done\nRead the API.\n\n## No commit\nA research: the result is what I found in api.ts:12.\n";

test("done --no-commit: the sub-task is finished with its own mark, the executor released, the next one starts on the same base, the QA reads the reason", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  const first = host.assigned.find((x) => x.mission.subtask === "T-2.1")!;
  host.finishNoCommit("a", REPORT);
  const r = await turn({ tickets, host, cursor });
  assert.equal(await status(tickets, "T-2.1"), "cancelled");
  const { comments } = await tickets.listComments({ ticket: "T-2" });
  const notes = comments.filter((c) => c.text.startsWith("[forge no-commit] T-2.1"));
  assert.equal(notes.length, 1);
  assert.ok(notes[0]!.text.includes("api.ts:12") && !notes[0]!.text.includes("What was done"));
  assert.equal(comments.filter((c) => c.text.startsWith("[forge no-object]")).length, 0);
  // Le compte rendu entier reste dans le ticket, comme celui d'un `done`.
  assert.equal(comments.filter((c) => c.subtask === "T-2.1" && c.text.includes("Read the API.")).length >= 1, true);
  assert.ok(host.calls.includes("release a"));
  // La suivante part de la même base que la sous-tâche sans commit.
  const next = r.assigned.find((x) => x.subtask === "T-2.2")!;
  assert.ok(next !== undefined);
  const second = host.assigned.find((x) => x.mission.subtask === "T-2.2")!;
  assert.equal(second.mission.base, first.mission.base);
  // La QA la voit, marquée, avec sa raison.
  host.finish(second.to);
  host.finish("b"); // T-1.1
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
  await turn({ tickets, host, cursor });
  const qa = host.assigned.find((a) => a.mission.kind === "qa" && a.mission.ticket === "T-2");
  assert.ok(qa !== undefined && qa.mission.instruction.includes("## Finished without a commit") && qa.mission.instruction.includes("api.ts:12"));
  // Relu (curseur perdu) : aucune seconde note.
  cursor.value = 0;
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.startsWith("[forge no-commit]")).length, 1);
});

test("done --no-commit on a sub-task already finished changes nothing", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  host.finish("a");
  await turn({ tickets, host, cursor });
  assert.equal(await status(tickets, "T-2.1"), "done");
  // Un évènement sans commit pour une sous-tâche déjà `done` : consommé, rien d'écrit.
  host.events_.push({ id: 99, kind: "done", executor: "a", ticket: "T-2", subtask: "T-2.1", branch: "agent/T-2.1", report: REPORT, mission: "dev", qa: null, noCommit: true });
  await turn({ tickets, host, cursor });
  assert.equal(await status(tickets, "T-2.1"), "done");
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.startsWith("[forge no-commit]")).length, 0);
});
