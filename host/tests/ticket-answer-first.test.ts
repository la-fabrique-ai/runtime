// T-248.1 : un geste qui le demande (`answerFirst`) répond avant le réveil du Pilote, borné ; sans la demande, la réponse est celle
// d'avant. Un faux hôte, les réveils tenus par le test (aucun enfant lancé, aucun délai réel).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { gesture } from "../src/workstation-api/ticket-workflow.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { apiDataDir } from "../src/services/config/paths.ts";
import { queuedNotices } from "../src/services/sessions/pilot-queue.ts";
import { WAKE_MAX_MS, WAKE_MAX_TICKETS, pausedLine, releaseSlot, runWake, scheduleWake, takeSlot, type WakeKind } from "../src/workstation-api/pilot-wake.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { gestureResult } from "../../shared/src/workstation-api/results.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";
import type { ProjectConfig } from "../../shared/src/config/project-config.ts";

useHome();

const cfg = { repositories: { web: {} } } as unknown as ProjectConfig;
const STAMP = { by: "alice", at: "2026-12-23T10:00:00.000Z" };
const approved = { ok: true, already: false, phase: null, wake: true };
// Un lanceur que le test tient : il note les réveils partis, il n'en lance aucun.
const held = () => {
  const started: [WakeKind, string][] = [];
  return { started, spawner: (k: WakeKind, t: string) => { started.push([k, t]); } };
};
const humanOps = (f: ReturnType<typeof project>) => f.humanRequests.map((r) => r.op);

test("the request is a strict boolean, the new value of the answer is read by the decoder, and the host announces the capability", async () => {
  assert.equal(VERBS["ticket.approve"].params.safeParse({ id: "T-1", file: "spec", revision: 1, answerFirst: true }).success, true);
  assert.equal(VERBS["ticket.approve"].params.safeParse({ id: "T-1", file: "spec", revision: 1, answerFirst: "yes" }).success, false);
  assert.equal(VERBS["ticket.pause"].params.safeParse({ id: "T-1", answerFirst: 1 }).success, false);
  assert.equal(gestureResult.safeParse({ ticket: "T-1", already: false, phase: null, pilot: "pending" }).success, true);
  assert.equal(gestureResult.safeParse({ ticket: "T-1", already: false, phase: null, pilot: "later" }).success, false);
  assert.ok((await declaredCapabilities()).includes("ticket.answer-first"));
});

test("with the request, the answer leaves before the wake: nothing of the wake ran, one wake is handed off, and the channel never sees the field", async () => {
  const f = project(inControl({ human: approved }));
  const h = held();
  const r = await gesture(f.ctx, cfg, "approve", { id: "T-2", file: "spec", revision: 1, answerFirst: true }, "Ada", { spawner: h.spawner }) as unknown as Record<string, unknown>;
  assert.equal(r.pilot, "pending");
  assert.deepEqual(h.started, [["wake", "T-2"]]);
  assert.deepEqual(humanOps(f), ["approve"], "no pilot-pass, no session read in the request");
  assert.equal("answerFirst" in f.humanRequests[0]!, false);
  assert.equal(f.ctx.calls.some((c) => c.join(" ").includes("hc get")), false);
  assert.equal(r.warnings, undefined);
});

test("without the request the wake is in the write, exactly as before", async () => {
  const f = project(inControl({ human: approved }));
  const h = held();
  const r = await gesture(f.ctx, cfg, "approve", { id: "T-2", file: "spec", revision: 1 }, "Ada", { spawner: h.spawner }) as unknown as Record<string, unknown>;
  assert.equal(r.pilot, "told");
  assert.deepEqual(h.started, []);
  assert.deepEqual(humanOps(f), ["approve", "pilot-pass"]);
});

test("a wake that fails does not fail the gesture: the child ends quietly and gives its slot back, the old form still warns", async () => {
  // The pass of the Pilot's rule fails in the child: nothing is thrown, the slot is free, the gesture was answered long before.
  const failing = project(inControl({ human: approved, hcSendFails: true }));
  const r = await gesture(failing.ctx, cfg, "approve", { id: "T-2", file: "spec", revision: 1, answerFirst: true }, null, { spawner: held().spawner }) as unknown as Record<string, unknown>;
  assert.equal(r.already, false);
  assert.equal(r.pilot, "pending");
  await runWake(failing.ctx, cfg, "T-2", "wake");
  assert.equal(existsSync(join(apiDataDir(), "pilot-wakes", "T-2.run")), false, "the slot is given back");
  // Without the request, the same failure is the warning the engine knows, the gesture done.
  const old = project(inControl({ human: approved, hcSendFails: true }));
  const o = await gesture(old.ctx, cfg, "approve", { id: "T-3", file: "spec", revision: 1 }, null) as unknown as { already: boolean; pilot: string; warnings: { code: string }[] };
  assert.equal(o.already, false);
  assert.equal(o.pilot, "not told");
  assert.equal(o.warnings[0]!.code, "pilot-not-told");
});

