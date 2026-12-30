import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { spawn } from "node:child_process";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closedWithin, crowd, drip } from "../../tests/lib/api-crowd.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { Journal } from "../src/container-api/journal.ts";
import { REQUEST_MAX } from "../src/container-api/limits.ts";
import { hostSocketPath, serveApi } from "../src/container-api/server.ts";

const cfg = parseConfig("/c.json", {
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 2 } },
});
const NAMES = ["agent-control", "agent-executor-1", "agent-executor-2"];

let root: string;
let stop: AbortController;
let served: Promise<void>;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "forge-api-"));
  process.env.FORGE_API_RUNTIME = join(root, "run");
  // The host watch writes its kept result in the data folder: keep it in the temp dir.
  process.env.XDG_DATA_HOME = join(root, "d");
  const fake = FakeIncus.withRuntime();
  for (const n of NAMES) fake.addInstance("agent-forge", n, { status: "Running" });
  stop = new AbortController();
  served = serveApi({
    ctx: fakeContext({ incus: fake }), cfg, journal: Journal.open(join(root, "journal.jsonl")),
    secrets: [], now: () => new Date(),
  }, stop.signal);
  // Les sockets existent quand la dernière écoute est posée.
  for (let i = 0; i < 100 && !existsSync(hostSocketPath(NAMES.at(-1)!)); i++) await new Promise((r) => setTimeout(r, 10));
});
afterEach(async () => {
  stop.abort();
  await served;
  rmSync(root, { recursive: true, force: true });
  delete process.env.FORGE_API_RUNTIME;
  delete process.env.XDG_DATA_HOME;
});

// Envoie `payload`, lit jusqu'à la fermeture.
function talk(container: string, payload: string | Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = connect(hostSocketPath(container));
    let out = "";
    s.setEncoding("utf8");
    s.on("data", (c) => (out += c));
    s.on("close", () => resolve(out));
    s.on("error", (e) => (/EPIPE|ECONNRESET/.test(String(e)) ? undefined : reject(e)));
    s.write(payload);
  });
}

test("each container of the project has a private socket in a private directory", () => {
  for (const n of NAMES) assert.equal(statSync(hostSocketPath(n)).mode & 0o777, 0o600, n);
  assert.equal(statSync(process.env.FORGE_API_RUNTIME!).mode & 0o777, 0o700);
});

test("the caller is the socket's container: the same line gets each container's own answer", async () => {
  assert.deepEqual(JSON.parse(await talk("agent-executor-1", '{"op":"status"}\n')), { ok: true, mission: null });
  const control = JSON.parse(await talk("agent-control", '{"op":"status"}\n')) as { executors: { name: string }[] };
  assert.deepEqual(control.executors.map((e) => e.name), ["agent-executor-1", "agent-executor-2"]);
});

test("a line that never ends is refused at the cap, and the connection closes", async () => {
  const out = await talk("agent-executor-1", Buffer.alloc(REQUEST_MAX + 1, 0x61));
  assert.equal(out, '{"ok":false,"error":"request too long"}\n');
});

// Le serveur du beforeEach s'arrête ; un autre prend sa place, au délai de ligne
// court et aux appels lents (un `assign` sur un hôte chargé dépasse ce délai).
async function restartSlow(lineTimeoutMs: number, execDelayMs: number): Promise<void> {
  stop.abort();
  await served;
  const fake = FakeIncus.withRuntime();
  for (const n of NAMES) fake.addInstance("agent-forge", n, { status: "Running" });
  const base = fakeContext({ incus: fake });
  const ctx = { ...base, exec: async (...args: Parameters<typeof base.exec>) => {
    await new Promise((r) => setTimeout(r, execDelayMs));
    return base.exec(...args);
  } };
  stop = new AbortController();
  served = serveApi({
    ctx, cfg, journal: Journal.open(join(root, "slow.jsonl")), secrets: [], now: () => new Date(), lineTimeoutMs,
  }, stop.signal);
  for (let i = 0; i < 100 && !existsSync(hostSocketPath(NAMES.at(-1)!)); i++) await new Promise((r) => setTimeout(r, 10));
}

test("a request slower than the line timeout still gets its answer", async () => {
  await restartSlow(100, 300);
  const out = await talk("agent-executor-1", '{"op":"status"}\n');
  assert.equal((JSON.parse(out) as { ok: boolean }).ok, true, out);
});

test("a line still unfinished at the line timeout is cut", async () => {
  await restartSlow(100, 0);
  assert.equal(await talk("agent-executor-1", '{"op":"status"'), "");
});

// Raison 1 : un délai total, pas un délai de silence. Un octet toutes les 50 ms
// tiendrait sans fin sous un délai de silence de 300 ms.
test("a client sending its line drop by drop is cut at the line timeout", async () => {
  await restartSlow(300, 0);
  const lasted = await drip(() => connect(hostSocketPath("agent-executor-1")), 50, 3000);
  assert.ok(lasted < 3000, `not cut, or cut after ${lasted} ms`);
});

// Raison 1 : au-delà de 64 connexions ouvertes en même temps sur une socket, la
// suivante est fermée sans attendre, et les ouvertes restent servies.
test("the connection over the cap is closed, and the open ones are still served", async () => {
  const open = () => connect(hostSocketPath("agent-executor-1"));
  const held = await crowd(open, 64);
  try {
    assert.equal(await closedWithin(open(), 10_000), "");
    const first = closedWithin(held[0]!, 10_000);
    held[0]!.write('{"op":"status"}\n');
    assert.deepEqual(JSON.parse((await first) ?? "null"), { ok: true, mission: null });
  } finally {
    for (const s of held) s.destroy();
  }
});

test("a socket path over the Unix limit is refused", () => {
  process.env.FORGE_API_RUNTIME = "/run/user/1000/" + "d".repeat(35);
  assert.throws(() => hostSocketPath("agent-" + "x".repeat(56)), /longer than 107 bytes/);
});

test("aborting closes every listener and removes the socket files", async () => {
  const paths = NAMES.map(hostSocketPath);
  stop.abort();
  await served;
  assert.ok(paths.every((p) => !existsSync(p)));
});

// Un hôte sans projet : le service ne sort pas (systemd le relancerait en
// boucle), et s'arrête proprement sur SIGTERM.
test("forge api serve with no project keeps running, and stops cleanly on SIGTERM", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-api-idle-"));
  try {
    const child = spawn(join(import.meta.dirname, "..", "forge-host"), ["api", "serve"], {
      env: { ...process.env, FORGE_HOME: dir, XDG_CONFIG_HOME: join(dir, "c"), XDG_DATA_HOME: join(dir, "d"), FORGE_API_RUNTIME: join(dir, "run") },
    });
    let exited: number | null | undefined;
    child.on("close", (code) => { exited = code; });
    let out = "";
    child.stdout.on("data", (c) => (out += c));
    // 60 s : sous la charge de la suite entière le démarrage dépasse 5 s, et un SIGTERM avant le gestionnaire tue le programme (code null).
    for (let i = 0; i < 1200 && !out.includes("serving 0 socket(s)") && exited === undefined; i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(out.includes("serving 0 socket(s)"), `the service never became ready: ${out}`);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(exited, undefined, "the service exited by itself");
    child.kill("SIGTERM");
    for (let i = 0; i < 200 && exited === undefined; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(exited, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
