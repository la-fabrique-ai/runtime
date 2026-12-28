import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { home, useHome } from "../../tests/lib/control-fixture.ts";
import { DISK_STATE_TTL_MS, keptDiskProblems } from "../src/services/project/disk-state.ts";
import { currentMemoryProblems } from "../src/services/project/memory-state.ts";
import { join } from "node:path";

// T-208.1 : les lignes de problèmes de disque se gardent DISK_STATE_TTL_MS dans la mémoire du processus, par contexte (une session) ;
// l'horloge est injectée, rien n'attend.
useHome();
const df = (n: number) => `Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/a 100 ${n} 1 ${n}% /\n`;
function setup() {
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({ project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 } } }));
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", "agent-executor-1", { status: "Running" });
  let used = 95;
  const ctx = fakeContext({ incus: fake, rules: [{ match: "df", reply: () => ({ stdout: df(used) }) }] });
  return { ctx, set: (n: number) => { used = n; }, dfs: () => ctx.calls.filter((c) => c.includes("df")).length };
}
const t0 = new Date("2026-12-28T10:00:00Z");
const at = (ms: number) => new Date(t0.getTime() + ms);

test("a second read within the TTL runs no df and returns the same lines; after it, df runs again", async () => {
  const s = setup();
  const first = await keptDiskProblems(s.ctx, undefined, t0);
  assert.equal(first.length, 2);
  const n = s.dfs();
  s.set(10);
  assert.deepEqual(await keptDiskProblems(s.ctx, undefined, at(DISK_STATE_TTL_MS - 1)), first);
  assert.equal(s.dfs(), n);
  assert.deepEqual(await keptDiskProblems(s.ctx, undefined, at(DISK_STATE_TTL_MS)), []);
  assert.ok(s.dfs() > n);
});

test("another session (another context) computes its own", async () => {
  const a = setup();
  await keptDiskProblems(a.ctx, undefined, t0);
  const b = setup();
  assert.equal((await keptDiskProblems(b.ctx, undefined, at(1))).length, 2);
  assert.ok(b.dfs() > 0);
});

test("memory problems are never kept", async () => {
  const s = setup();
  await currentMemoryProblems(s.ctx);
  const n = s.ctx.calls.filter((c) => c.join(" ").includes("systemctl")).length;
  await currentMemoryProblems(s.ctx);
  assert.equal(s.ctx.calls.filter((c) => c.join(" ").includes("systemctl")).length, 2 * n);
});
