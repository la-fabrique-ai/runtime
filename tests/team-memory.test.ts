import { test } from "node:test";
import assert from "node:assert/strict";
import { parseConfig } from "../cli/lib/config.ts";
import { memoryWarning } from "../cli/lib/team-memory.ts";

const GIB = 2 ** 30;
const cfg = (control: unknown) => parseConfig("/c.json", {
  limits: { memory: "8GiB" },
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 2, memory: "2GiB" }, control },
});

// project.control.memory is the control container's limit, and enters the sum.
test("control.memory enters the warning's sum instead of the profile's limit", () => {
  // 2 + 2 + 2 GiB fit in 8 GiB less 1 kept.
  assert.equal(memoryWarning(cfg({ memory: "2GiB" }), 1 * GIB, 8 * GIB), null);
  // Without it the control container takes the profile's 8 GiB.
  assert.match(memoryWarning(cfg(undefined), 1 * GIB, 8 * GIB) ?? "", /12\.0 GiB/);
});