test("a spawn that cannot start leaves the gesture done, says not told, and frees the slot", async () => {
  const f = project(inControl({ human: approved }));
  const r = await gesture(f.ctx, cfg, "approve", { id: "T-2", file: "spec", revision: 1, answerFirst: true }, null, { spawner: () => { throw new Error("no fork"); } }) as unknown as { pilot: string; already: boolean; warnings: { code: string }[] };
  assert.equal(r.already, false);
  assert.equal(r.pilot, "not told");
  assert.equal(r.warnings[0]!.code, "pilot-not-told");
  assert.equal(takeSlot("T-2", "wake", { again: false }), "started");
});

test("one wake at a time per ticket: a second gesture joins, one extra turn is kept, a replayed gesture adds none", () => {
  const h = held();
  assert.equal(scheduleWake("T-5", "wake", { again: true, spawner: h.spawner }), "pending");
  assert.equal(scheduleWake("T-5", "wake", { again: true, spawner: h.spawner }), "pending");
  assert.equal(scheduleWake("T-5", "wake", { again: false, spawner: h.spawner }), "pending");
  assert.deepEqual(h.started, [["wake", "T-5"]], "one session at most");
  releaseSlot("T-5");
  assert.equal(scheduleWake("T-5", "wake", { again: true, spawner: h.spawner }), "pending");
  assert.equal(h.started.length, 2);
});

test("a bounded number of wakes at once: past it the wake does not start and the answer says not told", () => {
  const h = held();
  for (let n = 1; n <= WAKE_MAX_TICKETS; n++) assert.equal(scheduleWake(`T-${n}`, "wake", { again: true, spawner: h.spawner }), "pending");
  assert.equal(scheduleWake("T-99", "wake", { again: true, spawner: h.spawner }), "not told");
  assert.equal(h.started.length, WAKE_MAX_TICKETS);
});

test("a wake interrupted on the way: its slot is taken back when stale or its process is gone, with the clock given", () => {
  const h = held();
  const t0 = 1_000_000;
  assert.equal(scheduleWake("T-7", "wake", { again: true, spawner: h.spawner, now: t0 }), "pending");
  assert.equal(scheduleWake("T-7", "wake", { again: true, spawner: h.spawner, now: t0 + 1_000 }), "pending");
  assert.equal(h.started.length, 1);
  assert.equal(scheduleWake("T-7", "wake", { again: true, spawner: h.spawner, now: t0 + WAKE_MAX_MS + 20_000 }), "pending");
  assert.equal(h.started.length, 2, "an expired slot is taken over");
});

test("a pause and a resume type their fixed line after the answer, and never start the Pilot", async () => {
  const f = project(inControl({ human: { ok: true, already: false, parked: STAMP, stopped: [], phase: null, wake: false } }));
  const h = held();
  const r = await gesture(f.ctx, cfg, "pause-ticket", { id: "T-2", answerFirst: true }, null, { spawner: h.spawner }) as unknown as Record<string, unknown>;
  assert.equal(r.pilot, "pending");
  assert.deepEqual(h.started, [["paused", "T-2"]]);
  assert.deepEqual(queuedNotices(), [], "no line before the answer");
  // The tail, run by the child.
  await runWake(f.ctx, cfg, "T-2", "paused");
  assert.deepEqual(queuedNotices(), [pausedLine("T-2")]);
  const down = project(f.fake, [{ match: "-- hc get agent", stdout: '{"state":"finished","exit_code":0}' }]);
  await runWake(down.ctx, cfg, "T-3", "resumed");
  assert.equal(down.ctx.calls.some((c) => c.join(" ").includes("ensure") || c.join(" ").includes("start")), false);
  assert.deepEqual(down.humanRequests, []);
});

test("a replayed gesture answers already and wakes nobody twice", async () => {
  const h = held();
  const f = project(inControl({ human: { ...approved, already: false } }));
  await gesture(f.ctx, cfg, "approve", { id: "T-8", file: "spec", revision: 1, answerFirst: true }, null, { spawner: h.spawner });
  const again = project(inControl({ human: { ...approved, already: true } }));
  const r = await gesture(again.ctx, cfg, "approve", { id: "T-8", file: "spec", revision: 1, answerFirst: true }, null, { spawner: h.spawner }) as unknown as Record<string, unknown>;
  assert.equal(r.already, true);
  assert.deepEqual(h.started, [["wake", "T-8"]]);
});

test("the child runs the turns that joined it, once each, and gives the slot back", async () => {
  const f = project(inControl({ human: approved }));
  assert.equal(takeSlot("T-9", "wake", { again: true }), "started");
  assert.equal(takeSlot("T-9", "paused", { again: true }), "joined");
  await runWake(f.ctx, cfg, "T-9", "wake");
  assert.equal(f.humanRequests.filter((r) => r.op === "pilot-pass").length, 1);
  assert.equal(existsSync(join(apiDataDir(), "pilot-wakes", "T-9.again")), false);
  assert.equal(existsSync(join(apiDataDir(), "pilot-wakes", "T-9.run")), false);
});

test("the internal pilot-wake command refuses a kind or a ticket it does not know, before it reads anything", async () => {
  const { cmdPilotWake } = await import("../src/commands/internal/pilot-wake.ts");
  const f = project(inControl({ human: approved }));
  await assert.rejects(() => cmdPilotWake(f.ctx, "start", "T-1"));
  await assert.rejects(() => cmdPilotWake(f.ctx, "wake", "../T-1"));
  await assert.rejects(() => cmdPilotWake(f.ctx, undefined, undefined));
  assert.deepEqual(f.humanRequests, []);
});
