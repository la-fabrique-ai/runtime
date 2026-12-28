import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { readTickets } from "../src/workstation-api/reads.ts";
import { startTrace, TRACE_THRESHOLD_MS } from "../src/workstation-api/list-trace.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";

// T-208.2 : la trace de durée de `tickets.list` : une ligne au-delà du seuil, bornée en débit, forcée pour une mesure, et
// qui ne porte que des noms d'étapes et des entiers. L'horloge est injectée : rien n'attend.
useHome();
const counts = { executors: 2, repositories: 1, tickets: 3 };
function clock() { let t = 0; return { now: () => t, tick: (n: number) => { t += n; } }; }
function run(c: ReturnType<typeof clock>, ctx: ReturnType<typeof fakeContext>, lines: string[], took: number, force = false) {
  const tr = startTrace({ now: c.now, force: () => force, write: (_c, l) => { lines.push(l); } });
  tr.time("control", () => { c.tick(took); });
  tr.finish(ctx, counts);
}

test("a read under the threshold writes nothing; one over it writes one line of stage durations", () => {
  const c = clock(); const ctx = fakeContext({}); const lines: string[] = [];
  run(c, ctx, lines, TRACE_THRESHOLD_MS - 1);
  assert.deepEqual(lines, []);
  c.tick(5_000);
  run(c, ctx, lines, TRACE_THRESHOLD_MS + 200);
  assert.deepEqual(lines, ["tickets.list trace: total=1200ms control=1200ms mirrors=0ms members=0ms memory=0ms disk=0ms assembly=0ms executors=2 repositories=1 tickets=3 skipped=0"]);
});

test("at most one line a second: the others are counted and the next line says how many", () => {
  // Trois lectures lentes en même temps (une session en tient jusqu'à 16) finissent dans la même seconde.
  const c = clock(); const ctx = fakeContext({}); const lines: string[] = [];
  const write = (_c: unknown, l: string) => { lines.push(l); };
  const reads = [1, 2, 3].map(() => startTrace({ now: c.now, force: () => false, write }));
  c.tick(2_000);
  for (const r of reads) r.finish(ctx, counts);
  assert.equal(lines.length, 1);
  const later = startTrace({ now: c.now, force: () => false, write });
  c.tick(2_000);
  later.finish(ctx, counts);
  assert.equal(lines.length, 2);
  assert.match(lines[1]!, /skipped=2$/);
});

test("the measure flag writes a fast read, every read", () => {
  const c = clock(); const ctx = fakeContext({}); const lines: string[] = [];
  run(c, ctx, lines, 10, true);
  run(c, ctx, lines, 10, true);
  assert.equal(lines.length, 2);
  assert.match(lines[0]!, /total=10ms/);
});

// Une configuration piégée : ni un titre de ticket, ni un nom d'exécuteur, ni un chemin ne sort dans la ligne.
test("the line of a real read holds no ticket id, title, executor name or path", async () => {
  const fake = inControl();
  fake.addInstance("agent-forge", "agent-executor-1", { status: "Running" });
  const f = project(fake, [{ match: "forge-team tickets", stdout: JSON.stringify({ tickets: [{ id: "T-SECRET-9", title: "TITLE-TRAP /srv/trap/path", repoPath: "/srv/trap/path" }], problems: [] }) }]);
  const lines: string[] = [];
  const c = clock();
  const before = loadConfig(configPath()).project!;
  const out = await readTickets(f.ctx, before, { }, { now: c.now, force: () => true, write: (_c, l) => { lines.push(l); } });
  assert.deepEqual(Object.keys(out).sort(), ["awaitingReview", "problems", "tickets"]);
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /^tickets\.list trace: total=\d+ms control=\d+ms mirrors=\d+ms members=\d+ms memory=\d+ms disk=\d+ms assembly=\d+ms executors=1 repositories=0 tickets=1 skipped=0$/);
  for (const trap of ["T-SECRET", "TITLE-TRAP", "/srv", "agent-executor"]) assert.ok(!lines[0]!.includes(trap), trap);
});
