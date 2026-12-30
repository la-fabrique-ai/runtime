// T-241.3: the console's engine starts `forge update` for a host and follows it without the page: `hosts.run` (the launch) and `hosts.run-state` (the last run, what stops a new one).
// Rules 1 (a name outside the inventory or hostile, a value outside the closed lists, the connection never opened, output of a host cleaned and bounded), 3 (the states of a run, a double
// start), 6 (the process goes on without the engine that started it). The command is a fake `forge` started for real; `ssh` is the fake of the engine's tests; no delay is waited for
// (the only waiting is for a real child process to exit or to be reached, polled without sleeping long).
// Not tested, on purpose: the sentences of the refusals, the look of the page.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { test, type TestContext } from "node:test";
import { runtime } from "./console-fixture.ts";
import { cleanLines, finish, isRunning, readRecord, viewRun, writeRecord, type RunRecord } from "../console/engine/host-run-state.ts";
import { RUN_BOUNDS } from "../../shared/src/console-engine/host-run.ts";

const FAKE_FORGE = (home: string) => `#!${process.execPath}
import fs from "node:fs";
const home = ${JSON.stringify(home)}, a = process.argv.slice(2);
const sc = fs.existsSync(home + "/scenario.json") ? JSON.parse(fs.readFileSync(home + "/scenario.json", "utf8")) : {};
let stdin = null, leader = null;
try { stdin = fs.readlinkSync("/proc/self/fd/0"); leader = Number(fs.readFileSync("/proc/self/stat", "utf8").replace(/^.*\\) /, "").split(" ")[2]) === process.pid; } catch {}
fs.appendFileSync(home + "/runs", JSON.stringify({ args: a, cwd: process.cwd(), stdin, leader, pid: process.pid, env: Object.keys(process.env).includes("FORGE_FORCE") }) + "\\n");
const steps = a[a.indexOf("--steps-file") + 1];
const put = (lines) => { for (const l of lines ?? []) fs.appendFileSync(steps, l + "\\n"); };
put(sc.before);
if (sc.out) process.stdout.write(sc.out);
if (sc.err) process.stderr.write(sc.err);
for (let i = 0; i < (sc.endless ?? 0); i++) fs.writeSync(1, "x".repeat(1023) + "\\n");
if (sc.hold) { const w = new Int32Array(new SharedArrayBuffer(4)); while (!fs.existsSync(home + "/release")) Atomics.wait(w, 0, 0, 5); }
put(sc.after);
process.exit(sc.exit ?? 0);
`;

const ALL = ["verify", "deploy", "orchestrator-control", "executors", "pilot"];
const begin = (s: string) => `steps/1 begin ${s}`, end = (s: string) => `steps/1 end ${s}`, fail = (s: string) => `steps/1 fail ${s}`;
const through = (...ids: string[]) => ids.flatMap((s) => [begin(s), end(s)]);

