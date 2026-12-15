// Règle 7 : defaultVmCpus, lue par l'hôte et par le guide.
import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultVmCpus, hostCpuRange } from "../src/config/vm-cpus.ts";

test("defaultVmCpus leaves one CPU to the host", () => {
  assert.equal(defaultVmCpus(8), 7);
  assert.equal(defaultVmCpus(4), 3);
});

test("defaultVmCpus gives at least 1: two-CPU and one-CPU hosts", () => {
  assert.equal(defaultVmCpus(2), 1);
  assert.equal(defaultVmCpus(1), 1);
});

test("hostCpuRange: no range under 4 host CPUs", () => {
  for (const n of [1, 2, 3]) assert.equal(hostCpuRange(n), null);
});

test("hostCpuRange: CPU 0 stays with the host from 4 CPUs", () => {
  assert.equal(hostCpuRange(4), "1-3");
  assert.equal(hostCpuRange(8), "1-7");
});
