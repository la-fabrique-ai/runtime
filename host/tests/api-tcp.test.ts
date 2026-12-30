// Le canal TCP de l'API, pour les VM d'exécuteur (spec 5.6) : le secret nomme
// l'appelant, jamais ce que la requête dit d'autre.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { connect, createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closedWithin, crowd, drip } from "../../tests/lib/api-crowd.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig, type ForgeConfig } from "../src/services/config/config.ts";
import { Journal, readEntries } from "../src/container-api/journal.ts";
import { REQUEST_MAX } from "../src/container-api/limits.ts";
import { ensureSecret } from "../src/container-api/secrets.ts";
import { hostSocketPath, serveApi, type ServeDeps } from "../src/container-api/server.ts";

const project = (kind: string) => parseConfig("/c.json", {
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 2, kind } },
});
const NAMES = ["agent-control", "agent-executor-1", "agent-executor-2"];

let root: string;
let stop: AbortController;
let served: Promise<void> | null;
let port: number;
let ctx: ReturnType<typeof fakeContext>;

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const p = (s.address() as { port: number }).port;
  await new Promise((r) => s.close(r));
  return p;
}

const journal = () => readEntries(join(root, "journal.jsonl"));

async function start(cfg: ForgeConfig, extra: Partial<ServeDeps> = {}): Promise<void> {
  const fake = FakeIncus.withRuntime();
  for (const n of NAMES) fake.addInstance("agent-forge", n, { status: "Running" });
  ctx = fakeContext({ incus: fake });
  stop = new AbortController();
  served = serveApi({
    ctx, cfg, journal: Journal.open(join(root, "journal.jsonl")), secrets: [], now: () => new Date(),
    vmEndpoint: { host: "127.0.0.1", port },
    // La surveillance de l'hôte lit les instances d'elle-même : ce fichier compte ce qu'une DEMANDE fait appeler (host-watch.test.ts prouve qu'elle démarre).
    hostWatchMs: 0, ...extra,
  }, stop.signal);
  // Les sockets existent quand la dernière écoute est posée.
  const last = cfg.project?.executors.kind === "vm" ? "agent-control" : NAMES.at(-1)!;
  for (let i = 0; i < 100 && !existsSync(hostSocketPath(last)); i++) await new Promise((r) => setTimeout(r, 10));
}
async function halt(): Promise<void> {
  stop.abort();
  await served;
  served = null;
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "forge-api-tcp-"));
  process.env.FORGE_API_RUNTIME = join(root, "run");
  process.env.XDG_DATA_HOME = join(root, "data");
  port = await freePort();
});
afterEach(async () => {
  if (served) await halt();
  rmSync(root, { recursive: true, force: true });
  delete process.env.FORGE_API_RUNTIME;
  delete process.env.XDG_DATA_HOME;
});

// Envoie `payload` (par TCP, ou sur la socket d'un container), lit jusqu'à la fermeture.
function talk(payload: string | Buffer, unix?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = unix === undefined ? connect(port, "127.0.0.1") : connect(hostSocketPath(unix));
    let out = "";
    s.setEncoding("utf8");
    s.on("data", (c) => (out += c));
    s.on("close", () => resolve(out));
    s.on("error", (e) => (/EPIPE|ECONNRESET/.test(String(e)) ? undefined : reject(e)));
    s.write(payload);
  });
}
const line = (req: object) => `${JSON.stringify(req)}\n`;
async function untilListening(): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const ok = await new Promise<boolean>((r) => {
      const s = connect(port, "127.0.0.1", () => { s.destroy(); r(true); });
      s.on("error", () => r(false));
    });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("the TCP listener never came up");
}

const REFUSED = '{"ok":false,"error":"unknown caller"}\n';

// Raison 1, une voie d'entrée chacune : sans secret, avec un faux, avec une ligne trop longue.
test("a request without a secret, or with an unknown one, is refused and nothing is handled", async () => {
  ensureSecret("agent-executor-1");
  await start(project("vm"));
  await untilListening();
  assert.equal(await talk(line({ op: "nope" })), REFUSED);
  assert.equal(await talk(line({ op: "nope", secret: "0".repeat(64) })), REFUSED);
  assert.equal(await talk(line({ op: "nope", secret: 7 })), REFUSED);
  assert.equal(await talk("not json\n"), REFUSED);
  assert.deepEqual(journal(), []);
  assert.deepEqual(ctx.calls, []);
});

test("a line over REQUEST_MAX is refused at the cap, and the connection closes", async () => {
  ensureSecret("agent-executor-1");
  await start(project("vm"));
  await untilListening();
  assert.equal(await talk(Buffer.alloc(REQUEST_MAX + 1, 0x61)), '{"ok":false,"error":"request too long"}\n');
  assert.deepEqual(journal(), []);
});

// Raison 1, la voie TCP : avant tout secret, un client goutte à goutte est coupé
// au délai total, et la connexion de trop est fermée.
test("a TCP client sending its line drop by drop is cut at the line timeout", async () => {
  ensureSecret("agent-executor-1");
  await start(project("vm"), { lineTimeoutMs: 300 });
  await untilListening();
  const lasted = await drip(() => connect(port, "127.0.0.1"), 50, 3000);
  assert.ok(lasted < 3000, `not cut, or cut after ${lasted} ms`);
});

