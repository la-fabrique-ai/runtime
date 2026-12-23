// « Faire passer maintenant » (T-134.3) : l'ordre avec la marque et le choix de la mission à interrompre (règle 7 : le
// tour et le geste en dépendent ; règle 3 : le ticket marqué passe devant tout rang, jamais interrompu).
import { test } from "node:test";
import assert from "node:assert/strict";
import { passedOrder, queueOrder, RANK, type Rank } from "../src/orchestrator/rule.ts";
import { missionRank, planPass } from "../src/orchestrator/pass-plan.ts";
import type { ExecutorStatus, HeldMission } from "../../../shared/src/container-api/missions.ts";
import type { Ticket } from "../../../shared/src/ticket/model.ts";

const ticket = (id: string, priority: 0 | 1 | 2 | 3 | 4 = 2): Ticket =>
  ({ id, title: id, description: "", status: "dev", priority, repositories: [], updatedAt: "", gesture: null, createdBy: null });
type Item = { ticket: Ticket; rank: Rank };
const item = (id: string, rank: Rank, priority: 0 | 1 | 2 | 3 | 4 = 2): Item => ({ ticket: ticket(id, priority), rank });
const order = (xs: Item[], ctx = {}) => queueOrder(xs, (x) => x.rank, ctx).map((x) => x.ticket.id);
const AT = "2026-12-23T10:00:00.000Z";
const LATER = "2026-12-23T11:00:00.000Z";

test("a ticket that passes goes before every rank and every priority; the first marked goes first", () => {
  const items = [item("T-1", RANK.rebase, 1), item("T-2", RANK.qa, 1), item("T-3", RANK.fresh, 4), item("T-4", RANK.fresh, 4)];
  assert.deepEqual(order(items, { passed: new Map([["T-3", { at: AT, marked: true }]]) }), ["T-3", "T-1", "T-2", "T-4"]);
  const both = new Map([["T-4", { at: AT, marked: true }], ["T-3", { at: LATER, marked: true }]]);
  assert.deepEqual(order(items, { passed: both }).slice(0, 2), ["T-4", "T-3"]);
});

test("a ticket that a marked one waits for goes before it at the same mark, then by number", () => {
  const passed = new Map([["T-9", { at: AT, marked: true }], ["T-5", { at: AT, marked: false }], ["T-3", { at: AT, marked: false }]]);
  assert.deepEqual(passedOrder(passed), ["T-3", "T-5", "T-9"]);
  assert.deepEqual(order([item("T-9", RANK.fresh), item("T-5", RANK.fresh), item("T-7", RANK.rebase)], { passed }).slice(0, 2), ["T-5", "T-9"]);
});

test("without marks the order is the one by rank", () => {
  const items = [item("T-1", RANK.fresh, 1), item("T-2", RANK.qa, 4)];
  assert.deepEqual(order(items, { passed: new Map() }), order(items));
});

// Le choix de la mission à interrompre.
const held = (name: string, kind: HeldMission["kind"], ticketId: string, session: ExecutorStatus["session"] = "working"): ExecutorStatus =>
  ({ name, session, mission: { kind, ticket: ticketId, subtask: `${ticketId}.1`, repository: "web", branch: `agent/${ticketId}.1`, base: "origin/main" } });
const free = (name: string): ExecutorStatus => ({ name, session: "none", mission: null });
const tickets = new Map([["T-1", ticket("T-1", 1)], ["T-2", ticket("T-2", 4)], ["T-3", ticket("T-3", 2)], ["T-4", ticket("T-4", 2)]]);
const plan = (work: "qa" | "dev" | "running" | null, ex: ExecutorStatus[], protectedIds: string[], begun = false) =>
  planPass(work, ex, new Set(protectedIds), (e) => missionRank(e.mission!, begun), (id) => tickets.get(id)!);

test("an executor that is free is taken and nothing is stopped; nothing to hand out, or a mission already, stops nothing", () => {
  assert.deepEqual(plan("dev", [held("a", "dev", "T-2"), free("b")], ["T-1"]), { effect: "free-executor", interrupts: null });
  assert.equal(plan(null, [held("a", "dev", "T-2")], ["T-1"]).effect, "nothing");
  assert.equal(plan("running", [held("a", "dev", "T-2")], ["T-1"]).effect, "running");
});

test("with no executor free it stops the worst placed mission of an unmarked ticket: the lowest priority, then the newest ticket", () => {
  const r = plan("dev", [held("a", "dev", "T-3"), held("b", "dev", "T-2"), held("c", "dev", "T-4")], ["T-1"]);
  assert.deepEqual(r.interrupts, { executor: "b", ticket: "T-2", subtask: "T-2.1", mission: "dev" });
  // À priorité égale (T-3 et T-4), le ticket le plus récent est le moins bien placé.
  assert.equal(plan("dev", [held("a", "dev", "T-3"), held("c", "dev", "T-4")], ["T-1"]).interrupts!.ticket, "T-4");
});

test("a QA and a replacement are the last to be stopped, in the reverse order of the queue", () => {
  assert.equal(plan("dev", [held("a", "qa", "T-2"), held("b", "dev", "T-1")], []).interrupts!.mission, "dev");
  assert.equal(plan("dev", [held("a", "rebase", "T-2"), held("b", "qa", "T-1")], []).interrupts!.mission, "qa");
  assert.equal(plan("dev", [held("a", "rebase", "T-2")], []).interrupts!.mission, "rebase");
  // Une QA ne donne pas de sous-tâche.
  assert.equal(plan("dev", [held("a", "qa", "T-2")], []).interrupts!.subtask, null);
  // Un développement d'un ticket commencé passe avant un développement neuf, dans l'ordre inverse.
  assert.equal(missionRank(held("a", "dev", "T-1").mission!, true), RANK.begun);
  assert.equal(missionRank(held("a", "dev", "T-1").mission!, false), RANK.fresh);
});

test("a marked ticket is never stopped: every executor on a marked ticket, nothing is stopped and the ticket waits", () => {
  const r = plan("dev", [held("a", "dev", "T-2"), held("b", "dev", "T-3")], ["T-1", "T-2", "T-3"]);
  assert.deepEqual(r, { effect: "waits", interrupts: null });
  // Un exécuteur en pause ou injoignable n'est ni libre ni arrêté.
  assert.equal(plan("dev", [held("a", "dev", "T-2", "paused"), held("b", "dev", "T-3", "unknown")], ["T-1"]).effect, "waits");
  assert.equal(plan("dev", [{ name: "a", session: "paused", mission: null }], ["T-1"]).effect, "waits");
});
