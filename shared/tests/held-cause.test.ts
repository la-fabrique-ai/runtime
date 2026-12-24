// T-155 : « trois refus » se dit par un champ de lecture de plus (`heldCause`), jamais par une valeur neuve de `heldReason` :
// une valeur inconnue de cette liste fermée ferait refuser la lecture d'un poste plus ancien (règle 2, un contrat entre deux côtés).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Comment, Ticket } from "../src/ticket/model.ts";
import { heldCause, heldReason, verdictText, type Outcome } from "../src/ticket/verdicts.ts";
import { relaunchesOf, relaunchNote } from "../src/ticket/relaunch.ts";

const ticket = (status: string) => ({ id: "T-1", status } as Ticket);
const note = (text: string, n: number): Comment => ({ id: `c${n}`, author: "orchestrator", kind: "note", text, at: "2026-12-24T10:00:00.000Z" } as Comment);
const verdict = (defects: { subtask: string | null; text: string }[]) =>
  note(verdictText(3, { verdict: "ko", defects, ran: [] }, "held for the human" as Outcome, 2), 1);

test("a ticket held with named defects reads three-refusals in heldCause, and heldReason keeps its old value", () => {
  const c = [verdict([{ subtask: "T-1.1", text: "empty" }])];
  assert.equal(heldCause(ticket("human-review"), c), "three-refusals");
  assert.equal(heldReason(ticket("human-review"), c), "two-kos");
});

test("a ko held without a defect, a ticket not held, and a ticket not in review have no cause", () => {
  assert.equal(heldCause(ticket("human-review"), [verdict([])]), null);
  assert.equal(heldCause(ticket("human-review"), []), null);
  assert.equal(heldCause(ticket("dev"), [verdict([{ subtask: null, text: "x" }])]), null);
});

test("a relaunch is kept with its verdict, its author and its text, and read back in order", () => {
  const cs = [note(relaunchNote(3, "alice", "Try the cache.\nThen the queue."), 1), note("[forge qa] ko event 4: fixes", 2), note(relaunchNote(9, "bob", "Again."), 3)];
  assert.deepEqual(relaunchesOf(cs).map((r) => [r.event, r.by, r.text]), [[3, "alice", "Try the cache.\nThen the queue."], [9, "bob", "Again."]]);
  // Only the orchestrator's own note counts: a comment of someone else with the same first line is no relaunch.
  assert.deepEqual(relaunchesOf([{ ...note(relaunchNote(3, "eve", "x"), 4), author: "human" } as Comment]), []);
});
