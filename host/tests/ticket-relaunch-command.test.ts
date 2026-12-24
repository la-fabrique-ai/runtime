// `forge-host team relaunch-ticket` (T-155) : la consigne lue sur stdin part au canal réservé de l'humain, avec le verbe et le
// texte ; un refus du canal est relayé avec son code. Une consigne vide n'est pas envoyée.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cmdTeam } from "../src/commands/team/index.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";

useHome();

test("the instruction read on stdin goes to the reserved channel with the verb relaunch-ticket", async () => {
  const f = project(inControl({ human: { ok: true, already: false, fixes: ["T-2.3"], phase: null, wake: false } }));
  assert.equal(await cmdTeam(f.ctx, ["relaunch-ticket", "T-2"], { stdin: async () => "Try the cache first.\n" }), 0);
  assert.deepEqual(f.humanRequests, [{ op: "relaunch-ticket", id: "T-2", text: "Try the cache first." }]);
});

test("an empty instruction is not sent, and a refusal of the channel is relayed", async () => {
  const f = project(inControl({ human: { ok: true } }));
  await assert.rejects(() => cmdTeam(f.ctx, ["relaunch-ticket", "T-2"], { stdin: async () => " \n" }), /reads the instruction on stdin/);
  assert.deepEqual(f.humanRequests, []);
  const refused = project(inControl({ human: { ok: false, error: "T-2 is not held after three refusals of the QA", code: "phase" } }));
  assert.equal(await cmdTeam(refused.ctx, ["relaunch-ticket", "T-2"], { stdin: async () => "x" }), 1);
});
