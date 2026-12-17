import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSquadPauseRead, SquadPause } from "../src/studio/squad-pause.ts";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "forge-squad-pause-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const credential = join(dir, ".token");
  writeFileSync(credential, "jiroo_pat_test", { mode: 0o600 });
  const settings = { origin: "https://studio.example", backlog: "PLAN", epic: "PLAN-2", repository: "demo", credential };
  const file = join(dir, "state", "studio-squad.json");
  const pause = new SquadPause(file);
  const urls: string[] = [];
  let reply: () => Response = () => new Response("{}", { status: 500 });
  const send = (async (url: URL) => { urls.push(String(url)); return reply(); }) as typeof fetch;
  const read = createSquadPauseRead(settings, pause, send, () => {});
  return { pause, file, urls, read, setReply: (r: () => Response) => { reply = r; } };
}
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const squad = (paused: unknown) => json(200, { squad: { devAgents: 2, agents: 8, people: [], paused } });

test("the squad's pause is read from the project's squad and kept across a restart", async (t) => {
  const f = fixture(t);
  assert.equal(f.pause.paused(), true, "nothing starts before the first read");
  f.setReply(squad({ at: "2026-12-09T10:00:00.000Z", by: "Claire Martin" }));
  assert.deepEqual((await f.read()).problems, []);
  assert.equal(f.urls[0], "https://studio.example/api/v1/backlogs/PLAN/squad");
  assert.equal(f.pause.paused(), true);
  assert.equal(new SquadPause(f.file).paused(), true, "kept");
  f.setReply(squad(null));
  await f.read();
  assert.equal(f.pause.paused(), false);
});

test("a failed read keeps the known pause; a Studio without squad is never paused", async (t) => {
  const f = fixture(t);
  f.setReply(squad({ at: "2026-12-09T10:00:00.000Z", by: null }));
  await f.read();
  f.setReply(json(503, {}));
  assert.match((await f.read()).problems[0]!, /Studio squad/);
  assert.equal(f.pause.paused(), true);
});

// A bug that happened: a 404 (a renamed backlog) was read as "no squad" and lifted the pause.
test("a 404 never lifts the pause: the known state is kept and a problem says what to do", async (t) => {
  const f = fixture(t);
  f.setReply(squad({ at: "2026-12-09T10:00:00.000Z", by: null }));
  await f.read();
  f.setReply(json(404, {}));
  const pass = await f.read();
  assert.equal(f.pause.paused(), true);
  assert.match(pass.problems[0]!, /forge connect studio/);
  f.setReply(squad(null));
  assert.deepEqual((await f.read()).problems, []);
  assert.equal(f.pause.paused(), false, "a reply that says so lifts it");
});
