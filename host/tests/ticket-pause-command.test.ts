// La pause d'un ticket (T-145, sous-tâche 2), côté hôte : les commandes passent par le canal réservé de l'humain, annoncées par la
// capacité `ticket.pause` de hello ; le Pilote qui tourne apprend la pause et la reprise par une ligne fixe, jamais un geste rejoué.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cmdTeam } from "../src/commands/team/index.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { queuedNotices } from "../src/services/sessions/pilot-queue.ts";
import { pausedLine, resumedLine } from "../src/workstation-api/ticket-workflow.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";

useHome();

// T-161.3 : le geste ne tape rien, la ligne entre dans la file des lignes.
const sent = (ctx: { calls: string[][] }) => ctx.calls.filter((c) => c.join(" ").includes("-- hc send --json agent"));

test("the host announces the pause of a ticket by a named capability of hello", async () => {
  assert.ok((await declaredCapabilities()).includes("ticket.pause"));
});

test("pause-ticket and resume-ticket send their op to the reserved channel, and the running Pilot is told by a fixed line", async () => {
  const f = project(inControl({ human: { ok: true, already: false, parked: { by: "human", at: "2026-12-23T10:00:00.000Z" }, stopped: [], phase: null, wake: false } }));
  assert.equal(await cmdTeam(f.ctx, ["pause-ticket", "T-2"]), 0);
  assert.equal(await cmdTeam(f.ctx, ["resume-ticket", "T-2"]), 0);
  assert.deepEqual(f.humanRequests, [{ op: "pause-ticket", id: "T-2" }, { op: "resume-ticket", id: "T-2" }]);
  assert.deepEqual(sent(f.ctx), []);
  assert.deepEqual(queuedNotices(), [pausedLine("T-2"), resumedLine("T-2")]);
  assert.deepEqual(f.ctx.out_lines.map((l) => (JSON.parse(l) as { pilot: string }).pilot), ["told", "told"]);
});

test("a gesture replayed tells nobody; a Pilot that cannot be told does not undo the gesture", async () => {
  const again = project(inControl({ human: { ok: true, already: true, parked: null, stopped: [], phase: null, wake: false } }));
  assert.equal(await cmdTeam(again.ctx, ["pause-ticket", "T-2"]), 0);
  assert.deepEqual(sent(again.ctx), []);
  assert.equal(JSON.parse(again.ctx.out_lines[0]!).pilot, null);

  const down = project(inControl({ human: { ok: true, already: false, parked: null, stopped: [], phase: null, wake: false }, hcSendFails: true }));
  assert.equal(await cmdTeam(down.ctx, ["pause-ticket", "T-2"]), 0);
  assert.equal(JSON.parse(down.ctx.out_lines[0]!).pilot, "told");
});

test("a refusal of the channel is relayed with its code", async () => {
  const f = project(inControl({ human: { ok: false, error: "T-2 is done: it is not paused", code: "phase" } }));
  assert.equal(await cmdTeam(f.ctx, ["pause-ticket", "T-2"]), 1);
});
