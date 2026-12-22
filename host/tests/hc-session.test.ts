import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { hcArgv, typeNotice, INSTRUCTION_PATH, sessionInfo, sessionState, startSession } from "../src/services/sessions/hc-session.ts";
import { AGENT_WRITE_SCRIPT } from "../src/services/incus/incus.ts";
import { cloneStates, forgetCloneStates } from "../src/container-api/missions.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DEV = "agent-executor-1";

function setup(rules: ExecRule[] = []) {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", DEV, { status: "Running" });
  return { fake, ctx: fakeContext({ incus: fake, rules }) };
}

test("hcArgv runs hc as the agent, in /workspace, with the core's session bus", () => {
  assert.deepEqual(hcArgv(DEV, ["get", "agent"]), [
    "incus", "--project", "agent-forge", "exec", DEV,
    "--user", "1001", "--group", "1001", "--cwd", "/workspace",
    "--env", "HOME=/home/aiuser",
    "--env", "XDG_RUNTIME_DIR=/run/user/1001",
    "--env", "DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1001/bus",
    "--", "hc", "get", "agent",
  ]);
});

test("startSession: old session removed, instruction written as aiuser from stdin, then hc run; the text is in no argv", async () => {
  const { ctx } = setup();
  const text = "Corrige le login $(id) 'quoted'";
  await startSession(ctx, { name: DEV }, "fix-login", text);
  const calls = ctx.calls.map((c) => c.join(" "));
  const kill = calls.findIndex((c) => c.endsWith("-- hc kill agent"));
  const rm = calls.findIndex((c) => c.endsWith("-- hc rm agent"));
  // Écrite par aiuser (jamais par root dans son home), le texte sur stdin.
  const push = calls.findIndex((c) => c.includes(`exec ${DEV} --user 1001 --group 1001`) && c.includes("node -e") &&
    c.endsWith(`/home/aiuser/.forge/instruction.md 600 ${Buffer.byteLength(text)}`));
  const run = calls.findIndex((c) => c.includes("-- hc run --bg --name agent "));
  assert.ok(kill >= 0 && rm > kill && push > rm && run > push, calls.join("\n"));
  assert.ok(calls[run].includes(`forge-agent --forge-task ${DEV}-fix-login `), calls[run]);
  // Herdr App ne montre que les terminaux qui portent ces deux étiquettes.
  assert.ok(calls[run].includes("--label herdr.space=forge --label herdr.tab=agent "), calls[run]);
  assert.equal(ctx.execOptions[push]?.input, text);
  assert.ok(!calls.some((c) => c.includes("file push")));
  assert.ok(!ctx.calls.some((c) => c.some((a) => a.includes("Corrige"))));
});

