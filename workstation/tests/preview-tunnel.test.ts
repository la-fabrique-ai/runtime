// forge preview on the Mac (spec 2026-12-14-host-preview-design.md, §5): the listeners, the pipes, the run on the host.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { cmdPreview } from "../src/commands/git/preview.ts";
import { openTunnel, type Pipe, type PipeSpawner } from "../src/services/preview/tunnel.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers } from "../../tests/lib/fake-rpc.ts";

let tmp: string;
const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR"];
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-preview-"));
  process.env.FORGE_HOME = tmp;
  process.env.FORGE_SSH_DIR = join(tmp, ".ssh");
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});
const host: LaptopHost = { name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] };

// A pipe that answers `<port>:<what it read>` and closes, or one held open until killed.
function pipes(hold = false) {
  const opened: number[] = [];
  let killed = 0;
  const spawn: PipeSpawner = (port) => {
    opened.push(port);
    const stdin = new PassThrough(), stdout = new PassThrough();
    let stop!: (code: number) => void;
    const done = new Promise<number>((r) => { stop = r; });
    if (!hold) stdin.once("data", (d: Buffer) => { stdout.end(`${port}:${d}`); stop(0); });
    const p: Pipe = { stdin, stdout, done, kill: () => { killed++; stdout.end(); stop(143); } };
    return p;
  };
  return { spawn, opened, get killed() { return killed; } };
}

// Une attente bornée : un test qui échoue le dit, il ne pend pas.
function within<T>(p: Promise<T>, ms = 2000): Promise<T> {
  return Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error(`nothing after ${ms} ms`)), ms).unref())]);
}
async function until(cond: () => boolean): Promise<void> {
  await within((async () => { while (!cond()) await new Promise((r) => setTimeout(r, 5)); })());
}

function exchange(port: number, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = connect({ host: "127.0.0.1", port }, () => s.write(text));
    let got = "";
    s.on("data", (d) => { got += d; });
    s.on("close", () => resolve(got));
    s.on("error", reject);
  });
}

// Raison 1 : chaque port de la liste a son écouteur, sur 127.0.0.1 seulement ; une connexion va par un relais au
// port du container qu'elle vise, jamais à un autre.
test("each forwarded port listens on 127.0.0.1 at a port of the system, and a connection goes to its own port", async () => {
  const p = pipes();
  const tunnel = await openTunnel([3000, 8025], p.spawn, () => {});
  try {
    const mac = tunnel.mac.get(8025)!;
    assert.ok(mac > 0 && mac !== 8025);
    assert.equal(await exchange(mac, "hello"), "8025:hello");
    assert.deepEqual(p.opened, [8025]);
    // Par une autre adresse de la machine (son réseau), personne n'écoute.
    const lan = Object.values(networkInterfaces()).flat().find((i) => i && !i.internal && i.family === "IPv4")?.address;
    if (lan !== undefined) {
      await assert.rejects(new Promise((resolve, reject) => {
        const sock = connect({ host: lan, port: mac }, () => { sock.destroy(); resolve(true); });
        sock.on("error", reject);
      }));
    }
  } finally { tunnel.close(); }
});

// Raison 3 : au plafond, une connexion attend qu'un relais se ferme ; passé son attente, elle est fermée sans relais.
test("at the cap a connection waits for a pipe to close, and past its wait it is closed", async () => {
  const p = pipes(true);
  const said: string[] = [];
  const tunnel = await openTunnel([3000], p.spawn, (l) => said.push(l), { max: 1, waitMs: 200 });
  try {
    const port = tunnel.mac.get(3000)!;
    const first = connect({ host: "127.0.0.1", port });
    await new Promise((r) => first.on("connect", r));
    await until(() => p.opened.length >= 1);
    const second = connect({ host: "127.0.0.1", port });
    await within(new Promise((r) => second.on("close", r)));
    assert.equal(p.opened.length, 1);
    assert.equal(said.length, 1);
    // Le premier fermé, une nouvelle connexion a son relais.
    first.destroy();
    await until(() => p.killed >= 1);
    const third = connect({ host: "127.0.0.1", port });
    await until(() => p.opened.length >= 2);
    third.destroy();
  } finally { tunnel.close(); }
});

