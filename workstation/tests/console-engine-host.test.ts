// The helper that calls the engine in the test's own process (tests/console-engine-host.ts): what one test leaves in the
// engine's memory is not seen by the next, and the engine a console starts keeps the spacing of production. The two tests
// of isolation run one after the other on the same host alias: the second would meet the first's gate or list if anything stayed.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { runtime } from "./console-fixture.ts";

const line = (id: string) => ({ id, title: "Ticket " + id, status: "dev", priority: 0, waiting: 0, held: false, lastQa: null, prs: [], problems: [],
  subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 } });

describe("two tests of one suite do not see each other's engine", () => {
  test("first: a host that does not answer is blocked by the engine's gate, and a list is kept for the search", async (t) => {
    const r = runtime(t);
    r.put("tickets", { problems: [], tickets: [line("T-1")] });
    assert.equal((await r.action("issues.list", { all: true })).data.length, 1);
    writeFileSync(r.path("offline"), "");
    assert.match((await r.action("issues.list", {})).error.message, /ne répond pas/);
  });

  test("second: the same host alias answers, and the search reads its own list, not the first test's", async (t) => {
    const r = runtime(t);
    r.put("tickets", { problems: [], tickets: [line("T-2")] });
    assert.equal((await r.action("issues.list", {})).data[0].key, "T-2");
    const { data } = await r.action("issues.search", { text: "T-2" });
    assert.deepEqual(data.hits.map((h: { key: string }) => h.key), ["T-2"]);
  });

  test("a gesture of one test leaves the process environment as it found it", async (t) => {
    const before = [process.env.PATH, process.env.FORGE_HOME, process.env.XDG_CONFIG_HOME, process.env.FORGE_CONSOLE_HOME];
    await runtime(t).action("issues.list", {});
    assert.deepEqual([process.env.PATH, process.env.FORGE_HOME, process.env.XDG_CONFIG_HOME, process.env.FORGE_CONSOLE_HOME], before);
  });
});

// The proof is the process: the engine the console starts takes no setting of the tests' (no variable, no argument, no
// answer reaches it), so two reads of a host that are not over an open session start a second apart (SPACING_MS, T-6).
test("the engine process the console starts spaces two reads of a host by a second", async (t) => {
  const r = runtime(t);
  const started = Date.now();
  const reply = await r.processAction("issues.list", {});
  assert.ok(reply.data, JSON.stringify(reply));
  const reads = r.calls().filter((c) => c.verb !== "hello");
  assert.ok(reads.length >= 2, "the gesture reads the host twice");
  assert.ok(Date.now() - started >= 1000, `${Date.now() - started} ms`);
});

test("the engine process answers one line on stdout from its payload on stdin, and exits 1 on an error reply", async (t) => {
  const r = runtime(t);
  const run = (payload: object) => new Promise<{ code: number; out: string }>((resolve) => {
    const child = execFile(process.execPath, [join(import.meta.dirname, "../console/engine/cli.ts"), "issues.list"],
      { cwd: r.path(), env: { FORGE_CONSOLE_HOME: r.path(), XDG_CONFIG_HOME: r.path("config"), FORGE_HOME: r.path(), PATH: r.path("bin") + ":/usr/bin:/bin" } },
      (error, out) => resolve({ code: error ? Number((error as { code?: number }).code) : 0, out }));
    child.stdin!.end(JSON.stringify(payload));
  });
  const good = await run({});
  assert.equal(good.code, 0);
  assert.equal(good.out.trim().split("\n").length, 1);
  assert.ok(JSON.parse(good.out).data);
  const bad = await run({ host: "not a host!" });
  assert.equal(bad.code, 1);
  assert.ok(JSON.parse(bad.out).error);
});
