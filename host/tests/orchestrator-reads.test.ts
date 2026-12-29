// Les lectures et les gestes de l'hôte par la socket de l'orchestrateur (T-75.3, design lectures-rapides §3 et §7).
// Rule 1 (a boundary): what comes from the container is bounded, read as JSON and checked; a request that is not
// answered fails alone. Rule 2 (a contract between two sides): the old path stays for a host not yet migrated.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { PROVISIONING_KEY } from "../src/services/incus/containers.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { RpcError } from "../../shared/src/workstation-api/envelope.ts";
import { humanClient, humanCall, readControl } from "../src/workstation-api/control.ts";
import { askSocket, REPLY_MAX } from "../src/workstation-api/orchestrator-socket.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { humanSocketPath, ensureSocketDir, pilotSocketPath } from "../src/container-api/orchestrator-access.ts";

let home: string;
const servers: Server[] = [];
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir().length <= 16 ? tmpdir() : "/tmp", "fo-")));
  delete process.env.XDG_DATA_HOME;
  process.env.FORGE_HOME = home;
});
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  rmSync(home, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

// A stand-in for the orchestrator: `answer` gets each request line and the socket; it writes what it wants.
async function serve(path: string, answer: (line: string, s: Socket) => void): Promise<void> {
  mkdirSync(join(path, ".."), { recursive: true });
  const server = createServer((s) => {
    let buf = "";
    s.on("error", () => {});
    s.on("data", (c) => {
      buf += c.toString();
      const nl = buf.indexOf("\n");
      if (nl >= 0) answer(buf.slice(0, nl), s);
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(path, r));
}
const reply = (o: unknown) => (_l: string, s: Socket) => void s.end(`${JSON.stringify(o)}\n`);
const code = async (p: Promise<unknown>): Promise<string> => {
  try { await p; } catch (e) { return e instanceof RpcError ? e.code : "other"; }
  return "none";
};

const TICKET = { ok: true, ticket: { id: "T-1" }, subtasks: [], requests: [], comments: [], runs: [{ x: 1 }], extra: "dropped" };

test("a read goes by the host's socket and starts no program", async () => {
  ensureSocketDir();
  const seen: string[] = [];
  await serve(pilotSocketPath(), (l, s) => { seen.push(l); reply(l.includes('"tickets"') ? { ok: true, tickets: [], problems: ["p"] } : TICKET)(l, s); });
  const f = fakeContext();
  assert.deepEqual(await readControl(f, { op: "tickets", status: ["dev"] }), { tickets: [], problems: ["p"] });
  const t = (await readControl(f, { op: "ticket", id: "T-1" })) as Record<string, unknown>;
  assert.equal(t.extra, undefined);
  assert.deepEqual(t.briefs, []);
  // Les passages du contrôle arrivent à la lecture de l'hôte (T-129.2) : sans eux, `runs` était vide pour chaque sous-tâche.
  assert.deepEqual(t.runs, [{ x: 1 }]);
  assert.deepEqual(seen.map((l) => JSON.parse(l)), [{ op: "tickets", status: ["dev"] }, { op: "ticket", id: "T-1" }]);
  assert.equal(f.calls.length, 0);
});

test("an answer longer than the host reads is refused, and so is one that is not JSON or not the expected shape", async () => {
  ensureSocketDir();
  const answers: string[] = [];
  await serve(pilotSocketPath(), (_l, s) => void s.end(answers.shift()!));
  const f = fakeContext();
  answers.push(`${"x".repeat(REPLY_MAX + 1)}\n`);
  assert.equal(await code(readControl(f, { op: "tickets" })), "control-unreachable");
  answers.push("not json\n");
  assert.equal(await code(readControl(f, { op: "tickets" })), "control-unreachable");
  answers.push(`${JSON.stringify({ ok: true, tickets: "no" })}\n`);
  assert.equal(await code(readControl(f, { op: "tickets" })), "control-unreachable");
  answers.push(`${JSON.stringify({ ok: true, ticket: { id: 4 } })}\n`);
  assert.equal(await code(readControl(f, { op: "ticket", id: "T-1" })), "control-unreachable");
  // A closed connection without a line is no answer.
  answers.push("");
  assert.equal(await code(readControl(f, { op: "mission", id: "T-1" })), "control-unreachable");
  answers.push(`${"y".repeat(50)}\n`);
  await assert.rejects(askSocket(pilotSocketPath(), "{}", { timeoutMs: 1_000, maxBytes: 10 }), (e: { why?: string }) => e.why === "too-large");
});

test("a request the orchestrator does not answer times out alone: the others are answered", async () => {
  ensureSocketDir();
  await serve(pilotSocketPath(), (l, s) => { if (l.includes("T-9")) return; reply({ ok: true, mission: { spec: null } })(l, s); });
  const f = fakeContext();
  const started = Date.now();
  const [slow, fast] = await Promise.all([
    code(readControl(f, { op: "mission", id: "T-9" }, 300)),
    readControl(f, { op: "mission", id: "T-1" }, 300),
  ]);
  assert.equal(slow, "control-unreachable");
  assert.deepEqual(fast, { spec: null });
  assert.ok(Date.now() - started < 2_000);
});

test("a refusal keeps its code and the version it carries; a stopped orchestrator is control-unreachable", async () => {
  ensureSocketDir();
  await serve(humanSocketPath(), reply({ ok: false, error: "T-1: the spec is at revision 4", code: "stale", current: 4 }));
  const f = fakeContext();
  await assert.rejects(humanCall(f, { op: "approve", id: "T-1" }), (e: RpcError) => e.code === "stale" && e.current === 4);
  const r = await humanClient(f, { op: "approve", id: "T-1" });
  assert.equal(r.code, 1);
  assert.equal(JSON.parse(r.reply).code, "stale");
  servers.pop()!.close();
  rmSync(humanSocketPath(), { force: true });
  // No socket file any more: this is the old path (no program is faked here, so it fails as an unreachable control).
  assert.equal(await code(humanCall(fakeContext(), { op: "approve", id: "T-1" })), "control-unreachable");
});

test("a gesture through the socket answers 0 with its line, and 2 when nothing answers", async () => {
  ensureSocketDir();
  await serve(humanSocketPath(), (l, s) => { if (!l.includes("silent")) reply({ ok: true, already: false })(l, s); });
  const f = fakeContext();
  assert.deepEqual(await humanClient(f, { op: "merge-ticket", id: "T-1" }), { code: 0, reply: '{"ok":true,"already":false}' });
  assert.equal(f.calls.length, 0);
  const g = await Promise.race([humanClient(f, { op: "merge-ticket", id: "silent" }), new Promise<null>((r) => setTimeout(() => r(null), 100))]);
  assert.equal(g, null, "the silent request is still waiting, it did not block the answered one above");
});

test("a host without the orchestrator's container reads the control as before", async () => {
  const f = fakeContext({ rules: [{ match: "forge-team tickets", stdout: '{"tickets":[],"problems":[]}' }] });
  // No socket file: the lookup of the instances comes first (the fake has none), so the control is not running.
  assert.equal(await code(readControl(f, { op: "tickets" })), "control-unreachable");
  assert.ok(f.calls.some((c) => c.includes("list")), "the old path asked Incus");
});

test("the host announces the socket, for a console that asks before it relies on it", async () => {
  assert.ok((await declaredCapabilities()).includes("orchestrator.socket"));
});

// A socket file left by a container that is gone: the process that bound it died, nobody listens.
function staleSocket(path: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  const r = spawnSync(process.execPath, ["-e",
    "require('node:net').createServer().listen(process.argv[1], () => process.kill(process.pid, 'SIGKILL'))", path]);
  assert.equal(r.signal, "SIGKILL");
}
const withOrchestrator = (config: Record<string, string>) => {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", "agent-orchestrator", { config });
  // A running control that would answer the old path: a fallback that is not closed would succeed.
  fake.addInstance("agent-forge", "agent-control");
  return fakeContext({ incus: fake, rules: [{ match: "forge-team tickets", stdout: '{"tickets":[],"problems":[]}' }] });
};

test("a socket file nobody listens on is not live: sealed, the incus exec fallback is closed and fails", async () => {
  ensureSocketDir();
  staleSocket(pilotSocketPath());
  staleSocket(humanSocketPath());
  const sealed = withOrchestrator({});
  assert.equal(await code(readControl(sealed, { op: "tickets" })), "control-unreachable");
  assert.equal(await code(humanCall(sealed, { op: "approve", id: "T-1" })), "control-unreachable");
  assert.equal((await humanClient(sealed, { op: "approve", id: "T-1" })).code, 2);
  assert.ok(!sealed.calls.some((c) => c.includes("exec")), "nothing was run in a container");
  const provisioning = withOrchestrator({ [PROVISIONING_KEY]: "1" });
  assert.deepEqual(await readControl(provisioning, { op: "tickets" }), { tickets: [], problems: [] });
});

test("a stale socket file with the orchestrator absent keeps the fallback", async () => {
  ensureSocketDir();
  staleSocket(pilotSocketPath());
  // The fake has no control: the old path ran and failed on its own, not on the seal.
  await assert.rejects(readControl(fakeContext({ incus: FakeIncus.withRuntime() }), { op: "tickets" }), (e: RpcError) => /agent-control is not running/.test(e.message));
});

test("a failed incus list does not open the fallback", async () => {
  ensureSocketDir();
  staleSocket(pilotSocketPath());
  const f = fakeContext({ rules: [{ match: "list -f json", code: 1, stderr: "boom" }, { match: "forge-team tickets", stdout: '{"tickets":[],"problems":[]}' }] });
  assert.equal(await code(readControl(f, { op: "tickets" })), "control-unreachable");
  assert.ok(!f.calls.some((c) => c.includes("exec")));
});

// T-113, règle 1 (un texte d'agent) et règle 2 (un contrat) : le carnet se lit par le canal de l'humain seul, et le poste est
// prévenu par une capacité.
test("the host announces the notebook read, and the notebook is read from the human's socket only", async () => {
  assert.ok((await declaredCapabilities()).includes("notebook.read"));
  ensureSocketDir();
  const entry = { id: "qa-1-0", ticket: "T-1", event: "1", at: "2026-12-21T10:00:00.000Z", kind: "vulnerability", files: [], title: "Old hole", text: "Detail.", urgent: true, author: "qa" };
  let asked = "";
  await serve(humanSocketPath(), (l, s) => { asked = l; reply({ ok: true, entries: [entry], truncated: false })(l, s); });
  let pilotAsked = false;
  await serve(pilotSocketPath(), (l, s) => { pilotAsked = true; reply({ ok: false, error: "no" })(l, s); });
  const { readNotebook } = await import("../src/workstation-api/reads.ts");
  assert.deepEqual(await readNotebook(fakeContext()), { entries: [entry], truncated: false });
  assert.deepEqual(JSON.parse(asked), { op: "notebook" });
  assert.equal(pilotAsked, false);
});

test("the notebook read passes the page entries on to the channel only when they are given", async () => {
  ensureSocketDir();
  let asked = "";
  await serve(humanSocketPath(), (l, s) => { asked = l; reply({ ok: true, entries: [], truncated: false })(l, s); });
  const { readNotebook } = await import("../src/workstation-api/reads.ts");
  await readNotebook(fakeContext(), { offset: 100, limit: 50 });
  assert.deepEqual(JSON.parse(asked), { op: "notebook", offset: 100, limit: 50 });
});

test("an answer of the notebook that is not a list of entries is unreadable, never passed on", async () => {
  ensureSocketDir();
  await serve(humanSocketPath(), reply({ ok: true, entries: "x" }));
  const { readNotebook } = await import("../src/workstation-api/reads.ts");
  assert.equal(await code(readNotebook(fakeContext())), "control-unreachable");
});
