// `forge-host team accept-ticket` (T-155) : sans `confirm` une lecture part au canal réservé de l'humain, avec le verbe
// `accept-refusal` ; l'acceptation porte le verdict lu et `confirm` ; le refus du canal est relayé. Règle 2 (contrat avec le canal).
import { test } from "node:test";
import assert from "node:assert/strict";
import { cmdTeam } from "../src/commands/team/index.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";

useHome();

test("a read sends the verb alone; an acceptance sends the verdict it read and confirm", async () => {
  const f = project(inControl({ human: { ok: true, confirmed: false, event: 4, defects: [] } }));
  assert.equal(await cmdTeam(f.ctx, ["accept-ticket", "T-2"]), 0);
  assert.equal(await cmdTeam(f.ctx, ["accept-ticket", "T-2", "4", "confirm"]), 0);
  assert.deepEqual(f.humanRequests, [{ op: "accept-refusal", id: "T-2" }, { op: "accept-refusal", id: "T-2", verdict: 4, confirm: true }]);
});

test("an acceptance without the verdict or without confirm is not sent, and a refusal of the channel is relayed", async () => {
  const f = project(inControl({ human: { ok: true } }));
  await assert.rejects(() => cmdTeam(f.ctx, ["accept-ticket", "T-2", "confirm"]));
  await assert.rejects(() => cmdTeam(f.ctx, ["accept-ticket", "T-2", "4"]));
  assert.deepEqual(f.humanRequests, []);
  const refused = project(inControl({ human: { ok: false, error: "verdict 3 is not the last verdict", code: "stale" } }));
  assert.equal(await cmdTeam(refused.ctx, ["accept-ticket", "T-2", "3", "confirm"]), 1);
});
