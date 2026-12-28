import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext, type FakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { diskProblems } from "../src/services/project/disk-state.ts";
import { hostReserveBytes } from "../src/services/project/team-memory.ts";

// T-208.1 : les `df` (et les `systemctl`) partent ensemble ; les lignes rendues sont celles de la boucle d'avant.
const cfg = parseConfig("/c.json", { project: { repositories: { web: { repo: "o/web" } }, executors: { count: 3 } } });
const df = (root: number, tmp: number) =>
  `Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/a 100 ${root} 1 ${root}% /\n/dev/b 100 ${tmp} 1 ${tmp}% /tmp\n`;

// Un contexte dont chaque appel qui contient `what` reste en vol un tour : `peak` dit combien l'étaient ensemble.
function watched(base: FakeContext, what: string) {
  const state = { inFlight: 0, peak: 0 };
  const ctx: FakeContext = { ...base, exec: async (argv, o) => {
    if (!argv.join(" ").includes(what)) return base.exec(argv, o);
    state.inFlight++;
    state.peak = Math.max(state.peak, state.inFlight);
    await new Promise((r) => setImmediate(r));
    try { return await base.exec(argv, o); } finally { state.inFlight--; }
  } };
  return { ctx, state };
}
function host(rules: { match: string; stdout?: string; code?: number; timedOut?: boolean }[]) {
  const fake = FakeIncus.withRuntime();
  for (const n of [1, 2, 3]) fake.addInstance("agent-forge", `agent-executor-${n}`, { status: "Running" });
  return fakeContext({ incus: fake, rules });
}

test("the df calls of the running executors start together; the lines keep the executors' order", async () => {
  const { ctx, state } = watched(host([
    { match: "agent-executor-1 -- df -Pi", stdout: df(95, 10) }, { match: "agent-executor-2 -- df -P ", stdout: df(10, 91) },
    { match: "agent-executor-3 -- df -Pi", stdout: df(10, 99) }, { match: "df", stdout: df(10, 10) },
  ]), "df");
  const lines = await diskProblems(ctx, cfg);
  assert.equal(state.peak, 6);
  assert.deepEqual(lines.map((l) => l.split(" is ")[0]), ["agent-executor-1's inodes", "agent-executor-2's disk", "agent-executor-3's inodes"]);
});

test("a df that fails or times out is skipped and the others still answer", async () => {
  const { ctx } = watched(host([
    { match: "agent-executor-1 -- df", code: 1 }, { match: "agent-executor-2 -- df", timedOut: true, stdout: df(99, 99) },
    { match: "agent-executor-3 -- df -Pi", stdout: df(10, 92) }, { match: "df", stdout: df(10, 10) },
  ]), "df");
  const lines = await diskProblems(ctx, cfg);
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /agent-executor-3's inodes is 92% full/);
});

test("the two systemctl reads of the reserve start together and add up as before", async () => {
  const { ctx, state } = watched(fakeContext({ rules: [{ match: "system.slice", stdout: "1000\n" }, { match: "user.slice", stdout: "500\n" }] }), "systemctl");
  assert.equal(await hostReserveBytes(ctx), 1500);
  assert.equal(state.peak, 2);
});
