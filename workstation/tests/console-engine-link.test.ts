// T-54.2: the engine of the console stays open. Its two sides talk through files (console/engine/spool.ts): the state
// machine of the engine that holds a folder (opens, reuses a live one, replaces a stale one, stops when the console is
// silent), the state machine of the screen's link (open, dead, relaunched, said once, nothing lost in silence), and the
// contract of the files between the two, run together. The clocks are injected: no test depends on a time.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, symlinkSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ALIVE_MS, COMMAND_MARK, ALIVE_STALE_MS, IDLE_MS, STARTUP_GRACE_MS, FILES, parseRequest, type PidFile } from "../console/engine/spool.ts";
import { Daemon, privateFolder, type Host } from "../console/engine/daemon.ts";
import { runtime } from "./console-fixture.ts";

const STAND_IN = "export class View {}; const none = (name) => () => { throw new Error('not in Herdr App: ' + name); };"
  + " export const div = none('div'), svg = none('svg'), v_flex = none('v_flex'), h_flex = none('h_flex'), exec = none('exec'), notify = none('notify'), props = none('props'), run = none('run'), terminals = none('terminals'), pickFolder = none('pickFolder'), layout = none('layout'), nextCommand = none('nextCommand'), setShared = none('setShared'), shared = none('shared'), hc = none('hc'), home = none('home'), openOverlay = none('openOverlay'), closeOverlay = none('closeOverlay'), appHome = none('appHome'), readTextFile = none('readTextFile'), writeTextFile = none('writeTextFile'), settings = none('settings'), window = none('window'), checking = () => true;"
  + " export const TextView = {}, Input = {}, InputState = {}, Textarea = {}, TextareaState = {}, ScrollHandle = {}, Scrollbar = {}, Popover = {};";
registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: `data:text/javascript,${encodeURIComponent(STAND_IN)}`, shortCircuit: true };
    return next(specifier, context);
  },
});
const { EngineLink, RELAUNCHED } = await import(new URL("../console/screen/main.ts", import.meta.url).href) as unknown as {
  EngineLink: new (io: any, dir: string, engine: string, view: string, say?: (text: string) => void, code?: { stampFile: string; launch: string } | null) => any;
  RELAUNCHED: string;
};

// ---------------------------------------------------------------- the engine that holds a folder

