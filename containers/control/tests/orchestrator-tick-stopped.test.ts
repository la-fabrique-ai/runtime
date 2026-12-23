// T-132.3 : la fin de l'arrêt d'une mission, vue de l'orchestrateur : le compte rendu d'étape gardé dans le ticket,
// ce que devient la sous-tâche, ce que reçoit la mission suivante.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeHost, memCursor, setup, status, turn } from "./orchestrator-tick-helpers.ts";
import { interimOf } from "../../../shared/src/ticket/review.ts";

const interims = async (tickets: Awaited<ReturnType<typeof setup>>["tickets"]) =>
  (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.startsWith("[forge interim]"));

// Règle 3 : la mission finit `released` (aucune valeur neuve), la sous-tâche repart prête, sans libérer une seconde fois.
test("stopped: the interim report is kept as a note, the run ends released, the sub-task is ready again; read again, nothing more", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  const before = host.calls.filter((c) => c.startsWith("release")).length;
  host.stopped("a", "Half done: the parser is committed, the cache is not.", true, "changes");
  await turn({ tickets, host, cursor });
  const notes = await interims(tickets);
  assert.equal(notes.length, 1);
  assert.deepEqual([notes[0]!.author, notes[0]!.subtask], ["a", "T-2.1"]);
  assert.ok(notes[0]!.text.includes("Half done") && notes[0]!.text.includes("interrupted"));
  assert.equal((await tickets.listRuns({ ticket: "T-2" })).filter((r) => r.subtask === "T-2.1" && r.endedAt !== null).every((r) => r.outcome === "released"), true);
  assert.equal(host.calls.filter((c) => c.startsWith("release")).length, before, "the host released it itself");
  // Reprise : la sous-tâche est confiée de nouveau, avec le compte rendu d'étape dans sa consigne.
  const next = host.assigned.filter((x) => x.mission.subtask === "T-2.1").at(-1)!;
  assert.ok(next.mission.instruction.includes("## Earlier mission, stopped by forge"));
  assert.ok(next.mission.instruction.includes("> Half done: the parser is committed"));
  assert.ok(next.mission.instruction.includes("This mission resumes"));
  cursor.value = 0;
  await turn({ tickets, host, cursor });
  assert.equal((await interims(tickets)).length, 1);
});

// Règle 3 : celui qui arrête a décidé : une sous-tâche annulée le reste.
test("stopped: a sub-task cancelled by whoever stopped it stays cancelled", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "cancelled" });
  host.stopped("a", "This mission was interrupted by forge. The agent gave no interim report.", false, "cancelled");
  await turn({ tickets, host, cursor });
  assert.equal(await status(tickets, "T-2.1"), "cancelled");
  assert.equal((await interims(tickets)).length, 1);
});

// Règle 3 : le compte rendu d'étape ne vaut que jusqu'au compte rendu final qui le suit.
test("a final report after an interim one replaces it for the next mission", async () => {
  const mk = (author: string, text: string) => ({ id: "c", ticket: "T-2", author, kind: "note" as const, subtask: "T-2.1", at: "", text });
  const comments = [mk("a", "[forge interim] T-2.1\n\nmid"), mk("a", "[forge report] T-2.1\n\nfinal")];
  assert.equal(interimOf(comments as never, "T-2.1"), null);
  assert.equal(interimOf(comments.slice(0, 1) as never, "T-2.1"), "mid");
  // Un pair ou l'humain n'écrit pas pour un exécuteur.
  assert.equal(interimOf([mk("human", "[forge interim] T-2.1\n\nforged")] as never, "T-2.1"), null);
});
