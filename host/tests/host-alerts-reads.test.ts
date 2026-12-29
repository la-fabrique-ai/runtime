import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { readStatus, readTickets } from "../src/workstation-api/reads.ts";
import { status } from "../src/commands/team/status.ts";
import { hostAlertsPath, writeHostAlerts } from "../src/services/project/host-alerts.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";
import { writeFileSync } from "node:fs";

// T-224.2 : les lectures (la liste, `status`, `forge team status`) rendent le résultat gardé de la surveillance de l'hôte et son âge ;
// elles ne lancent ni `df` ni `systemctl`, et un résultat absent, illisible ou trop vieux est une ligne de non-lecture, jamais une liste vide.
useHome();
const ALERT = "agent-executor-1's disk is 95% full (kept)";
const NOT_READ = /^host monitoring: /;
const setup = () => {
  const fake = inControl();
  fake.addInstance("agent-forge", "agent-executor-1", { status: "Running" });
  const f = project(fake, [{ match: "forge-team tickets", stdout: JSON.stringify({ tickets: [], problems: ["orchestrator line"] }) }]);
  return { ...f, p: loadConfig(configPath()).project! };
};
const ranHostCommands = (calls: string[][]) => calls.filter((c) => { const s = c.join(" "); return /\bdf\b/.test(s) || (s.includes("systemctl") && !s.includes("is-active")); }); // is-active : la sonde de l'orchestrateur, sans lien avec les alertes

test("the three readings return a fresh kept result as it is, and run no df or systemctl", async () => {
  const s = setup();
  writeHostAlerts([ALERT], new Date(Date.now() - 20_000));
  const list = await readTickets(s.ctx, s.p, {});
  assert.deepEqual(list.problems, [ALERT, "orchestrator line"]);
  assert.deepEqual((await readStatus(s.ctx, s.p)).hostAlerts?.lines, [ALERT]);
  assert.equal(await status(s.ctx, s.p, false, false), 0);
  assert.ok(s.ctx.out_lines.includes(ALERT));
  assert.ok(s.ctx.out_lines.some((l) => /^host alerts computed (19|20|21|22) s ago$/.test(l)), s.ctx.out_lines.join("\n"));
  assert.deepEqual(ranHostCommands(s.ctx.calls), []);
});

test("an absent, unreadable or too old result is a line of non-reading, never an empty list", async () => {
  const s = setup();
  const read = async () => [
    (await readTickets(s.ctx, s.p, {})).problems[0]!,
    (await readStatus(s.ctx, s.p)).hostAlerts!.lines[0]!,
  ];
  for (const line of await read()) assert.match(line, NOT_READ);
  writeHostAlerts([], new Date());
  writeFileSync(hostAlertsPath(), "{broken");
  for (const line of await read()) assert.match(line, NOT_READ);
  writeHostAlerts([ALERT], new Date(Date.now() - 7 * 60_000));
  const old = (await readTickets(s.ctx, s.p, {})).problems;
  assert.match(old[0]!, /not read for 7 minutes/);
  assert.equal(old[1], ALERT);
  await status(s.ctx, s.p, true, false);
  const json = JSON.parse(s.ctx.out_lines.at(-1)!) as { problems: string[] };
  assert.match(json.problems[0]!, /not read for 7 minutes/);
  assert.ok(json.problems.includes(ALERT));
  assert.deepEqual(ranHostCommands(s.ctx.calls), []);
});

test("--quick reads nothing of the monitoring", async () => {
  const s = setup();
  writeHostAlerts([ALERT], new Date());
  await status(s.ctx, s.p, false, true);
  assert.ok(!s.ctx.out_lines.some((l) => l.includes(ALERT) || NOT_READ.test(l) || l.startsWith("host alerts")));
});
