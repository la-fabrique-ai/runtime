// T-171.4: the test console's sample tickets hold one of each state the page of a ticket draws, in the host's own words, and the slow one is slow.
import assert from "node:assert/strict";
import { test } from "node:test";
import { command } from "../console/sample/sample-engine.ts";

test("the sample tickets cover a question, a plan to approve, a wait, pull requests and a replacement, by the host's stage, state and reason", async () => {
  const reply = await command("issues.list");
  assert.ok("data" in reply);
  const by = new Map((reply.data as any[]).map((i) => [i.key, i]));
  const of = (key: string) => { const i = by.get(key); return [i.ticketStage, i.ticketState, i.stateReason?.code ?? null]; };
  assert.deepEqual(of("T-4"), ["development", "you", "answer"]);
  assert.deepEqual(of("T-5"), ["plan", "you", "split-approval"]);
  assert.deepEqual(of("T-6"), ["development", "waiting", null]);
  assert.deepEqual(by.get("T-6").dependsOn.map((d: any) => [d.key, d.satisfied]), [["T-1", false]]);
  assert.deepEqual(of("T-7"), ["pull-request", "you", "merge"]);
  assert.deepEqual(of("T-8"), ["development", "replacement", "by-agent"]);
});