// Le lien entre les deux côtés : l'argv que startSession donne à forge-agent est
// lu par le vrai lanceur (le fichier de consigne remplacé par un fichier local),
// devant un faux claude qui affiche ce qu'il reçoit.
test("startSession's forge-agent arguments are the ones the launcher reads: the instruction reaches claude", async () => {
  const { ctx } = setup();
  await startSession(ctx, { name: DEV }, "fix-login", "unused");
  const run = ctx.calls.find((c) => c.includes("forge-agent"))!;
  const dir = mkdtempSync(join(tmpdir(), "forge-agent-"));
  try {
    mkdirSync(join(dir, "bin"));
    writeFileSync(join(dir, "bin", "claude"), '#!/bin/bash\necho "$*"\n', { mode: 0o755 });
    writeFileSync(join(dir, "token"), "tok\n");
    writeFileSync(join(dir, "instruction"), "Fais X");
    const args = run.slice(run.indexOf("forge-agent") + 1)
      .map((a) => (a === INSTRUCTION_PATH ? join(dir, "instruction") : a));
    const r = spawnSync("bash", [join(import.meta.dirname, "..", "..", "containers", "common", "forge-agent"), ...args], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}`, FORGE_TOKEN_FILE: join(dir, "token") },
    });
    assert.equal(r.stdout.trim(), "--permission-mode auto Fais X", r.stderr);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("startSession refuses a session whose agent stops as soon as it starts", async () => {
  const { ctx } = setup([{ match: "hc get agent", stdout: '{"state":"finished","reason":"exited","exit_code":1,"status":null}' }]);
  await assert.rejects(startSession(ctx, { name: DEV }, "fix-login", "Corrige"),
    /agent-executor-1's agent stopped as soon as it started \(exit code 1\)/);
});

test("startSession accepts an agent that announces blocked: it started, and waits on its screen", async () => {
  const { ctx } = setup([{ match: "hc get agent", stdout: '{"argv":["forge-agent"],"state":"live","status":{"state":"blocked"}}' }]);
  await startSession(ctx, { name: DEV }, "T-1-1", "Fais");
  assert.equal(ctx.calls.filter((c) => c.join(" ").includes("-- hc get agent")).length, 1);
});

test("startSession: a task without a branch is marked <container>-session; a failing kill is ignored", async () => {
  const { ctx } = setup([{ match: "hc kill agent", code: 1 }, { match: "hc rm agent", code: 1 }]);
  await startSession(ctx, { name: DEV }, null, "Relis");
  assert.ok(ctx.calls.some((c) => c.join(" ").includes(`--forge-task ${DEV}-session `)));
});

test("startSession runs the agent in the given folder (an executor's clone), /workspace by default", async () => {
  const { ctx } = setup();
  await startSession(ctx, { name: DEV }, "T-1-1", "Fais", { cwd: "/workspace/web" });
  const run = ctx.calls.map((c) => c.join(" ")).find((c) => c.includes("-- hc run "))!;
  assert.ok(run.includes("hc run --bg --name agent --cwd /workspace/web "), run);
});

test("sessionState maps hc get to a state", async () => {
  const get = (rule: ExecRule) => sessionState(setup([rule]).ctx, DEV);
  assert.equal(await get({ match: "hc get agent", stdout: '{"state":"live","argv":["/usr/local/bin/forge-agent"],"status":{"app":"claude-code","state":"working"}}' }), "working");
  assert.equal(await get({ match: "hc get agent", stdout: '{"state":"live","argv":["forge-agent","--forge-task","t"],"status":{"state":"done"}}' }), "done");
  // L'agent attend une réponse à l'écran (l'écran de confiance de Claude Code, une question).
  assert.equal(await get({ match: "hc get agent", stdout: '{"argv":["forge-agent"],"state":"live","status":{"state":"blocked"}}' }), "blocked");
  // Un terminal gardé par hc, relancé en shell après un redémarrage : pas une session.
  assert.equal(await get({ match: "hc get agent", stdout: '{"argv":["/bin/bash"],"keep":true,"state":"live","status":null}' }), "lost");
  assert.equal(await get({ match: "hc get agent", stdout: '{"state":"live","status":{"state":"idle"}}' }), "lost");
  // forge-agent sans statut : il démarre, rien ne dit encore qu'il vit.
  assert.equal(await get({ match: "hc get agent", stdout: '{"argv":["forge-agent"],"state":"live","status":null}' }), "unknown");
  assert.equal(await get({ match: "hc get agent", code: 3, stderr: '{"error":{"kind":"not_found"}}' }), "none");
  // Un terminal dont le programme est sorti : hc le garde, sans statut.
  assert.equal(await get({ match: "hc get agent", stdout: '{"state":"finished","reason":"exited","exit_code":1,"status":null}' }), "exited");
  assert.equal(await get({ match: "hc get agent", stdout: "not json" }), "unknown");
});

// T-78 : l'état `error` de hc est lu dans le statut structuré ; sur le fil du Pilote il reste `unknown`.
test("sessionInfo reads the structured error status of a live agent, and sessionState keeps it unknown", async () => {
  const rule: ExecRule = { match: "hc get agent", stdout: '{"state":"live","argv":["forge-agent"],"status":{"state":"error"}}' };
  const info = await sessionInfo(setup([rule]).ctx, DEV);
  assert.deepEqual([info.state, info.errored], ["unknown", true]);
  assert.equal(await sessionState(setup([rule]).ctx, DEV), "unknown");
  // Un autre statut inconnu n'est pas une erreur ; un terminal qui n'est pas forge-agent non plus.
  const other = await sessionInfo(setup([{ match: "hc get agent", stdout: '{"state":"live","argv":["forge-agent"],"status":{"state":"weird"}}' }]).ctx, DEV);
  assert.equal(other.errored, undefined);
  const shell = await sessionInfo(setup([{ match: "hc get agent", stdout: '{"state":"live","argv":["/bin/bash"],"status":{"state":"error"}}' }]).ctx, DEV);
  assert.deepEqual([shell.state, shell.errored], ["lost", undefined]);
});

// typeNotice : un faux hc dont les réponses se suivent dans l'ordre.
function scriptedSend(fake: FakeIncus, replies: { code: number; stdout?: string; stderr?: string }[]) {
  const ctx = fakeContext({ incus: fake });
  const sleeps: number[] = [];
  ctx.sleep = async (ms) => { sleeps.push(ms); };
  const inner = ctx.exec;
  const sends: string[][] = [];
  ctx.exec = async (argv, opts) => {
    if (argv.includes("send")) {
      sends.push(argv);
      ctx.calls.push(argv);
      const r = replies.shift()!;
      return { code: r.code, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
    }
    return inner(argv, opts);
  };
  return { ctx, sleeps, sends };
}

const LEAD = "agent-executor-2";
const OK = { code: 0, stdout: '{"turn":3,"status":"working","started":true}' };

function withLead() {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", LEAD, { status: "Running" });
  return fake;
}

test("typeNotice types forge's line as a single argv element", async () => {
  const { ctx, sends } = scriptedSend(withLead(), [OK]);
  assert.equal(await typeNotice(ctx, LEAD, "[forge] memory: killed pid 7"), 3);
  assert.deepEqual(sends[0].slice(sends[0].indexOf("hc")), ["hc", "send", "--json", "agent", "[forge] memory: killed pid 7"]);
});

test("typeNotice retries while hc says the terminal is still starting", async () => {
  const starting = { code: 1, stderr: "error: t1 is still starting: its output has not settled" };
  const fake = withLead();
  const { ctx, sleeps, sends } = scriptedSend(fake, [starting, starting, OK]);
  await typeNotice(ctx, LEAD, "Fini");
  assert.equal(sends.length, 3);
  assert.deepEqual(sleeps, [1000, 1000]);
});

// Reason 1: the line an executor's hc writes reaches the host's refusal; its length is the host's.
test("typeNotice cuts the executor's error line it puts in its refusal", async () => {
  const { ctx } = scriptedSend(withLead(), [{ code: 1, stderr: "error: " + "A".repeat(100_000) }]);
  await assert.rejects(typeNotice(ctx, LEAD, "Fini"), (e: Error) => e.message.startsWith("delivery to agent-executor-2 failed: error: AAA") && e.message.length < 1000);
});

test("typeNotice gives up after ten attempts, and refuses a finished terminal", async () => {
  const starting = { code: 1, stderr: "error: t1 is still starting: its output has not settled" };
  const a = scriptedSend(withLead(), Array(10).fill(starting));
  await assert.rejects(typeNotice(a.ctx, LEAD, "Fini"), /delivery to agent-executor-2 failed: error: t1 is still starting/);
  assert.equal(a.sends.length, 10);
  const b = scriptedSend(withLead(), [{ code: 1, stderr: "error: t1 has finished" }]);
  await assert.rejects(typeNotice(b.ctx, LEAD, "Fini"), /agent-executor-2 has no live session/);
  // Ce que hc écrit vraiment avec --json : l'erreur est du JSON sur stdout.
  const finished = { code: 11, stdout: '{"error":{"hint":"hc read t2","kind":"finished","message":"t2 has finished"}}' };
  await assert.rejects(typeNotice(scriptedSend(withLead(), [finished]).ctx, LEAD, "Fini"), /agent-executor-2 has no live session/);
  const startingJson = { code: 1, stdout: '{"error":{"kind":"starting","message":"t1 is still starting: its output has not settled"}}' };
  const c = scriptedSend(withLead(), [startingJson, OK]);
  assert.equal(await typeNotice(c.ctx, LEAD, "Fini"), 3);
  assert.equal(c.sleeps.length, 1);
});

test("the script that writes as aiuser replaces a planted symbolic link instead of following it, and writes mode 600", () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-write-"));
  try {
    const target = join(dir, "elsewhere.txt");
    writeFileSync(target, "keep\n");
    const path = join(dir, "sub", "instruction.md");
    mkdirSync(join(dir, "sub"));
    symlinkSync(target, path);
    const r = spawnSync("node", ["-e", AGENT_WRITE_SCRIPT, path], { input: "the instruction", encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(target, "utf8"), "keep\n");
    assert.equal(readFileSync(path, "utf8"), "the instruction");
    assert.ok(!lstatSync(path).isSymbolicLink());
    assert.equal(statSync(path).mode & 0o777, 0o600);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the script that writes as aiuser keeps the destination when the input is shorter than announced or empty", () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-write-"));
  try {
    const path = join(dir, "token");
    writeFileSync(path, "SECRET\n");
    for (const input of ["", "SEC"]) {
      const r = spawnSync("node", ["-e", AGENT_WRITE_SCRIPT, path, "600", "7"], { input, encoding: "utf8" });
      assert.notEqual(r.status, 0);
      assert.equal(readFileSync(path, "utf8"), "SECRET\n");
    }
    assert.deepEqual(readdirSync(dir), ["token"], "no temporary file left");
    assert.equal(spawnSync("node", ["-e", AGENT_WRITE_SCRIPT, path, "600", "7"], { input: "NEW-TOK", encoding: "utf8" }).status, 0);
    assert.equal(readFileSync(path, "utf8"), "NEW-TOK");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a timeout after handing a notice to hc ignores partial output and never retries", async () => {
  const ctx = fakeContext({ rules: [{ match: "hc send", timedOut: true, code: 124, stderr: "is still starting" }] });
  await assert.rejects(typeNotice(ctx, LEAD, "Bonjour"), /timed out/);
  assert.equal(ctx.calls.filter(argv => argv.includes("send")).length, 1);
});

test("hc without a Forge deadline preserves the reported failure on signal exit", async () => {
  const ctx = fakeContext({ rules: [{ match: "hc send", code: 137, stderr: "connection lost" }] });
  await assert.rejects(typeNotice(ctx, LEAD, "Bonjour"), /delivery to agent-executor-2 failed: connection lost/);
});

// Reason 1 (a bug the security review found in #347 part C): one executor that
// answers without end must not refuse the whole team's status. A probe with its
// own bound reads that executor "unreadable" / "unknown", and nothing is thrown.
test("an executor that answers its status probes without end reads unreadable and unknown, never a refusal", async () => {
  const ctx = fakeContext();
  ctx.exec = async (argv, opts) => {
    ctx.calls.push(argv);
    // Like the real exec: past maxOutputBytes, the result says tooLarge.
    if (opts?.maxOutputBytes !== undefined) return { code: 125, stdout: "M x\n".repeat(8), stderr: "", tooLarge: true };
    return { code: 0, stdout: "", stderr: "" };
  };
  const p = parseConfig("/c.json", { project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/t" } } }).project!;
  assert.deepEqual(await cloneStates(ctx, "agent-executor-1", p), [{ repository: "web", state: "unreadable" }]);
  assert.equal(await sessionState(ctx, "agent-executor-1", { timeoutMs: 5_000 }), "unknown");
});

// Reason 3 (state machine of the kept clone state): a clean clone read a moment ago is served
// again with its age, once for every caller; a fresh read (hand-in) and a forgotten executor
// (assign, release) read the clone itself; a dirty clone is never kept.
test("a clean clone state is served again with its age; fresh reads, forgetting and dirty clones read the clone", async () => {
  const ctx = fakeContext();
  let out = "";
  let reads = 0;
  ctx.exec = async (argv) => {
    if (argv.includes("status")) reads++;
    return { code: 0, stdout: out, stderr: "" };
  };
  const p = parseConfig("/c.json", { project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/t" } } }).project!;
  const X = "agent-executor-cache";
  forgetCloneStates(X);
  assert.deepEqual(await cloneStates(ctx, X, p), [{ repository: "web", state: "clean" }]);
  const [second] = await cloneStates(ctx, X, p);
  assert.equal(second!.state, "clean");
  assert.equal(typeof second!.ageMs, "number");
  assert.equal(reads, 1);
  // A hand-in reads the real state, even when a clean one is kept, and sees the change.
  out = " M a.ts\n";
  assert.deepEqual(await cloneStates(ctx, X, p, undefined, { fresh: true }), [{ repository: "web", state: "dirty" }]);
  assert.equal(reads, 2);
  assert.deepEqual(await cloneStates(ctx, X, p), [{ repository: "web", state: "dirty" }]);
  assert.equal(reads, 3);
  // Forgotten (a mission starts or ends there): read again.
  out = "";
  await cloneStates(ctx, X, p);
  forgetCloneStates(X);
  await cloneStates(ctx, X, p);
  assert.equal(reads, 5);
  // Concurrent callers share one read.
  forgetCloneStates(X);
  await Promise.all([cloneStates(ctx, X, p), cloneStates(ctx, X, p), cloneStates(ctx, X, p)]);
  assert.equal(reads, 6);
});

// T-77, règle 1 (frontière) : le dossier temporaire de la mission va à une session d'exécuteur (une tâche) et jamais au Pilote.
test("startSession gives an executor's session its mission temp folder and the Pilot's none", async () => {
  const { ctx } = setup();
  await startSession(ctx, { name: DEV }, "T-77.2", "Fais");
  await startSession(ctx, { name: DEV }, null, "Relis");
  const runs = ctx.calls.map((c) => c.join(" ")).filter((c) => c.includes("-- hc run "));
  assert.ok(runs[0]!.includes("--forge-tmpdir /tmp/forge-mission/T-77.2 "), runs[0]);
  assert.ok(!runs[1]!.includes("--forge-tmpdir"), runs[1]);
});

// T-77.4, règle 1 (frontière) : le marqueur qui fait poser la variable sans question va à l'exécuteur (une tâche), jamais au Pilote.
test("startSession marks an executor's session for the launcher and the Pilot's not", async () => {
  const { ctx } = setup();
  await startSession(ctx, { name: DEV }, "T-77.4", "Fais", { permissionMode: "bypassPermissions" });
  await startSession(ctx, { name: DEV }, null, "Relis", { permissionMode: "bypassPermissions" });
  const runs = ctx.calls.map((c) => c.join(" ")).filter((c) => c.includes("-- hc run "));
  assert.ok(runs[0]!.includes(" --forge-executor "), runs[0]);
  assert.ok(!runs[1]!.includes("--forge-executor"), runs[1]);
});

// Le lien entre les deux côtés : le vrai lanceur exporte le dossier à claude, et refuse une forme hors de /tmp/forge-mission.
test("the launcher exports the mission temp folder to the agent, and refuses one outside /tmp/forge-mission", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "forge-agent-"));
  const root = "/tmp/forge-mission";
  const created = `${root}/test-${process.pid}`;
  let madeRoot = false;
  let madeFolder = false;
  try {
    // A folder of the right shape: one we create, else (the parent belongs to root, as in an executor) the mission's own TMPDIR, which we never remove.
    let mission: string | null = null;
    try {
      madeRoot = !existsSync(root);
      mkdirSync(created, { recursive: true });
      madeFolder = true;
      mission = created;
    } catch {
      const own = process.env.TMPDIR ?? "";
      if (/^\/tmp\/forge-mission\/[^/]+$/.test(own) && !own.includes("..") && existsSync(own)) mission = own;
    }
    mkdirSync(join(dir, "bin"));
    writeFileSync(join(dir, "bin", "claude"), '#!/bin/bash\necho "$TMPDIR $CLAUDE_CODE_TMPDIR"\n', { mode: 0o755 });
    writeFileSync(join(dir, "token"), "tok\n");
    // In a mission session these variables already name the mission folder: leave them out, so the folder claude prints can only come from the launcher's export.
    const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}`, FORGE_TOKEN_FILE: join(dir, "token") };
    for (const name of ["TMPDIR", "TMP", "TEMP", "CLAUDE_CODE_TMPDIR"]) delete env[name];
    const launch = (folder: string) => spawnSync("bash", [join(import.meta.dirname, "..", "..", "containers", "common", "forge-agent"), "--forge-tmpdir", folder], { encoding: "utf8", env });
    for (const bad of ["/etc", "/tmp/forge-mission/../x", "/tmp/forge-mission/a/b", "/tmp"]) assert.equal(launch(bad).status, 1, bad);
    if (mission === null) t.diagnostic("export half skipped: /tmp/forge-mission is not writable here and TMPDIR is not a mission folder");
    else assert.equal(launch(mission).stdout.trim(), `${mission} ${mission}`);
  } finally {
    rmSync(dir, { recursive: true });
    if (madeFolder) rmSync(created, { recursive: true, force: true });
    if (madeRoot) { try { rmdirSync(root); } catch { /* not empty: someone else's */ } }
  }
});
