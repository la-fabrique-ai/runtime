import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { mirrorTips } from "../src/workstation-api/reads.ts";

// Boundary (rule 1): for-each-ref reads its arguments as patterns, and a base branch name comes from
// ticket data. A ref with a pattern character is never passed to git, so it cannot read another branch's tip.
test("mirrorTips never asks git for a ref that carries a pattern character", async () => {
  const ctx = fakeContext({ rules: [{ match: "for-each-ref", stdout: "aaa refs/heads/main\n" }] });
  const tips = await mirrorTips(ctx, "/m.git", ["refs/heads/main", "refs/heads/*", "refs/heads/a?", "refs/heads/[a]", "refs/heads/a\\b"]);
  assert.deepEqual(tips.get("refs/heads/main"), "aaa");
  const asked = ctx.calls.flat().filter((a) => a.startsWith("refs/heads/"));
  assert.deepEqual(asked, ["refs/heads/main"]);
});

test("mirrorTips with only pattern refs does not run git", async () => {
  const ctx = fakeContext({ rules: [] });
  assert.equal((await mirrorTips(ctx, "/m.git", ["refs/heads/*"])).size, 0);
  assert.deepEqual(ctx.calls, []);
});