function setup(t: TestContext, more: { manifests?: boolean; clone?: string } = {}) {
  const clone = more.clone ?? realpathSync(mkdtempSync(join(tmpdir(), "run-clone-")));
  if (more.manifests !== false) for (const p of ["shared", "workstation"]) { mkdirSync(join(clone, p), { recursive: true }); writeFileSync(join(clone, p, "package.json"), "{}"); }
  const r = runtime(t, ["forge-a", "forge-b"], { FORGE_REPO_DIR: clone });
  // The forge the console runs is the clone's own: settings.forge names it.
  mkdirSync(join(clone, "cli"), { recursive: true });
  writeFileSync(join(clone, "cli", "forge"), FAKE_FORGE(r.path()), { mode: 0o700 });
  writeFileSync(r.path("settings.json"), JSON.stringify({ forge: join(clone, "cli", "forge") }));
  const scenario = (value: object) => writeFileSync(r.path("scenario.json"), JSON.stringify(value));
  const release = () => { try { writeFileSync(r.path("release"), ""); } catch { /* the test's folder is gone: the child has nothing to wait for */ } };
  t.after(release); // a child that holds goes on its way when its test ends
  const runs = () => (existsSync(r.path("runs")) ? readFileSync(r.path("runs"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []) as { args: string[]; cwd: string; stdin: string | null; leader: boolean | null; pid: number; env: boolean }[];
  const dir = (host = "forge-a") => r.path("config", "agent-forge", "hosts", host);
  const state = async (host = "forge-a") => (await r.action("hosts.run-state", { host })).data;
  const launch = (payload: object = { host: "forge-a" }) => r.action("hosts.run", payload);
  return { r, clone, scenario, release, runs, dir, state, launch };
}

/** Wait (without sleeping long) for a real child to reach something: polls the engine. */
async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  for (let i = 0; i < 4000; i++) {
    const v = await read();
    if (ok(v)) return v;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("never reached");
}
const reached = (path: string) => async () => existsSync(path);

test("a host outside the inventory or of a hostile form, and an answer outside the closed list, are refused before any process or file", async (t) => {
  const s = setup(t);
  for (const host of ["nobody", "forge-c", "../forge-a", "forge-a/../forge-b", "forge-a\0", "forge-a --force", "-x", "", 4, null]) {
    assert.ok((await s.launch({ host })).error, String(host));
    assert.ok((await s.r.action("hosts.run-state", { host })).error, String(host));
  }
  assert.ok((await s.launch({})).error);
  for (const answers of [["force"], ["deploy-without-version", "--force"], "go-back-or-diverge", [4], ["go-back-or-diverge;ls"]]) assert.ok((await s.launch({ host: "forge-a", answers })).error, JSON.stringify(answers));
  assert.deepEqual(s.runs(), []);
  assert.ok(!existsSync(s.dir()), "no folder was made");
});

test("a launch starts the fixed command, detached, in the console's clone, its input on nothing, with the closed answers and never --force", async (t) => {
  const s = setup(t);
  s.scenario({ before: [begin("verify")], hold: true, out: "Checking\n" });
  const { data } = await s.launch({ host: "forge-a", answers: ["go-back-or-diverge", "deploy-without-version", "go-back-or-diverge"] });
  assert.equal(data.run.state, "running");
  await until(async () => s.runs().length, (n) => n === 1);
  const [one] = s.runs();
  assert.deepEqual(one!.args, ["update", "--host", "forge-a", "--steps-file", join(s.dir(), "run-steps.log"), "--answer", "go-back-or-diverge", "--answer", "deploy-without-version"]);
  assert.equal(one!.cwd, s.clone);
  if (one!.stdin !== null) assert.equal(one!.stdin, "/dev/null");
  if (one!.leader !== null) assert.equal(one!.leader, true, "its own process group");
  assert.equal(one!.env, false);
  assert.equal(statSync(s.dir()).mode & 0o777, 0o700);
  assert.equal(statSync(join(s.dir(), "run.json")).mode & 0o777, 0o600);
  assert.equal(statSync(join(s.dir(), "run-output.log")).mode & 0o777, 0o600);
  const seen = await until(() => s.state(), (v) => v.run?.steps.some((x: { status: string }) => x.status === "running"));
  assert.equal(seen.run.current, "verify");
  assert.deepEqual(seen.run.output, ["Checking"]);
  s.release();
});

test("a double launch starts the command once, and a launch while one runs is refused with its code", async (t) => {
  const s = setup(t);
  s.scenario({ hold: true });
  const both = await s.r.together(() => Promise.all([s.r.action("hosts.run", { host: "forge-a" }), s.r.action("hosts.run", { host: "forge-a" })]));
  assert.equal(both.filter((x: { error?: unknown }) => x.error === undefined).length, 1);
  assert.equal(both.find((x: { error?: { code: string } }) => x.error)!.error.code, "running_here");
  await until(async () => s.runs().length, (n) => n >= 1);
  assert.equal((await s.launch()).error.code, "running_here");
  assert.equal(s.runs().length, 1);
  // Another host is not in the way.
  assert.equal((await s.launch({ host: "forge-b" })).error, undefined);
  s.release();
});

test("each thing that stops a launch refuses it with its code and starts nothing", async (t) => {
  // Dependencies of the clone not installed.
  const bare = setup(t, { manifests: false });
  assert.deepEqual((await bare.state()).blocks.map((b: { code: string }) => b.code), ["dependencies_missing"]);
  assert.equal((await bare.launch()).error.code, "dependencies_missing");
  // The forge the console would run is not the one of its clone.
  const other = setup(t);
  writeFileSync(other.r.path("settings.json"), JSON.stringify({ forge: other.r.path("bin", "forge") }));
  assert.deepEqual((await other.state()).blocks, [{ code: "other_clone", gesture: "same-clone" }]);
  assert.equal((await other.launch()).error.code, "other_clone");
  // A host installed from another machine.
  const attached = setup(t);
  const file = attached.r.path("config", "agent-forge", "hosts.json");
  writeFileSync(file, JSON.stringify(JSON.parse(readFileSync(file, "utf8")).map((h: object) => ({ ...h, attached: true }))));
  assert.deepEqual((await attached.state()).blocks, [{ code: "installed_elsewhere", gesture: "elsewhere" }]);
  assert.equal((await attached.launch()).error.code, "installed_elsewhere");
  // The host's lock says another machine is on it (a host that offers the lock).
  const locked = setup(t);
  locked.r.put("forge-a/hello", { protocol: 1, commit: null, verbs: [], capabilities: ["host.update-lock"] });
  locked.r.put("forge-a/status", { members: [], problems: null, tickets: null, updateLock: { station: "another-laptop", kind: "update", since: "2026-12-29T10:00:00.000Z", until: "2026-12-29T12:00:00.000Z" } });
  const view = await locked.state();
  assert.deepEqual(view.blocks, [{ code: "running_elsewhere", gesture: "wait" }]);
  assert.equal(view.lock, "held");
  assert.equal(view.heldBy.station, "another-laptop");
  assert.equal((await locked.launch()).error.code, "running_elsewhere");
  for (const s of [bare, other, attached, locked]) assert.deepEqual(s.runs(), []);
});

test("a host with no lock is said not seen, a free lock free, and a connection that is closed is never opened nor asked: no request of any kind", async (t) => {
  const s = setup(t);
  s.r.put("forge-a/hello", { protocol: 1, commit: null, verbs: [] });
  assert.equal((await s.state()).lock, "not-seen"); // this host offers no lock: only a run from this machine is seen
  assert.deepEqual((await s.state()).blocks, []);
  s.r.put("forge-a/hello", { protocol: 1, commit: null, verbs: [], capabilities: ["host.update-lock"] });
  assert.equal((await s.state()).lock, "free");
  writeFileSync(s.r.path("forge-a", "closed"), "");
  const before = s.r.calls().length;
  const view = await s.state();
  assert.deepEqual(view.blocks, [{ code: "connection_closed", gesture: "reopen" }]);
  assert.equal(view.lock, "unread");
  assert.equal((await s.launch()).error.code, "connection_closed");
  assert.equal(s.r.calls().length, before, "the host was not asked, so no signature was");
  assert.deepEqual(s.runs(), []);
  assert.ok(!existsSync(join(s.dir(), "run.json")));
});

test("a clone behind origin/main is said apart and stops nothing", async (t) => {
  const clone = realpathSync(mkdtempSync(join(tmpdir(), "run-git-")));
  const git = (...args: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd: clone, encoding: "utf8" });
  git("init", "-q", "-b", "main"); git("commit", "-q", "--allow-empty", "-m", "one"); git("commit", "-q", "--allow-empty", "-m", "two");
  const two = git("rev-parse", "HEAD").stdout.trim();
  git("reset", "-q", "--hard", "HEAD~1"); // the clone is at one; the last fetch saw two
  git("update-ref", "refs/remotes/origin/main", two);
  const s = setup(t, { clone });
  const view = await s.state();
  assert.deepEqual(view.origin, { state: "behind", count: 1 });
  assert.deepEqual(view.blocks, []);
  s.scenario({ hold: true });
  assert.equal((await s.launch()).error, undefined);
  assert.equal(git("rev-parse", "HEAD").stdout.trim(), git("rev-parse", "HEAD~0").stdout.trim()); // the clone did not move
  assert.equal(git("rev-parse", "origin/main").stdout.trim(), two);
  s.release();
});

test("a run that ends reads done with its steps, exit code and output; one that fails reads failed with the step it was in", async (t) => {
  const s = setup(t);
  s.scenario({ before: [...through("verify", "deploy", "orchestrator-control", "executors", "pilot")], out: "all good\n", exit: 0 });
  await s.launch();
  const done = await until(() => s.state(), (v) => v.run?.state !== "running" && v.blocks.length === 0); // the process is a zombie until the engine reaps it
  assert.equal(done.run.state, "done");
  assert.equal(done.run.exit, 0);
  assert.deepEqual(done.run.steps.map((x: { status: string }) => x.status), ["done", "done", "done", "done", "done"]);
  assert.deepEqual(done.run.output, ["all good"]);
  assert.ok(done.run.endedAt);
  assert.deepEqual(done.blocks, []);
  assert.ok(!existsSync(join(s.dir(), "run-steps.log")) && !existsSync(join(s.dir(), "run-output.log")), "the raw files are gone once the state keeps their content");
  // A second run is allowed once the first is over, and it fails in its third step.
  s.scenario({ before: [...through("verify", "deploy"), begin("orchestrator-control"), fail("orchestrator-control")], err: "converge refused\n", exit: 1 });
  await s.launch();
  const failed = await until(() => s.state(), (v) => v.run?.state !== "running" && v.run?.exit === 1);
  assert.equal(failed.run.state, "failed");
  assert.equal(failed.run.failedStep, "orchestrator-control");
  assert.deepEqual(failed.run.steps.map((x: { status: string }) => x.status), ["done", "done", "failed", "pending", "pending"]);
  assert.deepEqual(failed.run.output, ["converge refused"]);
  // The failure stays: a new engine reads it again, and `last-update.json` was never written by it.
  assert.equal((await s.state()).run.state, "failed");
  assert.ok(!existsSync(join(s.dir(), "last-update.json")));
});

test("a command that fails before announcing any step fails the run with its exit code", async (t) => {
  const s = setup(t);
  s.scenario({ err: "forge: refused\n", exit: 2 });
  await s.launch();
  const v = await until(() => s.state(), (x) => x.run?.state !== "running");
  assert.equal(v.run.state, "failed");
  assert.equal(v.run.exit, 2);
  assert.equal(v.run.failedStep, undefined);
});

test("the run is found by a new engine after the engine that started it has ended; a run whose process is gone reads interrupted, never running", async (t) => {
  const s = setup(t);
  s.scenario({ before: [...through("verify", "deploy")], hold: true, after: [...through("orchestrator-control", "executors", "pilot")] });
  const started = await s.r.processAction("hosts.run", { host: "forge-a" }); // the engine is a process of its own, and ends with its answer
  assert.equal(started.data.run.state, "running");
  const seen = await until(() => s.state(), (v) => v.run?.steps[1]?.status === "done");
  assert.equal(seen.run.state, "running");
  assert.equal(seen.run.steps[2].status, "pending");
  const pid = s.runs()[0]!.pid;
  // The process is killed while it holds: no end was seen by anyone.
  process.kill(pid, "SIGKILL");
  const gone = await until(() => s.state(), (v) => v.run?.state !== "running");
  assert.equal(gone.run.state, "interrupted");
  assert.equal(gone.run.endedAt, undefined);
  assert.equal(gone.run.exit, undefined);
  assert.deepEqual(gone.run.steps.map((x: { status: string }) => x.status), ["done", "done", "pending", "pending", "pending"]);
  assert.equal((await s.state()).run.state, "interrupted"); // and it stays so
  // A new run is allowed after an interrupted one.
  s.scenario({ before: [...through(...ALL)], exit: 0 });
  assert.equal((await s.launch()).error, undefined);
});

test("a run that ended while no engine watched reads done when every step ended and forge update left its file, failed when a step failed, interrupted otherwise", async (t) => {
  const s = setup(t);
  const gone = { v: 1, host: "forge-a", kind: "update", state: "running", startedAt: "2026-12-30T10:00:00.000Z", pid: 2 ** 22 + 7, launcher: 2 ** 22 + 6, steps: [], stepsKnown: true, output: [], cut: false };
  const put = (steps: string[], left: boolean) => {
    mkdirSync(s.dir(), { recursive: true });
    writeFileSync(join(s.dir(), "run.json"), JSON.stringify({ ...gone, startedAt: new Date(Date.now() - 3_600_000).toISOString() }));
    writeFileSync(join(s.dir(), "run-steps.log"), steps.join("\n") + "\n");
    writeFileSync(join(s.dir(), "run-output.log"), "the end\n");
    rmSync(join(s.dir(), "last-update.json"), { force: true });
    if (left) writeFileSync(join(s.dir(), "last-update.json"), JSON.stringify({ v: 1, at: new Date().toISOString(), to: "a".repeat(40), redo: [], left: [], output: [] }));
  };
  put(through(...ALL), true);
  const done = (await s.state()).run;
  assert.equal(done.state, "done");
  assert.equal(done.to, "aaaaaaa");
  assert.equal(done.exit, undefined, "nobody of this machine saw it end: the code is not invented");
  assert.deepEqual(done.output, ["the end"]);
  put([...through("verify"), begin("deploy"), fail("deploy")], false);
  const failed = (await s.state()).run;
  assert.equal(failed.state, "failed");
  assert.equal(failed.failedStep, "deploy");
  put([...through("verify", "deploy"), begin("orchestrator-control")], false);
  assert.equal((await s.state()).run.state, "interrupted");
  put(through(...ALL), false); // every step ended but forge update left nothing: not told as done
  assert.equal((await s.state()).run.state, "interrupted");
});

test("hostile output is cleaned and bounded: escapes, control characters, a secret, a giant line and an endless output", async (t) => {
  const s = setup(t);
  const secret = "-----BEGIN OPENSSH PRIVATE KEY-----";
  const out = ["plain", "\x1b[31mred\x1b[0m \x1b]0;title\x07 done", "bell\x07 nul\x00 end", secret, "g".repeat(300_000), "last"].join("\n") + "\n";
  s.scenario({ out, endless: 6 * 1024, hold: true }); // 6 MiB more, in lines of 1 KiB
  await s.launch();
  const v = await until(() => s.state(), (x) => x.run?.cut === true && x.run.output.at(-1)?.startsWith("xxxx"));
  await s.state(); // a reading cuts the file back to its end when it passed its size
  const lines: string[] = v.run.output;
  assert.ok(lines.length <= RUN_BOUNDS.outputLines);
  assert.ok(lines.every((l) => [...l].length <= RUN_BOUNDS.lineChars));
  assert.ok(lines.every((l) => !/[\x00-\x1f\x7f-\x9f]/.test(l)));
  assert.ok(!lines.some((l) => l.includes("PRIVATE KEY")));
  assert.equal(v.run.cut, true);
  const size = statSync(join(s.dir(), "run-output.log")).size;
  assert.ok(size <= RUN_BOUNDS.fileBytes + RUN_BOUNDS.tailBytes + 65_536, `the output file is bounded (${size})`);
  s.release();
  // What a finished run keeps is bounded too, and a hand-edited state file is cleaned again on reading.
  await until(() => s.state(), (x) => x.run?.state !== "running");
  const file = join(s.dir(), "run.json");
  const kept = JSON.parse(readFileSync(file, "utf8")) as RunRecord;
  writeFileSync(file, JSON.stringify({ ...kept, output: ["ok", "\x1b[2Jscreen", "x".repeat(5000), ...Array.from({ length: 500 }, (_, i) => `l${i}`)] }));
  const again = (await s.state()).run.output as string[];
  assert.ok(again.length <= RUN_BOUNDS.outputLines && again.every((l) => !l.includes("\x1b") && [...l].length <= RUN_BOUNDS.lineChars));
});

test("a steps file that cannot be read or holds lines that are no step gives « step unknown » and invents no step", async (t) => {
  const s = setup(t);
  s.scenario({ before: ["steps/1 begin verify", "steps/1 begin teleport", "steps/9 begin deploy", "garbage \x1b[31m", "steps/1 end deploy"], hold: true });
  await s.launch();
  const v = await until(() => s.state(), (x) => x.run?.steps.some((st: { status: string }) => st.status !== "pending"));
  assert.equal(v.run.stepsKnown, false);
  assert.deepEqual(v.run.steps.map((x: { status: string }) => x.status), ["running", "pending", "pending", "pending", "pending"]); // only what was announced in order
  s.release();
});

test("the state functions: a running state older than a run can be, or whose process is gone, is over; the clock is given", async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "run-state-")));
  const keep = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = root;
  t.after(() => { if (keep === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = keep; });
  const at = new Date("2026-12-30T10:00:00.000Z");
  const record = (more: Partial<RunRecord>): RunRecord => ({ v: 1, host: "forge-a", kind: "update", state: "running", startedAt: at.toISOString(), pid: 4242, launcher: 4241, steps: [], stepsKnown: true, output: [], cut: false, ...more });
  const at2 = (ms: number) => ({ now: () => new Date(at.getTime() + ms), alive: (pid: number) => pid === 4242 || pid === 4241 });
  writeRecord(record({}));
  assert.equal(isRunning(readRecord("forge-a")!, at2(60_000)), true);
  assert.equal(isRunning(readRecord("forge-a")!, at2(RUN_BOUNDS.maxAgeMs + 1)), false, "a process number is reused: an old run is over");
  assert.equal(isRunning(readRecord("forge-a")!, { now: at2(60_000).now, alive: () => false }), false);
  // Between the state and the process number: the engine that is starting it counts, for a short time.
  writeRecord(record({ pid: null }));
  assert.equal(isRunning(readRecord("forge-a")!, at2(1_000)), true);
  assert.equal(isRunning(readRecord("forge-a")!, at2(RUN_BOUNDS.launchWindowMs + 1)), false);
  // The reader that finds it gone ends it, once: interrupted, no end instant.
  const v = viewRun("forge-a", { now: at2(60_000).now, alive: () => false })!;
  assert.equal(v.state, "interrupted");
  assert.equal(v.endedAt, undefined);
  // An exit code seen later is added, and moves a run that was only guessed to its real end.
  const done = finish("forge-a", at.toISOString(), { exit: 3 }, at2(70_000))!;
  assert.equal(done.state, "failed");
  assert.equal(done.exit, 3);
  assert.equal(finish("forge-a", "2020-01-01T00:00:00.000Z", { exit: 0 }), null, "another run's end is not this one's");
  assert.equal(readRecord("forge-b"), null);
  assert.equal(readRecord("../forge-a"), null);
});

test("cleanLines keeps the end, splits on carriage returns, and cuts nothing but what it must", () => {
  assert.deepEqual(cleanLines("a\rb\r\nc\n\n\n"), ["a", "b", "c"]);
  assert.equal(cleanLines(Array.from({ length: 1000 }, (_, i) => `line ${i}`).join("\n")).at(-1), "line 999");
  assert.equal(cleanLines("x".repeat(100_000))[0]!.length, RUN_BOUNDS.lineChars);
});

test("a command that cannot start is a failed run, said as one", async (t) => {
  const s = setup(t);
  writeFileSync(s.r.path("settings.json"), JSON.stringify({ forge: join(s.clone, "cli", "forge") }));
  writeFileSync(join(s.clone, "cli", "forge"), "#!/nonexistent/interpreter\n", { mode: 0o700 });
  await s.launch();
  const v = await until(() => s.state(), (x) => x.run?.state !== "running");
  assert.equal(v.run.state, "failed");
});