function folder(t: TestContext): string {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "mc-engine-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

type World = { now: number; running: Map<number, string>; killed: number[] };
const world = (): World => ({ now: 1_000_000, running: new Map(), killed: [] });

/** An engine's host: its pid and token, a clock, and the processes of the machine (pid → command line). */
function host(w: World, pid: number, token: string): Host {
  return {
    now: () => w.now, sleep: async () => {}, pid, token,
    alive: (p) => w.running.has(p), command: (p) => w.running.get(p) ?? null,
    kill: (p) => { w.killed.push(p); w.running.delete(p); },
  };
}
const OURS = `node /x/engine/${COMMAND_MARK} /home/h/engine`;
const nothing = async () => ({});

test("an engine that finds a live engine in the folder leaves it, so starting twice never doubles it", async (t) => {
  const dir = folder(t), w = world();
  w.running.set(100, OURS); w.running.set(200, OURS);
  const first = new Daemon(dir, nothing, host(w, 100, "a"));
  assert.equal(await first.claim(), "claimed");
  first.tick();
  const second = new Daemon(dir, nothing, host(w, 200, "b"));
  assert.equal(await second.claim(), "reused");
  assert.equal(JSON.parse(readFileSync(join(dir, FILES.pid), "utf8")).token, "a");
  // One that starts while the first is still starting (no heartbeat yet) leaves it as well.
  const third = new Daemon(folder(t), nothing, host(w, 300, "c"));
  assert.equal(await third.claim(), "claimed");
});

test("a pid file is stale when its process is dead, or when its number is another program's; a silent engine of ours is stopped", async (t) => {
  const stale = async (set: (w: World, dir: string) => void, expectKilled: number[]) => {
    const dir = folder(t), w = world();
    w.running.set(200, OURS);
    set(w, dir);
    const daemon = new Daemon(dir, nothing, host(w, 200, "new"));
    assert.equal(await daemon.claim(), "claimed");
    assert.deepEqual(w.killed, expectKilled);
    assert.equal(JSON.parse(readFileSync(join(dir, FILES.pid), "utf8")).token, "new");
  };
  const held = (w: World, dir: string, pid: number, at: number): PidFile => {
    const file = { pid, token: "old", at };
    writeFileSync(join(dir, FILES.pid), JSON.stringify(file));
    return file;
  };
  // The process is gone.
  await stale((w, dir) => { held(w, dir, 100, w.now); }, []);
  // The number was taken by another program: nothing is killed, it is not ours.
  await stale((w, dir) => { w.running.set(100, "/usr/bin/vim notes.txt"); held(w, dir, 100, w.now); }, []);
  // Unreadable.
  await stale((_w, dir) => { writeFileSync(join(dir, FILES.pid), "{"); }, []);
  // Ours, but silent for longer than it takes to start: stopped, then replaced.
  await stale((w, dir) => { w.running.set(100, OURS); held(w, dir, 100, w.now - STARTUP_GRACE_MS - 1); }, [100]);
  // Ours, answering: not stale.
  const dir = folder(t), w = world();
  w.running.set(100, OURS); w.running.set(200, OURS);
  writeFileSync(join(dir, FILES.pid), JSON.stringify({ pid: 100, token: "old", at: w.now - 60_000 }));
  writeFileSync(join(dir, FILES.alive), JSON.stringify({ token: "old", at: w.now - ALIVE_STALE_MS + 1 }));
  assert.equal(await new Daemon(dir, nothing, host(w, 200, "new")).claim(), "reused");
  assert.deepEqual(w.killed, []);
});

test("two engines that take over a stale file at the same moment leave one", async (t) => {
  const dir = folder(t), w = world();
  w.running.set(100, OURS); w.running.set(200, OURS);
  const rival = new Daemon(dir, nothing, host(w, 100, "rival"));
  const me = host(w, 200, "me");
  // While `me` waits to confirm its claim, the rival writes its own file over it.
  me.sleep = async () => { writeFileSync(join(dir, FILES.pid), JSON.stringify({ pid: 100, token: "rival", at: w.now })); };
  assert.equal(await new Daemon(dir, nothing, me).claim(), "reused");
  void rival;
});

test("the engine stops by itself once no screen has beaten for a while; a beat keeps it, a sleeping machine is not a closed console", async (t) => {
  const dir = folder(t), w = world();
  w.running.set(100, OURS);
  const daemon = new Daemon(dir, nothing, host(w, 100, "a"));
  await daemon.claim();
  assert.equal(daemon.tick(), "running");
  const beat = () => writeFileSync(join(dir, "beat-view1"), String(w.now));
  const aliveAfter = () => JSON.parse(readFileSync(join(dir, FILES.alive), "utf8")).token;
  // The console beats at every tick, for far longer than the delay: the engine keeps running.
  for (let i = 0; i < (IDLE_MS / ALIVE_MS) * 3; i++) { w.now += ALIVE_MS; beat(); assert.equal(daemon.tick(), "running"); }
  assert.equal(aliveAfter(), "a");
  // The machine slept for longer than the delay: the silence says nothing about the console.
  w.now += IDLE_MS * 3;
  assert.equal(daemon.tick(), "running");
  // Then nobody beats: it stops, within the delay, and leaves the folder to the next one.
  let ticks = 0;
  while (daemon.tick() === "running") { w.now += ALIVE_MS; assert.ok(++ticks <= IDLE_MS / ALIVE_MS + 1, "it never stopped"); }
  assert.equal(existsSync(join(dir, FILES.pid)), false);
  assert.equal(existsSync(join(dir, FILES.alive)), false);
});

test("an engine that finds another engine's file in the folder stops: it was replaced", async (t) => {
  const dir = folder(t), w = world();
  w.running.set(100, OURS);
  const daemon = new Daemon(dir, nothing, host(w, 100, "a"));
  await daemon.claim();
  writeFileSync(join(dir, FILES.pid), JSON.stringify({ pid: 200, token: "b", at: w.now }));
  assert.equal(daemon.tick(), "stopped");
  assert.equal(JSON.parse(readFileSync(join(dir, FILES.pid), "utf8")).token, "b"); // the other's file is not touched
});

// ---------------------------------------------------------------- the files, both sides together

/** The screen's link over the real files, and the engine's `scan` and `tick` run each time the link waits. */
function pair(t: TestContext, handler: (action: string, json: string) => Promise<unknown>) {
  const dir = folder(t), w = world();
  w.running.set(100, OURS);
  const daemon = new Daemon(dir, handler, host(w, 100, "t1"));
  const said: string[] = [];
  const io = {
    exec: async () => {}, now: () => w.now,
    read: async (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : null),
    write: async (p: string, text: string, expected: string | null) => {
      const current = existsSync(p) ? readFileSync(p, "utf8") : null;
      if (current !== expected) throw new Error("stale");
      writeFileSync(p, text);
    },
    sleep: async (ms: number) => { w.now += ms; daemon.scan(); await new Promise((r) => setImmediate(r)); if (alive) daemon.tick(); },
  };
  let alive = true;
  const link = new EngineLink(io, dir, "/e/engine.sh", "v1", (text: string) => said.push(text));
  return { dir, w, daemon, link, said, io, silence: () => { alive = false; } };
}

test("a request is a file the engine takes and answers, with the id the screen gave it; several are in flight together", async (t) => {
  const release: (() => void)[] = [];
  const p = pair(t, (action) => new Promise((resolve) => release.push(() => resolve({ data: action }))));
  await p.daemon.claim(); p.daemon.tick();
  const slow = p.link.ask("missions.list", {}, { write: false, timeoutMs: 60_000 });
  const fast = p.link.ask("team.list", {}, { write: false, timeoutMs: 60_000 });
  while (release.length < 2) await p.io.sleep(30);
  release[1]!(); // the second asked answers first
  assert.deepEqual(await fast, { reply: { data: "team.list" } });
  release[0]!();
  assert.deepEqual(await slow, { reply: { data: "missions.list" } });
  // The request the engine read was well formed for the contract's own parser.
  assert.equal(p.said.length, 0);
});

test("an engine that is dead is replaced; a read in flight goes again, and the death is said once", async (t) => {
  const p = pair(t, async (action) => ({ data: action }));
  await p.daemon.claim(); p.daemon.tick();
  assert.equal(await p.link.ensure(), true);
  assert.equal(p.link.state, "open");
  // The engine dies with the request on its desk: no more scan, no more heartbeat.
  p.silence();
  p.daemon.scan = () => {};
  let launched = 0;
  p.io.exec = async () => {
    launched++;
    // A new engine takes the folder (the old one's files are stale by then).
    p.w.running.set(200, OURS);
    rmSync(join(p.dir, FILES.pid)); rmSync(join(p.dir, FILES.alive));
    const next = new Daemon(p.dir, async (a) => ({ data: a + "!" }), host(p.w, 200, "t2"));
    await next.claim(); next.tick();
    const sleep = p.io.sleep;
    p.io.sleep = async (ms: number) => { p.w.now += ms; next.scan(); await new Promise((r) => setImmediate(r)); next.tick(); void sleep; };
  };
  const got = await p.link.ask("missions.list", {}, { write: false, timeoutMs: 600_000 });
  assert.deepEqual(got, { reply: { data: "missions.list!" } });
  assert.equal(launched, 1);
  assert.deepEqual(p.said, [RELAUNCHED]);
  assert.equal(p.link.token, "t2");
  // A later read finds it up: nothing more is said.
  assert.deepEqual(await p.link.ask("team.list", {}, { write: false, timeoutMs: 60_000 }), { reply: { data: "team.list!" } });
  assert.equal(p.said.length, 1);
});

test("a write the dead engine had taken is lost, not sent again; one it never took goes to the next engine", async (t) => {
  for (const taken of [true, false]) {
    const p = pair(t, async () => ({ data: null }));
    await p.daemon.claim(); p.daemon.tick();
    assert.equal(await p.link.ensure(), true);
    p.silence();
    p.daemon.scan = () => {};
    const writes: string[] = [];
    const write = p.io.write;
    p.io.write = async (path: string, text: string, expected: string | null) => {
      if (path.includes("/req-")) writes.push(JSON.parse(text).engine);
      await write(path, text, expected);
    };
    p.io.exec = async () => {
      p.w.running.set(200, OURS);
      rmSync(join(p.dir, FILES.pid)); rmSync(join(p.dir, FILES.alive));
      const next = new Daemon(p.dir, async () => ({ data: "second" }), host(p.w, 200, "t2"));
      await next.claim(); next.tick();
      p.io.sleep = async (ms: number) => { p.w.now += ms; next.scan(); await new Promise((r) => setImmediate(r)); next.tick(); };
    };
    // What the dead engine did with the request: took it (renamed it `run-`) or never saw it.
    const sleep = p.io.sleep;
    p.io.sleep = async (ms: number) => {
      if (taken) for (const f of readdirSync(p.dir).filter((n) => n.startsWith("req-"))) rmSync(join(p.dir, f));
      await sleep(ms);
    };
    const got = await p.link.ask("tickets.cancel", { issueKey: "T-3" }, { write: true, timeoutMs: 600_000 });
    if (taken) {
      assert.deepEqual(got, { lost: true });
      assert.deepEqual(writes, ["t1"]); // one request, never sent again
    } else {
      assert.deepEqual(got, { reply: { data: "second" } });
      assert.deepEqual(writes, ["t1", "t2"]);
    }
  }
});

test("an engine that cannot start is not asked again at once, and the request was never sent", async (t) => {
  const p = pair(t, async () => ({}));
  let launched = 0;
  p.io.exec = async () => { launched++; };
  assert.deepEqual(await p.link.ask("team.list", {}, { write: true, timeoutMs: 60_000 }), { down: true });
  assert.deepEqual(await p.link.ask("team.list", {}, { write: true, timeoutMs: 60_000 }), { down: true });
  assert.equal(launched, 1);
  assert.equal(readdirSync(p.dir).some((n) => n.startsWith("req-")), false);
  p.w.now += 11_000; // the engine can start now
  p.io.exec = async () => {
    launched++;
    p.w.running.set(300, OURS);
    const next = new Daemon(p.dir, async () => ({}), host(p.w, 300, "t3"));
    await next.claim(); next.tick();
    p.io.sleep = async (ms: number) => { p.w.now += ms; next.scan(); await new Promise((r) => setImmediate(r)); next.tick(); };
  };
  assert.deepEqual(await p.link.ask("team.list", {}, { write: false, timeoutMs: 60_000 }), { reply: {} });
  assert.equal(launched, 2);
});

test("the link and the engine write and read the same names: a request a screen writes parses, an unreadable one is answered, not dropped", async (t) => {
  const p = pair(t, async () => ({ data: 1 }));
  await p.daemon.claim(); p.daemon.tick();
  assert.equal(await p.link.ensure(), true);
  const seen: string[] = [];
  const write = p.io.write;
  p.io.write = async (path: string, text: string, e: string | null) => {
    if (path.includes("/req-")) seen.push(path.split("/").at(-1)! + "|" + text);
    await write(path, text, e);
  };
  await p.link.ask("team.list", {}, { write: false, timeoutMs: 60_000 });
  const [name, text] = seen[0]!.split("|") as [string, string];
  assert.equal(parseRequest(name, text)?.action, "team.list");
  // A request file that is not whole: the engine answers an error under its id.
  writeFileSync(join(p.dir, "req-broken.json"), "{");
  p.daemon.scan();
  await new Promise((r) => setImmediate(r));
  assert.equal(typeof JSON.parse(readFileSync(join(p.dir, "res-broken.json"), "utf8")).reply.error.message, "string");
});

// ---------------------------------------------------------------- the real engine, started the way the screen starts it

test("`engine.sh serve` starts a detached engine that answers the screen's link through files, and a second start leaves it alone", async (t) => {
  const r = runtime(t);
  const dir = join(realpathSync(tmpdir()), `mc-serve-${process.pid}-${Date.now()}`);
  const engine = join(import.meta.dirname, "../console/engine.sh");
  const env = { FORGE_CONSOLE_HOME: r.path(), XDG_CONFIG_HOME: r.path("config"), FORGE_HOME: r.path(), PATH: r.path("bin") + ":" + process.execPath.replace(/\/node$/, "") + ":/usr/bin:/bin" };
  const start = () => new Promise<string>((resolve, reject) => execFile("sh", [engine, "serve", dir], { env }, (e, out) => e ? reject(e) : resolve(out)));
  t.after(() => {
    try { process.kill(JSON.parse(readFileSync(join(dir, FILES.pid), "utf8")).pid); } catch { /* already stopped */ }
    rmSync(dir, { recursive: true, force: true });
  });
  assert.equal((await start()).trim(), "ok"); // returned at once: the engine is not its child's output
  assert.equal((await start()).trim(), "ok");
  const io = {
    exec: async () => {},
    now: () => Date.now(), read: async (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : null),
    write: async (p: string, text: string) => { writeFileSync(p, text); },
    sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  };
  // `serve` returns at once; how long the engine takes to be up depends on the machine (a cold node start with every
  // processor busy took more than the link's 8 s start window in an executor running the whole suite). The test waits
  // for the engine's heartbeat, with a long bound, so that what it proves is the link and not the load.
  for (let i = 0; i < 1200 && !existsSync(join(dir, FILES.alive)); i++) await io.sleep(50);
  assert.ok(existsSync(join(dir, FILES.alive)), "the engine never wrote its heartbeat");
  const link = new EngineLink(io, dir, engine, "v1");
  const got = await link.ask("projects.list", {}, { write: false, timeoutMs: 20_000 });
  assert.ok("reply" in got, JSON.stringify(got));
  assert.equal(typeof (got as { reply: object }).reply, "object");
  // One engine holds the folder, and it is the one that answered.
  const held = JSON.parse(readFileSync(join(dir, FILES.pid), "utf8"));
  assert.equal(link.token, held.token);
  mkdirSync(dir, { recursive: true });
});

// ---------------------------------------------------------------- the code that changed (T-54.3)

test("an engine older than the clone retires once idle, and not while a request is in flight; a current one stays", async (t) => {
  const dir = folder(t), w = world();
  w.running.set(100, OURS);
  let clone = "v1";
  let release: () => void = () => {};
  const slow = () => new Promise<unknown>((r) => { release = () => r({ ok: true }); });
  const daemon = new Daemon(dir, slow, { ...host(w, 100, "a"), stamp: () => clone });
  await daemon.claim();
  daemon.tick();
  w.now += 10_000; daemon.tick(); // looks at the clone: the same
  assert.equal(JSON.parse(readFileSync(join(dir, FILES.alive), "utf8")).code, "v1");
  clone = "v2";
  w.now += 10_000; daemon.lastTalk = w.now;
  assert.equal(daemon.tick(), "running"); // found older: says so in its heartbeat, does not leave yet
  const alive = JSON.parse(readFileSync(join(dir, FILES.alive), "utf8"));
  assert.deepEqual([alive.code, alive.now], ["v1", "v2"]);
  writeFileSync(join(dir, "req-r1.json"), JSON.stringify({ v: 1, id: "r1", engine: "a", action: "x", payload: {} }));
  daemon.scan();
  w.now += 7_000; daemon.lastTalk = w.now;
  assert.equal(daemon.tick(), "running"); // a request in flight keeps it
  release();
  await new Promise((r) => setImmediate(r));
  w.now += 2_000;
  assert.equal(daemon.tick(), "stopped");
  assert.equal(existsSync(join(dir, FILES.pid)), false);
});

test("the screen says once what is older than the clone, and an engine that retires for it is not said as a surprise", async () => {
  const w = world(), files = new Map<string, string>();
  const said: string[] = [];
  const io = { exec: async () => {}, read: async (p: string) => files.get(p) ?? null, write: async (p: string, text: string) => { files.set(p, text); }, now: () => w.now, sleep: async () => {} };
  const alive = (token: string, code: string, now: string) => files.set("/d/engine.alive", JSON.stringify({ token, at: w.now, code, now }));
  files.set("/s/code.json", JSON.stringify({ stamp: "v1" }));
  const link = new EngineLink(io, "/d", "/x/engine.sh", "v", (m: string) => said.push(m), { stampFile: "/s/code.json", launch: "/x/launch.sh" });
  alive("a", "v1", "v1");
  assert.equal(await link.ensure(), true);
  assert.equal(said.length, 0);
  alive("a", "v1", "v2"); // the clone moved: the screen and the engine are both older
  await link.ensure(); await link.ensure();
  assert.equal(said.length, 1);
  assert.ok(said[0]!.includes("/x/launch.sh"));
  alive("b", "v2", "v2"); // the engine retired and a new one runs the new code: no "relaunched"
  await link.ensure();
  assert.equal(said.length, 1);
  // A screen with no stamp, or an engine that does not say its code, never claims a change.
  const bare = new EngineLink(io, "/d", "/x/engine.sh", "w", (m: string) => said.push(m));
  await bare.ensure();
  assert.equal(said.length, 1);
});

test("the engine's folder must be a real folder of this user, closed to the others: a link or an open folder is refused (rule 1)", () => {
  const base = mkdtempSync(join(realpathSync(tmpdir()), "mc-private-"));
  try {
    const ok = join(base, "ok");
    privateFolder(ok);
    const open = join(base, "open");
    mkdirSync(open);
    chmodSync(open, 0o755);
    assert.throws(() => privateFolder(open), /private folder/);
    const link = join(base, "link");
    symlinkSync(ok, link);
    assert.throws(() => privateFolder(link), /private folder/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
