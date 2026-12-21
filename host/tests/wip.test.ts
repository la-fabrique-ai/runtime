import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { checkWorktree } from "../src/services/incus/wip.ts";

test("a dirty tree is refused, and the diff is shown", async () => {
  const ctx = fakeContext({
    rules: [{ match: "status --porcelain", stdout: " M scripts/forge\n" }],
  });
  await assert.rejects(
    () => checkWorktree(ctx, "agent-x", "/workspace/.trees/cli"),
    /uncommitted changes[\s\S]*scripts\/forge/,
  );
});

test("a clean tree passes, and nothing else is probed", async () => {
  const ctx = fakeContext({ rules: [{ match: "status --porcelain", stdout: "" }] });
  await checkWorktree(ctx, "agent-x", "/workspace/.trees/cli");
  assert.equal(ctx.calls.length, 1);
});
