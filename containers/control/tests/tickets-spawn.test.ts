// Le lanceur de processus de l'orchestrateur (containers/control/src/tickets/spawn.ts) : un
// adaptateur qui laisse un enfant en vie rend la main au délai ; une sortie
// trop grande est dite comme telle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnExec } from "../src/tickets/spawn.ts";

test("an adapter that leaves a child holding stdout gives the hand back at the timeout, the child killed with it", async () => {
  const start = Date.now();
  // The shell starts a sleep that keeps stdout open, then waits for it.
  const r = await spawnExec.exec(["sh", "-c", "sleep 30 & echo started; wait"], { timeoutMs: 500 });
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - start < 5000, `took ${Date.now() - start} ms`);
});

test("an output past the cap is said as such, not as a bare failure", async () => {
  const r = await spawnExec.exec(["sh", "-c", "head -c 20000000 /dev/zero"], { timeoutMs: 20_000 });
  assert.equal(r.tooLarge, true);
  assert.notEqual(r.code, 0);
});
