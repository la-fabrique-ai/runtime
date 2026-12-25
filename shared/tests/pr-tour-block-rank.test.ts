// T-166 : the rank copy of the pull request block never falls back to normal for a level it does not know.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tourBlockPreview } from "../src/safe-text/pr-tour-block.ts";

test("a level outside the closed list is held as the highest, in the line of its step and in the head", () => {
  const block = tourBlockPreview({
    ticket: "T-1", ownerRepo: "o/r", testedCommit: "a".repeat(40), complete: true,
    steps: [{ title: "Plain", sensitivity: "low", files: ["a.ts"] }, { title: "Odd", sensitivity: "unknown" as never, files: ["b.ts"] }],
  }, 6000);
  assert.match(block, /Sensitivity of this pull request: high\./);
  assert.doesNotMatch(block, /unknown/);
});
