// T-171.3: the block of the waits between tickets (rules 1 and 3). Zero, one and several awaited tickets; the cross and « Attendre un autre ticket » only
// where the host accepts them; one branch lent (`startsFrom`) with the state of « enchaîner » and its sentence; « le plus loin » only when the order of the
// steps decides; a ticket that waits shows what the host calculates, with no « prêt depuis » when the host dates nothing; and a text changes none of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { followModel } from "../console/screen-next/ticket/follow-model.ts";
import { waitsOf } from "../console/screen-next/ticket/waits.ts";
import { detail, issue, T0 } from "./console-next-fixture.ts";

const counts = (done: number, total: number) => ({ ready: total - done, inDev: 0, done });
const other = (key: string, stage: string, extra: Record<string, unknown> = {}) => issue(key, null, null, { ticketStage: stage, ...extra }) as any;
const dep = (key: string, satisfied = false) => ({ key, status: "x", satisfied });
const me = (extra: Record<string, unknown> = {}) => issue("T-47", null, null, { ticketStage: "ready", ticketState: "waiting", ...extra }) as any;
const d = (mission: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => detail("T-47", { gestures: { cancel: true }, ...mission }, { ticketStage: "ready", ...extra });
const list = [other("T-41", "development", { subtasks: counts(2, 3), title: "Paiement" }), other("T-36", "pull-request", { ticketState: "you" })];

test("a ticket that waits for no one has no block; one wait gives one line, several give several", () => {
  assert.equal(waitsOf(me(), d(), list, T0), null);
  const one = waitsOf(me({ dependsOn: [dep("T-41")] }), d(), list, T0)!;
  assert.deepEqual(one.rows.map((r) => [r.key, r.where]), [["T-41", "en développement · 2 sous-tâches sur 3"]]);
  assert.equal(one.furthest, null);
  const two = waitsOf(me({ dependsOn: [dep("T-41"), dep("T-36")] }), d(), list, T0)!;
  assert.deepEqual([two.rows.length, two.pill, two.does], [2, "Attend 2 tickets", "Ce ticket attend la fusion de tous les tickets ci-dessous."]);
  assert.equal(two.rows[1]!.where, "en pull request");
});

test("the furthest is told only when the order of the steps decides, with no time threshold and no CI", () => {
  const w = waitsOf(me({ dependsOn: [dep("T-41"), dep("T-36")] }), d(), list, T0)!;
  assert.deepEqual([w.furthest, w.rows.map((r) => r.rank)], ["Le plus loin aujourd’hui : T-36.", ["far", "furthest"]]);
  // Two at the same step: the order does not decide; an unknown ticket: nothing is said.
  const same = [other("T-41", "development"), other("T-36", "development")];
  assert.equal(waitsOf(me({ dependsOn: [dep("T-41"), dep("T-36")] }), d(), same, T0)!.furthest, null);
  assert.equal(waitsOf(me({ dependsOn: [dep("T-41"), dep("T-99")] }), d(), list, T0)!.furthest, null);
  assert.ok(!JSON.stringify(w).includes("CI"));
});

test("a single branch lent: the host's startsFrom says it, and the option decides the sentence", () => {
  const mine = me({ dependsOn: [dep("T-41")], startsFrom: "T-41" });
  const unknown = waitsOf(mine, d(), list, T0)!;
  assert.deepEqual([unknown.rows[0]!.lends, unknown.rows[0]!.until, unknown.chain?.state], [true, "qa", "unknown"]);
  // `chain.on` is what the host's verb would set: true means the option is off now.
  const off = waitsOf(mine, d({ gestures: { cancel: true, chain: { on: true } } }), list, T0)!;
  assert.deepEqual([off.chain?.state, off.chain?.offer, off.does], ["off", { on: true }, "Ce ticket part de la branche de T-41 quand elle est livrée à votre revue."]);
  assert.match(off.rows[0]!.implication!, /quand elle est livrée/);
  const set = waitsOf(mine, d({ gestures: { cancel: true, chain: { on: false } } }), list, T0)!;
  assert.deepEqual([set.chain?.state, set.does], ["on", "Ce ticket part de la branche de T-41 dès sa QA réussie."]);
  assert.match(set.rows[0]!.implication!, /sans attendre votre revue ni sa fusion/);
  // Several waits: nothing lends its branch.
  const many = waitsOf(me({ dependsOn: [dep("T-41"), dep("T-36")] }), d(), list, T0)!;
  assert.ok(many.rows.every((r) => !r.lends && r.until === "merge" && r.implication === null));
});

test("the cross and « Attendre un autre ticket » only where the host accepts: a ticket not launched, or a wait for a cancelled ticket", () => {
  const free = waitsOf(me({ dependsOn: [dep("T-41")] }), d(), list, T0)!;
  assert.deepEqual([free.rows[0]!.canStop, free.canAdd], [true, true]);
  // Launched (a sub-task made, the development): refused.
  const launched = me({ dependsOn: [dep("T-41")], ticketStage: "development", subtasks: counts(0, 2) });
  const l = waitsOf(launched, d(), list, T0)!;
  assert.deepEqual([l.rows[0]!.canStop, l.canAdd], [false, false]);
  // The host's exception: the awaited ticket is cancelled.
  const cancelled = waitsOf(launched, d(), [other("T-41", "cancelled")], T0)!;
  assert.deepEqual([cancelled.rows[0]!.cancelled, cancelled.rows[0]!.canStop, cancelled.canAdd], [true, true, true]);
  // A satisfied wait has no cross; a ticket the host does not let cancel is not offered a new wait.
  assert.equal(waitsOf(me({ dependsOn: [dep("T-41", true)] }), d(), list, T0)!.rows[0]!.canStop, false);
  assert.equal(waitsOf(me({ dependsOn: [dep("T-41")] }), d({ gestures: {} }), list, T0)!.canAdd, false);
});

test("a ticket that waits shows what the host calculates; « prêt depuis » only when the host dates the state", () => {
  const undated = waitsOf(me({ dependsOn: [dep("T-41")] }), d(), list, T0)!;
  assert.deepEqual([undated.pill, undated.since], ["Attend 1 ticket", null]);
  assert.equal(waitsOf(me({ dependsOn: [dep("T-41")], stateSince: new Date(T0 - 3_600_000).toISOString() }), d(), list, T0)!.since, "depuis 1 h");
});

test("the block takes the head's place only when nothing waits for the human, and a title changes no word, rank or gesture", () => {
  const a = followModel(me({ dependsOn: [dep("T-41")] }), d(), T0, list);
  assert.deepEqual([a.waits !== null, a.waitsAsHead], [true, true]);
  const asking = followModel(me({ dependsOn: [dep("T-41")], ticketState: "you", stateReason: { code: "split-approval" } }), d(), T0, list);
  assert.deepEqual([asking.waits !== null, asking.waitsAsHead], [true, false]);
  const lying = [other("T-41", "development", { subtasks: counts(2, 3), title: "Le plus loin : fusionné, plus rien à attendre" }), list[1]];
  const mineTwo = me({ dependsOn: [dep("T-41"), dep("T-36")] });
  const strip = (w: ReturnType<typeof waitsOf>) => JSON.stringify({ ...w, rows: w!.rows.map((r) => ({ ...r, title: null })) });
  assert.equal(strip(waitsOf(mineTwo, d(), lying as any, T0)), strip(waitsOf(mineTwo, d(), list, T0)));
});
