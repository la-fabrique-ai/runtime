// The new console's client of the engine (screen-next/engine/): a second copy of the file protocol of engine/spool.ts, because a module
// imports nothing from outside its folder. This file is the contract between the two: the names, the token, the delays, then both sides run
// together over one folder. It also holds the write registry (one write at a time, an unknown outcome read back first).
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Daemon, type Host } from "../console/engine/daemon.ts";
import { ALIVE_MS, ALIVE_STALE_MS as SPOOL_STALE, BEAT_MS as SPOOL_BEAT, COMMAND_MARK, FILES, IDLE_MS, parseRequest, reqFile as spoolReq, resFile as spoolRes, V as SPOOL_V } from "../console/engine/spool.ts";
import { EngineLink, codeVerdict } from "../console/screen-next/engine/link.ts";
import { ALIVE_FILE, ALIVE_STALE_MS, BEAT_MS, beatFile, reqFile, request, resFile, V } from "../console/screen-next/engine/protocol.ts";
import { Writes, type Reply } from "../console/screen-next/engine/writes.ts";

test("the module's copy of the protocol names the same files, version, token field and delays as engine/spool.ts", () => {
  assert.equal(V, SPOOL_V);
  assert.equal(ALIVE_FILE, FILES.alive);
  assert.equal(reqFile("a-1"), spoolReq("a-1"));
  assert.equal(resFile("a-1"), spoolRes("a-1"));
  assert.equal(ALIVE_STALE_MS, SPOOL_STALE);
  assert.equal(BEAT_MS, SPOOL_BEAT);
  assert.ok(beatFile("v").startsWith("beat-"), "the engine looks at files named beat-*");
  // A request the module writes is one the engine's parser takes, with the token of the engine it is for.
  const parsed = parseRequest(reqFile("a-1"), request("a-1", "tok", "team.list", { x: 1 }));
  assert.deepEqual(parsed, { v: 1, id: "a-1", engine: "tok", action: "team.list", payload: { x: 1 } });
});

// ---------------------------------------------------------------- both sides over one folder

type World = { now: number; running: Map<number, string> };
const OURS = `node /x/engine/${COMMAND_MARK} /home/h/engine`;
const host = (w: World, pid: number, token: string): Host => ({ now: () => w.now, sleep: async () => {}, pid, token, alive: (p) => w.running.has(p), command: (p) => w.running.get(p) ?? null, kill: (p) => { w.running.delete(p); } });

function pair(t: TestContext, handler: (action: string, json: string) => Promise<unknown>) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "mc-next-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const w: World = { now: 1_000_000, running: new Map([[100, OURS]]) };
  const daemon = new Daemon(dir, handler, host(w, 100, "t1"));
  const io = {
    exec: async () => {}, now: () => w.now,
    read: async (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : null),
    write: async (p: string, text: string, expected: string | null) => {
      const current = existsSync(p) ? readFileSync(p, "utf8") : null;
      if (current !== expected) throw new Error("stale");
      writeFileSync(p, text);
    },
    sleep: async (ms: number) => { w.now += ms; daemon.scan(); await new Promise((r) => setImmediate(r)); daemon.tick(); },
  };
  return { dir, w, daemon, io, link: new EngineLink(io, dir, "/e/engine.sh", "v1") };
}

test("the module's link and the real engine answer each other over files; the beat keeps the engine and its silence lets it stop", async (t) => {
  const p = pair(t, async (action) => ({ data: action }));
  await p.daemon.claim(); p.daemon.tick();
  assert.deepEqual(await p.link.ask("team.list", {}, { write: false, timeoutMs: 60_000 }), { reply: { data: "team.list" } });
  // The module's beat is the one the engine counts: beating every BEAT_MS, the engine outlives IDLE_MS ten times over.
  for (let i = 0; i < (IDLE_MS / BEAT_MS) * 10; i++) { p.w.now += BEAT_MS; await p.link.beat(); if (i % (ALIVE_MS / BEAT_MS) === 0) assert.equal(p.daemon.tick(), "running"); }
  // Then it falls silent: the engine stops within the delay.
  let ticks = 0;
  while (p.daemon.tick() === "running") { p.w.now += ALIVE_MS; assert.ok(++ticks <= IDLE_MS / ALIVE_MS + 1, "it never stopped"); }
});

