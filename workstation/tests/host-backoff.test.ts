import { test } from "node:test";
import assert from "node:assert/strict";
import { HostGate, retryDelayMs, RETRY_LADDER_MS, SPACING_MS } from "../src/services/host/backoff.ts";
// @ts-expect-error: a JavaScript module, not typed
import { retryDelayMs as barDelay, shouldPoll } from "../console/forge-bar/logic.js";

test("retryDelayMs: grows with the failures and is bounded (2 s, 5 s, 15 s, 60 s, then 60 s)", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 50].map(retryDelayMs), [0, 2000, 5000, 15000, 60000, 60000, 60000]);
});

test("the bar's copy of the ladder is the same one", () => {
  for (let n = 0; n < 8; n++) assert.equal(barDelay(n), retryDelayMs(n));
  assert.equal(RETRY_LADDER_MS.length, 4);
});

test("the bar waits for the ladder after failed polls, never less than 30 s", () => {
  const t = 1_000_000;
  assert.equal(shouldPoll(false, t - 31_000, t, 0), true);
  assert.equal(shouldPoll(false, t - 31_000, t, 4), false);
  assert.equal(shouldPoll(false, t - 61_000, t, 9), true);
});

test("HostGate: a failed host is blocked for the ladder's delay, a success lifts it", () => {
  let now = 0;
  const gate = new HostGate(() => now);
  assert.equal(gate.blockedFor("a"), 0);
  gate.failed("a");
  assert.equal(gate.blockedFor("a"), 2000);
  assert.equal(gate.blockedFor("b"), 0);
  now = 2000;
  assert.equal(gate.blockedFor("a"), 0);
  gate.failed("a");
  assert.equal(gate.blockedFor("a"), 5000);
  gate.succeeded("a");
  assert.equal(gate.blockedFor("a"), 0);
  gate.failed("a");
  assert.equal(gate.blockedFor("a"), 2000);
  // Several reads in flight failing together are one failure, not three steps of the ladder.
  gate.failed("a");
  gate.failed("a");
  assert.equal(gate.blockedFor("a"), 2000);
});

test("HostGate: sessions of one host start a second apart, other hosts are not delayed", () => {
  let now = 10_000;
  const gate = new HostGate(() => now);
  assert.deepEqual([gate.reserve("a"), gate.reserve("a"), gate.reserve("a")], [0, SPACING_MS, 2 * SPACING_MS]);
  assert.equal(gate.reserve("b"), 0);
  now += 5000;
  assert.equal(gate.reserve("a"), 0);
});
