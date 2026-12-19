// La priorité effective (T-79) : un calcul que la distribution et l'affichage partagent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { effectivePriorities, type PriorityInput } from "../src/ticket/effective-priority.ts";

const t = (id: string, priority: number, dependsOn: string[] = [], status = "dev"): PriorityInput => ({ id, status, priority, dependsOn });
const of = (tickets: PriorityInput[], id: string) => effectivePriorities(tickets).byId.get(id);

test("a waited ticket takes the priority of its waiter, and names it", () => {
  const all = [t("T-68", 0), t("T-70", 2, ["T-68"])];
  assert.deepEqual(of(all, "T-68"), { priority: 2, for: "T-70" });
  assert.deepEqual(of(all, "T-70"), { priority: 2, for: null });
});

test("priority 0 counts only when nothing else does", () => {
  assert.deepEqual(of([t("T-1", 4), t("T-2", 0, ["T-1"])], "T-1"), { priority: 4, for: null });
  assert.deepEqual(of([t("T-1", 0), t("T-2", 0, ["T-1"])], "T-1"), { priority: 0, for: null });
  assert.deepEqual(of([t("T-1", 0), t("T-2", 4, ["T-1"])], "T-1"), { priority: 4, for: "T-2" });
});

test("the most urgent of several waiters, through a chain; own priority wins a tie", () => {
  const all = [t("T-1", 3), t("T-2", 4, ["T-1"]), t("T-3", 1, ["T-2"]), t("T-4", 3, ["T-1"])];
  assert.deepEqual(of(all, "T-2"), { priority: 1, for: "T-3" });
  assert.deepEqual(of(all, "T-1"), { priority: 1, for: "T-3" });
  assert.deepEqual(of([t("T-1", 2), t("T-2", 2, ["T-1"])], "T-1"), { priority: 2, for: null });
});

test("a lifted or satisfied wait gives nothing back; a finished or cancelled waiter gives nothing", () => {
  assert.deepEqual(of([t("T-1", 0), t("T-2", 1, [])], "T-1"), { priority: 0, for: null });
  assert.equal(of([t("T-1", 0, [], "done"), t("T-2", 1, ["T-1"])], "T-1"), undefined);
  assert.deepEqual(of([t("T-1", 0), t("T-2", 1, ["T-1"], "cancelled")], "T-1"), { priority: 0, for: null });
  assert.deepEqual(of([t("T-1", 0), t("T-2", 1, ["T-1"], "done")], "T-1"), { priority: 0, for: null });
});

test("a loop ends the computation and is reported", () => {
  const r = effectivePriorities([t("T-1", 0, ["T-2"]), t("T-2", 1, ["T-1"]), t("T-3", 2)]);
  assert.deepEqual(r.loops.map((l) => [...l].sort()), [["T-1", "T-2"]]);
  assert.deepEqual(r.byId.get("T-1"), { priority: 1, for: "T-2" });
  assert.deepEqual(r.byId.get("T-3"), { priority: 2, for: null });
});
