import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { readStatus } from "../src/workstation-api/reads.ts";
import { hostAlertsPath, writeHostAlerts } from "../src/services/project/host-alerts.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { statusResult } from "../../shared/src/workstation-api/results.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";
import { writeFileSync } from "node:fs";

// T-225.1 : `status` rend les alertes de l'hôte gardées dans un champ optionnel que `hello` annonce ; `problems` reste celui d'avant.
useHome();
const setup = () => {
  const f = project(inControl(), []);
  return { ...f, p: loadConfig(configPath()).project! };
};

test("hello announces the capability of the status field", async () => {
  assert.ok((await declaredCapabilities()).includes("status.host-alerts"));
});

test("status carries the kept alerts and their instant, and leaves problems as before", async () => {
  const s = setup();
  const at = new Date(Date.now() - 20_000);
  writeHostAlerts(["disk is 95% full"], at);
  const r = await readStatus(s.ctx, s.p);
  assert.deepEqual(r.hostAlerts, { lines: ["disk is 95% full"], computedAt: at.toISOString() });
  assert.equal(r.problems, null);
});

test("a too old, absent or unreadable result is a line of non-reading, never an empty list", async () => {
  const s = setup();
  assert.match((await readStatus(s.ctx, s.p)).hostAlerts!.lines[0]!, /^host monitoring: /);
  assert.equal((await readStatus(s.ctx, s.p)).hostAlerts!.computedAt, null);
  const at = new Date(Date.now() - 7 * 60_000);
  writeHostAlerts(["kept"], at);
  const old = (await readStatus(s.ctx, s.p)).hostAlerts!;
  assert.match(old.lines[0]!, /not read for 7 minutes/);
  assert.equal(old.lines[1], "kept");
  assert.equal(old.computedAt, at.toISOString());
  writeFileSync(hostAlertsPath(), "{broken");
  assert.match((await readStatus(s.ctx, s.p)).hostAlerts!.lines[0]!, /unreadable/);
});

test("the station's decoder reads a status without the field, and refuses a malformed one", () => {
  const base = { members: [], problems: null, tickets: null };
  assert.equal(statusResult.safeParse(base).success, true, "an older host");
  assert.equal(statusResult.safeParse({ ...base, hostAlerts: { lines: ["a"], computedAt: null } }).success, true);
  assert.equal(statusResult.safeParse({ ...base, hostAlerts: { lines: "a", computedAt: null } }).success, false);
  assert.equal(statusResult.safeParse({ ...base, hostAlerts: { lines: [1], computedAt: null } }).success, false);
  assert.equal(statusResult.safeParse({ ...base, hostAlerts: { lines: [] } }).success, false);
});