const TICKET = {
  ticket: { id: "T-24", title: "x", status: "validation", repositories: [{ name: "api", base: "main" }, { name: "web", base: "main" }] },
  subtasks: [{ id: "T-24.1", repository: "web", position: 1, status: "done", kind: "implementation" }],
  requests: [], comments: [], actions: [],
};
// What the host says: the ticket (its repository is web, the second of the project), then web's list.
const hostSays = (launch: unknown) => [rpcAnswers("ticket.read", TICKET), rpcAnswers("launch.read", { repository: "web", launch })];
const LAUNCH = { setup: [], services: [
  { name: "Portail", run: "pnpm dev", url: "http://localhost:3000/app" },
  { name: "Mailpit", run: "mailpit", ports: [8025] },
] };

// Raison 5 : la liste de l'hôte, ses ports donnés à l'hôte, le run par la connexion de l'aperçu sans l'agent ; la
// première page s'ouvre quand elle répond par le relais ; à la fin, les écouteurs se ferment.
test("forge preview runs the host's launch list with the Mac's ports, and opens the first page once it answers", async () => {
  const ctx = fakeContext({ rules: hostSays(LAUNCH) });
  const runs: string[][] = [];
  let finish!: (code: number) => void;
  const browsed: string[] = [];
  let closed = 0;
  const done = cmdPreview(ctx, "T-24", { host: "forge-local", yes: true, deps: {
    pipe: pipes().spawn,
    run: (argv) => { runs.push(argv); return { done: new Promise((r) => { finish = r; }), kill: () => {} }; },
    probe: async () => true,
    connected: async () => true,
    open: (url) => { browsed.push(url); return { close: async () => { closed++; } }; },
  } });
  await until(() => browsed.length > 0);
  const line = runs[0]!.join(" ");
  assert.ok(line.startsWith("ssh -a -o ForwardAgent=no -o ClearAllForwardings=yes"), line);
  const m = /'forge-host' 'team' 'preview' 'run' 'T-24' '--ports' '3000=(\d+),8025=(\d+)'/.exec(line);
  assert.ok(m, line);
  // The list asked for is the ticket's repository's: web, though api comes first in the project.
  assert.deepEqual(requests(ctx).filter((r) => r.verb === "launch.read").map((r) => r.params), [{ repository: "web" }]);
  assert.equal(browsed[0], `http://127.0.0.1:${m![1]}/app`);
  finish(0);
  assert.equal(await done, 0);
  // Raison 1 : le navigateur isolé se ferme (et son profil s'efface) avec l'aperçu.
  assert.equal(closed, 1);
  await assert.rejects(exchange(Number(m![1]), "x"));
});

// Raison 5 : sans liste de lancement, rien ne tourne ; un non à la question, rien non plus.
test("forge preview refuses a host without a launch list, and a no runs nothing", async () => {
  const runs: string[][] = [];
  const deps = { run: (argv: string[]) => { runs.push(argv); return { done: Promise.resolve(0), kill: () => {} }; } };
  const none = fakeContext({ rules: hostSays(null) });
  await assert.rejects(cmdPreview(none, "T-24", { host: "forge-local", yes: true, deps }), /no launch list/);
  const no = fakeContext({ rules: hostSays(LAUNCH), answers: [2] });
  assert.equal(await cmdPreview(no, "T-24", { host: "forge-local", deps }), 1);
  // Sans ticket ni --main, rien.
  await assert.rejects(cmdPreview(no, undefined, { host: "forge-local", yes: true, deps }), /usage: forge preview/);
  assert.deepEqual(runs, []);
});

