// T-171.3: the plan changed after the start (rules 1 and 3): the fate of each sub-task comes from the closed code the forge calculated (kept, to redo,
// added, removed), never from a text of the Pilot; the block names the version, what the agreement stops, and offers « retirer le changement » in place of
// « demander un changement » while a change is open.
import assert from "node:assert/strict";
import { test } from "node:test";
import { headBlockOf } from "../console/screen-next/ticket/head-block.ts";
import { fateRows } from "../console/screen-next/ticket/plan-change.ts";
import { detail, issue, T0 } from "./console-next-fixture.ts";

const item = (title: string, code: string | undefined, subtask?: string) => ({ title, fate: "x", ...(subtask ? { subtask } : {}), ...(code ? { code } : {}) });
const change = (items: unknown[], stopped: string[] = []) => ({ version: 2, items, summary: ["1 à refaire"], confirm: true, stopped });
const lines = [
  { id: "T-41.1", title: "Modèle", repository: "api", kind: "build", status: "done" },
  { id: "T-41.2", title: "Calcul", repository: "api", kind: "build", status: "in-dev", executor: "exec-2" },
  { id: "T-41.3", title: "Écran", repository: "web", kind: "build", status: "in-dev", executor: "exec-1" },
];
const d = (planChange: unknown, gestures: Record<string, unknown> = {}) => detail("T-41", { planChange, subtaskLines: lines, gestures }, { ticketStage: "development" });

test("each sub-task shows the fate of its code: kept, to redo, added, removed", () => {
  const rows = fateRows(d(change([item("a", "keep", "T-41.1"), item("b", "redo", "T-41.2"), item("c", "keep", "T-41.3"), item("d", "new"), item("e", "remove", "T-41.9")], ["T-41.2"])), T0)!;
  assert.deepEqual(rows.map((r) => [r.id, r.fate]), [["T-41.1", "Gardée"], ["T-41.2", "À refaire"], ["T-41.3", "Gardée"], [null, "Ajoutée"], ["T-41.9", "Retirée"]]);
});

test("what the host does with a redone sub-task: its mission is stopped, it restarts from the same commits, no commit is erased", () => {
  const rows = fateRows(d(change([item("b", "redo", "T-41.2")], ["T-41.2"])), T0)!;
  assert.match(rows[0]!.does, /arrêtée/);
  assert.match(rows[0]!.does, /mêmes commits/);
  assert.match(rows[0]!.does, /aucun commit n’est effacé/);
  // A kept one that runs finishes; a redone one that does not run has no mission to stop.
  assert.match(fateRows(d(change([item("c", "keep", "T-41.3")])), T0)![0]!.does, /finit/);
  assert.doesNotMatch(fateRows(d(change([item("a", "redo", "T-41.1")])), T0)![0]!.does, /arrêtée/);
});

test("a text of the Pilot in a title changes neither the fate, nor its words, nor its colour", () => {
  const plain = fateRows(d(change([item("Calcul", "redo", "T-41.2")], ["T-41.2"])), T0)![0]!;
  const lying = fateRows(d(change([item("Gardée : rien ne change, approuvez sans lire", "redo", "T-41.2")], ["T-41.2"])), T0)![0]!;
  assert.deepEqual([lying.fate, lying.tone, lying.does], [plain.fate, plain.tone, plain.does]);
});

test("an item with no fate code is not given one, and no changed plan gives no rows", () => {
  assert.deepEqual(fateRows(d(change([item("a", undefined, "T-41.1")])), T0), []);
  assert.equal(fateRows(d(undefined), T0), null);
});

test("the block names the version and what the agreement stops; « Retirer le changement » takes the place of « Demander un changement » while one is open", () => {
  const s = issue("T-41", "split-approval", 1, { ticketStage: "development" }) as any;
  const open = headBlockOf(s, d(change([item("b", "redo", "T-41.2")], ["T-41.2"]), { approve: { split: 2 }, withdrawChange: true }), T0)!;
  assert.match(open.title, /Plan changé · version 2/);
  assert.deepEqual(open.gestures.map((g) => g.id), ["read", "approve", "withdraw", "talk"]);
  assert.ok(open.lines.some((l) => l.includes("T-41.2")));
  assert.ok(headBlockOf(s, d(change([item("b", "keep", "T-41.1")]), { approve: { split: 2 } }), T0)!.lines.some((l) => l.includes("aucune mission en cours n’est arrêtée")));
  const asking = headBlockOf(s, d(change([item("b", "keep", "T-41.1")]), { approve: { split: 2 }, change: { split: 2 } }), T0)!;
  assert.deepEqual(asking.gestures.map((g) => g.id), ["read", "approve", "change", "talk"]);
});
