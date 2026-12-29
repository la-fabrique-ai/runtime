// T-228.1: the plan of « Suivi » as cards: the order of the stack, at most three to a line, each stacked on the one before it in its repository.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PER_LINE, planOf } from "../console/screen-next/ticket/plan-cards.ts";
import type { SubtaskRow } from "../console/screen-next/ticket/subtasks.ts";

const row = (id: string, repository = "runtime"): SubtaskRow => ({ id, title: `title ${id}`, repository, executor: null, duration: null, state: "prête", tone: "neutral", kind: null, resolves: null, pr: null, report: null, cancel: null });

test("the cards follow the order of the stack and each says what it stacks on", () => {
  const plan = planOf([row("T-1.1"), row("T-1.2"), row("T-1.3", "other"), row("T-1.4")]);
  assert.deepEqual(plan.cards.map((c) => c.row.id), ["T-1.1", "T-1.2", "T-1.3", "T-1.4"]);
  assert.deepEqual(plan.cards.map((c) => c.on), [null, "T-1.1", null, "T-1.2"]);
});

test("more than three cards go to the next line, in order", () => {
  assert.equal(PER_LINE, 3);
  const ids = ["a", "b", "c", "d", "e", "f", "g"];
  const plan = planOf(ids.map((i) => row(i)));
  assert.deepEqual(plan.lines.map((l) => l.map((c) => c.row.id)), [["a", "b", "c"], ["d", "e", "f"], ["g"]]);
  assert.deepEqual(planOf(ids.slice(0, 3).map((i) => row(i))).lines.length, 1);
  assert.deepEqual(planOf([]).lines, []);
});

test("« Compte rendu » on a card opens that sub-task's report, and no other", async () => {
  const { FollowStore } = await import("../console/screen-next/store/follow-store.ts");
  let changed = 0;
  const store = new FollowStore({ changed: () => { changed++; } } as never, () => 0);
  store.openReport("T-1.2");
  store.openReport("T-1.2"); // a second press keeps it open (it is not a toggle)
  assert.equal(store.reportOpen("T-1.2"), true);
  assert.equal(store.reportOpen("T-1.1"), false);
  assert.ok(changed > 0);
});
