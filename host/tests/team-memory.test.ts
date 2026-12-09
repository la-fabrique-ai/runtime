import { test } from "node:test";
import assert from "node:assert/strict";
import { parseConfig } from "../src/services/config/config.ts";
import { memoryWarning } from "../src/services/project/team-memory.ts";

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

test("the warning names only the limits the config leaves to the profile (#191)", () => {
  // executors.memory is set (2 GiB), control.memory is not.
  const w = memoryWarning(cfg(undefined), 1 * GIB, 8 * GIB) ?? "";
  assert.doesNotMatch(w, /Without project\.executors\.memory/);
  assert.match(w, /without project\.control\.memory/i);
});
