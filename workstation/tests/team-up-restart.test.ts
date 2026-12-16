// What forge team up leaves to do (T-22): VMs the host marked as waiting for a restart (`restart` of their
// status row, which forge-host writes and the console reads too). Rule 7: several VMs, one action; none, no block.
import { test } from "node:test";
import assert from "node:assert/strict";
import { restartActions } from "../src/commands/team/up.ts";
import { mergeActions, nextStepsBlock } from "../src/ui/next-steps.ts";
import type { LaptopHost } from "../src/services/host/state.ts";

const host = { name: "forge-local" } as LaptopHost;

test("two VMs waiting for a restart are one action naming the host, a free one gives no block", () => {
  const rows = [{ name: "e1", restart: "memory" }, { name: "e2", restart: "cpu, disk" }, { name: "e3" }];
  const merged = mergeActions(restartActions(host, rows));
  assert.equal(merged.length, 1);
  assert.equal(merged[0]!.command, "forge team up --host forge-local");
  assert.equal(merged[0]!.why!.length, 2);
  assert.deepEqual(nextStepsBlock(restartActions(host, [{ name: "e3" }])), []);
});