// 64 connexions de seize sources (la boucle locale répond à tout 127/8) : la
// 65e est fermée.
test("the TCP connection over the cap is closed, and the open ones are still served", async () => {
  const secret = ensureSecret("agent-executor-1");
  await start(project("vm"));
  await untilListening();
  let k = 0;
  const spread = () => connect({ port, host: "127.0.0.1", localAddress: `127.0.1.${1 + (k++ % 16)}` });
  const held = await crowd(spread, 64);
  try {
    assert.equal(await closedWithin(connect({ port, host: "127.0.0.1", localAddress: "127.0.2.1" }), 10_000), "");
    const first = closedWithin(held[0]!, 10_000);
    held[0]!.write(line({ op: "status", secret }));
    assert.deepEqual(JSON.parse((await first) ?? "null"), { ok: true, mission: null });
  } finally {
    for (const s of held) s.destroy();
  }
});

// Raison 1 : une VM ne remplit pas seule le canal que les autres partagent.
// Au-delà de 4 connexions d'une même adresse, la suivante est fermée ; une
// autre adresse est encore servie. Raison 3 : ses connexions fermées, la
// source retrouve ses places.
test("one source over its own cap is closed, another is still served, and the places come back", async () => {
  const secret = ensureSecret("agent-executor-1");
  await start(project("vm"));
  await untilListening();
  const from = (a: string) => () => connect({ port, host: "127.0.0.1", localAddress: a });
  const asks = (s: ReturnType<typeof connect>) => {
    const answer = closedWithin(s, 10_000);
    s.write(line({ op: "status", secret }));
    return answer.then((a) => JSON.parse(a ?? "null"));
  };
  const held = await crowd(from("127.0.3.1"), 4);
  try {
    assert.equal(await closedWithin(from("127.0.3.1")(), 10_000), "");
    assert.deepEqual(await asks(from("127.0.3.2")()), { ok: true, mission: null });
  } finally {
    for (const s of held) s.destroy();
  }
  await new Promise((r) => setTimeout(r, 100));
  const again = await crowd(from("127.0.3.1"), 4);
  for (const s of again.slice(1)) s.destroy();
  assert.deepEqual(await asks(again[0]!), { ok: true, mission: null });
});

test("another executor's secret acts as that executor, and only as it", async () => {
  ensureSecret("agent-executor-1");
  const two = ensureSecret("agent-executor-2");
  await start(project("vm"));
  await untilListening();
  await talk(line({ op: "nope", secret: two }));
  assert.deepEqual(journal().map((e) => e.caller), ["agent-executor-2"]);
});

// Raison 2 : un verbe reçoit la même réponse sur les deux transports, un
// verbe du contrôle envoyé avec le secret d'un exécuteur compris.
test("the same verbs get the same answers on the socket of a container and on TCP", async () => {
  const requests = [{ op: "status" }, { op: "assign", to: "agent-executor-2" }, { op: "nope" }];
  await start(project("container"));
  const unix = [];
  for (const r of requests) unix.push(await talk(line(r), "agent-executor-1"));
  await halt();
  const one = ensureSecret("agent-executor-1");
  await start(project("vm"));
  await untilListening();
  const tcp = [];
  for (const r of requests) tcp.push(await talk(line({ ...r, secret: one })));
  assert.deepEqual(tcp, unix);
  assert.equal((JSON.parse(tcp[1]) as { ok: boolean }).ok, false);
});

test("a container project opens no TCP listener; a VM project gives its executors no socket", async () => {
  ensureSecret("agent-executor-1");
  await start(project("container"));
  await assert.rejects(new Promise((resolve, reject) => {
    const s = connect(port, "127.0.0.1", () => { s.destroy(); resolve(null); });
    s.on("error", reject);
  }), /ECONNREFUSED/);
  await halt();
  await start(project("vm"));
  await untilListening();
  assert.equal(existsSync(hostSocketPath("agent-control")), true);
  assert.equal(existsSync(hostSocketPath("agent-executor-1")), false);
});

// Raison 3 : une écoute TCP qui ne peut pas se lier (le bridge pas encore là au
// démarrage) ne ferme pas les sockets des containers, et se retente seule.
test("a TCP bind that fails leaves the containers' sockets serving, and is retried", async () => {
  const one = ensureSecret("agent-executor-1");
  const squatter: Server = createServer();
  await new Promise<void>((r) => squatter.listen(port, "127.0.0.1", r));
  await start(project("vm"), { vmRetryMs: 50 });
  const control = JSON.parse(await talk(line({ op: "status" }), "agent-control")) as { ok: boolean };
  assert.equal(control.ok, true);
  await new Promise((r) => squatter.close(r));
  await untilListening();
  assert.deepEqual(JSON.parse(await talk(line({ op: "status", secret: one }))), { ok: true, mission: null });
});
