// Règle 7 : defaultVmCpus, lue par l'hôte et par le guide.
import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultVmCpus } from "../src/config/vm-cpus.ts";

test("defaultVmCpus leaves one CPU to the host and shares the rest", () => {
  assert.equal(defaultVmCpus(8, 1), 7);
  assert.equal(defaultVmCpus(8, 2), 3);
  assert.equal(defaultVmCpus(8, 4), 2);
});

test("defaultVmCpus gives at least 2, never more than the host, and 1 on a one-CPU host", () => {
  assert.equal(defaultVmCpus(8, 20), 2);
  assert.equal(defaultVmCpus(4, 1), 3);
  assert.equal(defaultVmCpus(2, 1), 2);
  assert.equal(defaultVmCpus(1, 1), 1);
  assert.equal(defaultVmCpus(1, 3), 1);
});