// --main (spec §6) : le premier dépôt du projet, sa liste de lancement, le run avec --main passé à l'hôte.
test("forge preview --main runs the project's first repository's launch list, with --main to the host", async () => {
  const project = {
    project: {
      repositories: { web: { repo: "o/web", deployKey: false, base: "main" } },
      executors: { count: 1, memory: null }, control: { memory: null },
    },
    vm: false, host: { memoryBytes: 16e9, cpus: 4, reserveBytes: 1e9 }, bases: { web: "main" }, read: {}, studio: null,
  };
  const ctx = fakeContext({ rules: [rpcAnswers("project.read", project), rpcAnswers("launch.read", { repository: "web", launch: LAUNCH })] });
  const runs: string[][] = [];
  let finish!: (code: number) => void;
  const browsed: string[] = [];
  const done = cmdPreview(ctx, undefined, { host: "forge-local", yes: true, main: true, deps: {
    pipe: pipes().spawn,
    run: (argv) => { runs.push(argv); return { done: new Promise((r) => { finish = r; }), kill: () => {} }; },
    probe: async () => true,
    connected: async () => true,
    open: (url) => { browsed.push(url); return { close: async () => {} }; },
  } });
  await until(() => browsed.length > 0);
  const line = runs[0]!.join(" ");
  assert.ok(line.includes("'preview' 'run' '--' '--main'"), line);
  // The list asked for is the project's first repository's.
  assert.deepEqual(requests(ctx).filter((r) => r.verb === "launch.read").map((r) => r.params), [{ repository: "web" }]);
  finish(0);
  assert.equal(await done, 0);
});

// Raison 1 : la fenêtre de Voir fermée (un signal) arrête le run, puis ferme le navigateur et son profil.
test("a signal stops the run, then closes the preview's browser", async () => {
  const ctx = fakeContext({ rules: hostSays(LAUNCH) });
  let finish!: (code: number) => void;
  let stop!: () => void;
  let closed = 0, opened = 0;
  const done = cmdPreview(ctx, "T-24", { host: "forge-local", yes: true, deps: {
    pipe: pipes().spawn,
    run: () => ({ done: new Promise((r) => { finish = r; }), kill: () => finish(130) }),
    probe: async () => true,
    connected: async () => true,
    open: () => { opened++; return { close: async () => { closed++; } }; },
    onSignal: (s) => { stop = s; return () => {}; },
  } });
  await until(() => opened > 0);
  stop();
  assert.equal(await within(done), 130);
  assert.equal(closed, 1);
});

// Raison 3 : un seul forge preview d'un hôte à la fois depuis ce Mac : le second refuse avant d'ouvrir quoi que ce
// soit (il refermerait la connexion du premier) ; le verrou d'un forge preview parti est repris.
test("a second forge preview of the same host is refused while one lives, and a gone one's lock is taken over", async () => {
  const { previewLockFile } = await import("../src/services/preview/tunnel.ts");
  const { selectHost } = await import("../src/services/host/state.ts");
  const ctx = fakeContext({ rules: hostSays(LAUNCH) });
  const host = await selectHost(ctx, "forge-local");
  mkdirSync(dirname(previewLockFile(host)), { recursive: true });
  writeFileSync(previewLockFile(host), `${process.ppid}\n`);
  const runs: string[][] = [];
  const deps = { run: (argv: string[]) => { runs.push(argv); return { done: Promise.resolve(0), kill: () => {} }; },
    pipe: pipes().spawn, probe: async () => true, connected: async () => true, open: () => null };
  await assert.rejects(cmdPreview(ctx, "T-24", { host: "forge-local", yes: true, deps }), /already runs from this Mac/);
  assert.deepEqual(runs, []);
  writeFileSync(previewLockFile(host), "999999999\n");
  assert.equal(await cmdPreview(fakeContext({ rules: hostSays(LAUNCH) }), "T-24", { host: "forge-local", yes: true, deps }), 0);
  assert.equal(runs.length, 1);
  assert.equal(existsSync(previewLockFile(host)), false);
});

// Raison 1 : aucun essai de page avant que la connexion du run soit authentifiée (chaque essai, sinon, demande la clé).
test("no page is tried before the run's connection is up", async () => {
  const ctx = fakeContext({ rules: hostSays(LAUNCH) });
  let up = false, probed = 0, checks = 0;
  let finish!: (code: number) => void;
  const done = cmdPreview(ctx, "T-24", { host: "forge-local", yes: true, deps: {
    pipe: pipes().spawn, pollMs: 1,
    run: () => ({ done: new Promise((r) => { finish = r; }), kill: () => {} }),
    connected: async () => { checks++; return up; },
    probe: async () => { probed++; return true; },
    open: () => null,
  } });
  await until(() => checks >= 3);
  assert.equal(probed, 0);
  up = true;
  await until(() => probed > 0);
  finish(0);
  assert.equal(await within(done), 0);
});