test("a write the engine took before it died is lost (never sent again); one it never took is sent to the next engine", async (t) => {
  const p = pair(t, async (action) => ({ data: action }));
  await p.daemon.claim(); p.daemon.tick();
  assert.equal(await p.link.ensure(), true);
  // The engine dies: no scan, no heartbeat; the request file stays on its desk, untaken.
  p.daemon.scan = () => {};
  p.daemon.tick = () => "running";
  let launched = 0;
  p.io.exec = async () => {
    launched++;
    p.w.running.set(200, OURS);
    rmSync(join(p.dir, FILES.pid)); rmSync(join(p.dir, FILES.alive));
    const next = new Daemon(p.dir, async (a) => ({ data: a + "!" }), host(p.w, 200, "t2"));
    await next.claim(); next.tick();
    p.io.sleep = async (ms: number) => { p.w.now += ms; next.scan(); await new Promise((r) => setImmediate(r)); next.tick(); };
  };
  assert.deepEqual(await p.link.ask("tickets.pause", {}, { write: true, timeoutMs: 600_000 }), { reply: { data: "tickets.pause!" } });
  assert.equal(launched, 1);
  // Taken by a dying engine: its file was renamed to run-<id>.json, so the request file is gone: the outcome is unknown.
  const q = pair(t, async () => { await new Promise(() => {}); return {}; });
  await q.daemon.claim(); q.daemon.tick();
  const asking = q.link.ask("tickets.pause", {}, { write: true, timeoutMs: 600_000 });
  while (!existsSync(join(q.dir, "run-v1-1.json"))) await q.io.sleep(30);
  q.daemon.scan = () => {}; q.daemon.tick = () => "running";
  rmSync(join(q.dir, FILES.alive));
  assert.deepEqual(await asking, { lost: true });
});

test("an engine that cannot start is not asked again at once, and the request is never sent", async (t) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "mc-next-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let now = 1_000_000, launches = 0;
  const link = new EngineLink({ exec: async () => { launches++; }, read: async () => null, write: async () => { throw new Error("must not write"); }, now: () => now, sleep: async (ms) => { now += ms; } }, dir, "/e/engine.sh", "v1");
  assert.deepEqual(await link.ask("team.list", {}, { write: false, timeoutMs: 60_000 }), { down: true });
  assert.deepEqual(await link.ask("team.list", {}, { write: false, timeoutMs: 60_000 }), { down: true });
  assert.equal(launches, 1);
});

test("the module says its code is older than the clone's from the engine's stamps, and says nothing it cannot compare", async () => {
  assert.equal(codeVerdict("a", { code: "b", now: "b" }), "screen");
  assert.equal(codeVerdict("b", { code: "a", now: "b" }), "engine");
  assert.equal(codeVerdict("a", { code: "a", now: "b" }), "both");
  assert.equal(codeVerdict(null, { code: "b", now: "b" }), "current");
  assert.equal(codeVerdict("a", null), "current");
  const files = new Map<string, string>();
  let now = 1_000_000;
  const io = { exec: async () => {}, read: async (p: string) => files.get(p) ?? null, write: async () => {}, now: () => now, sleep: async () => {} };
  const link = new EngineLink(io, "/d", "/e/engine.sh", "v1", "/m/code.json");
  assert.equal(await link.codeStatus(), null, "no engine up: nothing to compare");
  files.set("/d/engine.alive", JSON.stringify({ token: "t", at: now, code: "b", now: "b" }));
  assert.equal(await link.codeStatus(), "current", "no stamp installed: taken as current");
  files.set("/m/code.json", JSON.stringify({ stamp: "a" }));
  assert.equal(await link.codeStatus(), "current", "the stamp is read once");
  const again = new EngineLink(io, "/d", "/e/engine.sh", "v2", "/m/code.json");
  assert.equal(await again.codeStatus(), "screen");
  now += ALIVE_STALE_MS + 1;
  assert.equal(await again.codeStatus(), null, "a silent engine says nothing");
});

// ---------------------------------------------------------------- the writes

const done: Reply = { data: 1 };
const unknown: Reply = { error: { code: "outcome_unknown", message: "?" } };

test("one write at a time: a second while one is in flight is not sent", async () => {
  const w = new Writes();
  let release!: (r: Reply) => void;
  const first = w.send({ send: () => new Promise<Reply>((r) => { release = r; }), settle: async () => null });
  let sent = 0;
  assert.deepEqual(await w.send({ send: async () => { sent++; return done; }, settle: async () => null }), { kind: "busy" });
  release(done);
  assert.equal((await first).kind, "done");
  assert.equal(sent, 0);
});

test("an unknown outcome is read back before any other write; still unknown, nothing goes; known, the next gesture goes", async () => {
  const w = new Writes();
  let state: boolean | null = null, sent = 0;
  assert.equal((await w.send({ send: async () => unknown, settle: async () => state })).kind, "unknown");
  const next = { send: async () => { sent++; return done; }, settle: async () => null };
  assert.equal((await w.send(next)).kind, "unknown", "the earlier write is read back first");
  assert.equal(sent, 0);
  state = true;
  assert.deepEqual(await w.send(next), { kind: "settled", happened: true });
  assert.equal(sent, 0, "what was read back is told first");
  assert.equal(w.pending, false);
  assert.equal((await w.send(next)).kind, "done");
  assert.equal(sent, 1);
});

test("a refusal says its message and leaves nothing pending; a send that throws is an unknown outcome", async () => {
  const w = new Writes();
  assert.deepEqual(await w.send({ send: async () => ({ error: { code: "stale", message: "plus à jour" } }), settle: async () => null }), { kind: "refused", message: "plus à jour", code: "stale" });
  assert.equal(w.pending, false);
  assert.equal((await w.send({ send: async () => { throw new Error("x"); }, settle: async () => null })).kind, "unknown");
  assert.equal(w.pending, true);
});
