import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { Journal } from "../src/container-api/journal.ts";
import { serveApi } from "../src/container-api/server.ts";
import { startHostWatch } from "../src/container-api/host-watch.ts";
import { hostAlertsPath, readHostAlerts } from "../src/services/project/host-alerts.ts";
import type { ApiDeps } from "../src/container-api/missions.ts";

const cfg = parseConfig("/c.json", { project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 } } });
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "forge-watch-"));
  process.env.XDG_DATA_HOME = join(root, "d");
  process.env.FORGE_API_RUNTIME = join(root, "run");
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  delete process.env.XDG_DATA_HOME;
  delete process.env.FORGE_API_RUNTIME;
});

const deps = (): ApiDeps => ({ ctx: fakeContext({ incus: FakeIncus.withRuntime() }), cfg, journal: Journal.open(join(root, "j.jsonl")), secrets: [], now: () => new Date() });
const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("the service computes at start, keeps the result, and the timer recomputes", async () => {
  const stop = new AbortController();
  const served = serveApi({ ...deps(), hostWatchMs: 20 }, stop.signal);
  for (let i = 0; i < 100 && !existsSync(hostAlertsPath()); i++) await tick(10);
  const first = readHostAlerts();
  assert.ok(first.read);
  const at = first.computedAt;
  let again: ReturnType<typeof readHostAlerts> = first;
  for (let i = 0; i < 100 && (!again.read || again.computedAt === at); i++) { await tick(10); again = readHostAlerts(); }
  assert.ok(again.read && again.computedAt !== at);
  assert.deepEqual(JSON.parse(readFileSync(hostAlertsPath(), "utf8")).lines, []);
  stop.abort();
  await served;
});

test("the timer never overlaps two computations and survives a failing one", async () => {
  const stop = new AbortController();
  let running = 0, peak = 0, calls = 0;
  const errs: string[] = [];
  const d = deps();
  d.ctx.err = (l: string) => { errs.push(l); };
  const off = startHostWatch(d, stop.signal, 5, async () => {
    calls++; running++; peak = Math.max(peak, running);
    await tick(30);
    running--;
    if (calls === 1) throw new Error("df hung");
  });
  await tick(150);
  off();
  assert.equal(peak, 1);
  assert.ok(calls >= 2, "a failure does not stop the timer");
  assert.ok(errs.some((e) => e.includes("df hung")));
});

test("a slow computation does not hold back the waiting-executors timer", async () => {
  const stop = new AbortController();
  const d = deps();
  const ticks: number[] = [];
  // Le calcul ne rend jamais : le minuteur des exécuteurs en attente (lecture des instances) continue de tourner.
  const real = d.ctx.exec.bind(d.ctx);
  let blocked = false;
  d.ctx.exec = (async (...a: Parameters<typeof real>) => { if (!blocked) { blocked = true; await new Promise(() => {}); } ticks.push(Date.now()); return real(...a); }) as typeof real;
  const served = serveApi({ ...d, hostWatchMs: 1_000_000, waitingRetryMs: 10 }, stop.signal);
  await tick(150);
  stop.abort();
  await served;
  assert.ok(ticks.length >= 1, "the waiting timer ran while the watch was blocked");
});

test("the service as forge api serve builds it (no hostWatchMs) starts the watch; 0 does not", async () => {
  for (const [hostWatchMs, started] of [[undefined, true], [0, false]] as const) {
    const stop = new AbortController();
    const d = deps();
    const served = serveApi({ ...d, ...(hostWatchMs === undefined ? {} : { hostWatchMs }) }, stop.signal);
    for (let i = 0; i < 30 && !existsSync(hostAlertsPath()); i++) await tick(10);
    assert.equal(existsSync(hostAlertsPath()), started, `hostWatchMs ${hostWatchMs}`);
    stop.abort();
    await served;
    rmSync(hostAlertsPath(), { force: true });
  }
});
