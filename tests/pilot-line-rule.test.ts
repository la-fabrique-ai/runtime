// T-161.2 : la règle des lignes au Pilote, de bout en bout entre l'orchestrateur (la file, le compte, les raisons) et l'hôte (« au
// repos ? », la garde de 60 s, le délai d'une session bloquée), avec une session simulée et une horloge qu'on avance. Raison 3 (une
// machine à états : ce qui est tapé, quand, et le passage « à vous ») et raison 1 pour la ligne (un texte fixe, un ticket validé).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "./lib/fake-context.ts";
import { useHome } from "./lib/control-fixture.ts";
import { openMarkdownBase } from "../containers/control/src/tickets/markdown-base.ts";
import type { Connector } from "../containers/control/src/tickets/connector.ts";
import type { HostApi, PilotAskRequest } from "../containers/control/src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../containers/control/src/orchestrator/channel.ts";
import { pilotPass, REPEAT_REST_MS, STUCK_MS } from "../containers/control/src/orchestrator/pilot-line.ts";
import { pilotRequest, requestLine } from "../host/src/services/sessions/pilot-request.ts";
import { noteTold } from "../host/src/services/sessions/pilot-queue.ts";

useHome();
type Reply = { ok: boolean; [k: string]: unknown };
type Status = "idle" | "working" | "blocked" | "absent" | "unknown";
const MIN = 60_000;
const SESSION: Record<Status, string> = {
  idle: '{"argv":["/usr/local/bin/forge-agent"],"state":"live","address":"t7","pid":21,"status":{"state":"idle"}}',
  working: '{"argv":["/usr/local/bin/forge-agent"],"state":"live","address":"t7","pid":21,"status":{"state":"working"}}',
  blocked: '{"argv":["/usr/local/bin/forge-agent"],"state":"live","address":"t7","pid":21,"status":{"state":"blocked"}}',
  unknown: '{"argv":["/usr/local/bin/forge-agent"],"state":"live","address":"t7","pid":21,"status":{"state":"mystery"}}',
  absent: '{"argv":["/usr/local/bin/forge-agent"],"state":"finished","exit_code":0,"status":null}',
};
const QUESTIONS = [{ text: "How many rows per page?", context: "The brief names no size.", recommended: "20" }];

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "forge-line-")); });
afterEach(() => undefined);

// Un monde : une base de tickets, une session du Pilote que le test pilote, l'hôte qui applique la vraie règle, une horloge.
function world(count = 2) {
  const clock = { t: Date.parse("2026-12-23T22:39:00Z") };
  const session = { status: "idle" as Status };
  const typed: string[] = [];
  let started = 0;
  const fail = { start: false };
  const open = () => openMarkdownBase(dir, { now: () => new Date(clock.t) });
  const fakeCtx = fakeContext({ rules: [] });
  const inner = fakeCtx.exec;
  fakeCtx.exec = async (argv, opts) => (argv.join(" ").includes("-- hc get agent") ? { code: 0, stdout: SESSION[session.status], stderr: "" } : inner(argv, opts));
  const deps = {
    now: () => clock.t,
    start: async () => { if (fail.start) throw new Error("no login"); started++; session.status = "idle"; },
    // Ce que fait `tellPilot` : la ligne est tapée, l'instant est noté, le Pilote se met au travail.
    tell: async (line: string) => { typed.push(line); noteTold(clock.t); session.status = "working"; return "told"; },
  };
  const hostOf = (): HostApi => ({
    askPilot: (req: PilotAskRequest) => pilotRequest(fakeCtx, { ticket: req.ticket, type: req.type, minRestMs: req.minRestMs, resetStuck: req.resetStuck === true }, deps),
  }) as unknown as HostApi;
  const w = { clock, session, fail, typed, started: () => started, tickets: open(), host: hostOf(), reopen() { w.tickets = open(); w.host = hostOf(); return w; } };
  return { w, count };
}
type World = ReturnType<typeof world>["w"];

const deps = (w: World): ChannelDeps => ({ tickets: w.tickets, problems: () => [], log: () => {}, host: w.host });
const pilot = async (w: World, req: object) => (await handleChannel(deps(w), JSON.stringify(req))) as Reply;
const human = async (w: World, req: object) => (await handleChannel(deps(w), JSON.stringify(req), "human")) as Reply;
const sessionOf = (w: World): Status => w.session.status;
const advance = (w: World, ms: number) => { w.clock.t += ms; };
const tick = (w: World, ms = 1000) => { advance(w, ms); return pilotPass(w.tickets, w.host); };
async function setupTickets(w: World, n: number): Promise<void> {
  for (let i = 0; i < n; i++) await w.tickets.createTicket({ title: `T${i + 1}`, description: "d", repositories: [{ name: "web", base: "main" }] });
}
const row = async (w: World, id: string) => ((await pilot(w, { op: "tickets" })).tickets as { id: string; stateReason: { code: string } | null; pilot: { queued?: boolean; rank?: number } | null }[]).find((t) => t.id === id)!;
const line = (id: string) => `[forge] ${id}: the human acted; read it with forge-team inbox ${id}`;
const asked = async (w: World, id: string) => (await w.tickets.listComments({ ticket: id })).comments.filter((c) => c.text.startsWith("[forge pilot]")).map((c) => c.text);

test("a line is not typed while the session works, is blocked or unreadable; an absent session is started, then told; the line is the fixed text and a ticket id", async () => {
  const { w } = world();
  await setupTickets(w, 1);
  await human(w, { op: "prepare", id: "T-1" });
  for (const status of ["working", "blocked", "unknown"] as const) {
    w.session.status = status;
    const r = await tick(w);
    assert.deepEqual([r.asked?.told, r.asked?.state], [false, status]);
  }
  assert.deepEqual([w.typed, w.started(), await asked(w, "T-1")], [[], 0, []]);
  w.session.status = "absent";
  const r = await tick(w);
  assert.deepEqual([r.asked?.told, r.asked?.started, w.started(), w.typed], [true, true, 1, [line("T-1")]]);
  assert.deepEqual(await asked(w, "T-1"), ["[forge pilot] asked"]);
  assert.throws(() => requestLine("T-1; rm -rf /"), /ticket id only/);
  // A start that fails is not tried again at every turn: once per guard.
  const failing = world().w;
  await setupTickets(failing, 1);
  await human(failing, { op: "prepare", id: "T-1" });
  failing.clock.t += 10 * MIN; // the files of the first world are the same host's
  failing.session.status = "absent";
  failing.fail.start = true;
  assert.equal((await tick(failing)).asked?.state, "failed");
  const again = await tick(failing, 5_000);
  assert.deepEqual([again.asked?.settling, failing.started()], [true, 0]);
});

test("two gestures on two tickets give two lines, the second after the first turn ended and not within 60 s of the first", async () => {
  const { w } = world();
  await setupTickets(w, 2);
  await human(w, { op: "prepare", id: "T-1" });
  await human(w, { op: "prepare", id: "T-2" });
  assert.equal((await tick(w)).asked?.told, true);
  assert.deepEqual(w.typed, [line("T-1")]);
  // The Pilot works on the first line: nothing for the second.
  assert.equal((await tick(w, 5_000)).asked?.told, false);
  // The turn ended (idle), but the state is not trusted within 60 s of the line.
  w.session.status = "idle";
  const settling = await tick(w, 20_000);
  assert.deepEqual([settling.asked?.told, settling.asked?.settling, w.typed.length], [false, true, 1]);
  const later = await tick(w, 40_000);
  assert.deepEqual([later.ticket, later.asked?.told, w.typed], ["T-2", true, [line("T-1"), line("T-2")]]);
});

test("a request without a deposit is given again after 10 minutes of rest, twice at most; then the ticket is 'to you' with its reason, and forge moves on", async () => {
  const { w } = world();
  await setupTickets(w, 2);
  await human(w, { op: "prepare", id: "T-1" });
  const lineTimes: number[] = [];
  const start = w.clock.t;
  let given: number | null = null;
  w.session.status = "idle";
  for (let i = 0; i < 80 && given === null; i++) {
    const before = w.typed.length;
    const r = await tick(w, MIN);
    if (w.typed.length > before) lineTimes.push((w.clock.t - start) / MIN);
    if (r.gaveUp) given = (w.clock.t - start) / MIN;
    // The Pilot's turn on the line ends one minute later, no deposit.
    if (sessionOf(w) === "working") w.session.status = "idle";
  }
  assert.deepEqual(lineTimes.length, 3, `lines at ${lineTimes}`);
  assert.ok(lineTimes[1]! - lineTimes[0]! >= REPEAT_REST_MS / MIN && lineTimes[2]! - lineTimes[1]! >= REPEAT_REST_MS / MIN, `lines at ${lineTimes}`);
  assert.ok(given !== null && given - lineTimes[2]! >= REPEAT_REST_MS / MIN, `given back at ${given}`);
  const r = await row(w, "T-1");
  assert.deepEqual([r.stateReason, r.pilot?.queued], [{ code: "pilot-silent" }, undefined]);
  assert.deepEqual((await asked(w, "T-1")).filter((t) => t === "[forge pilot] asked").length, 3);
  // No fourth line, ever, for it; the queue no longer holds it.
  for (let i = 0; i < 15; i++) { await tick(w, MIN); if (sessionOf(w) === "working") w.session.status = "idle"; }
  assert.equal(w.typed.length, 3);
});

test("a deposit takes the ticket out of the queue and a new gesture or a relaunch starts the count again", async () => {
  const { w } = world();
  await setupTickets(w, 1);
  await human(w, { op: "prepare", id: "T-1" });
  assert.equal((await tick(w)).asked?.told, true);
  assert.equal((await row(w, "T-1")).pilot?.queued, true);
  advance(w, 5);
  await pilot(w, { op: "ask", id: "T-1", questions: QUESTIONS });
  assert.equal((await row(w, "T-1")).pilot?.queued, undefined);
  w.session.status = "idle";
  assert.equal((await tick(w, 2 * MIN)).ticket, null);
  // The human answers: the ticket is in the queue again with a count of zero (the deposit wiped it).
  advance(w, 5);
  await human(w, { op: "answer", id: "T-1", request: "1", accept: true, revision: 0 });
  assert.deepEqual(await asked(w, "T-1"), ["[forge pilot] asked"]);
  const again = await tick(w, MIN);
  assert.deepEqual([again.asked?.told, w.typed.length], [true, 2]);
  // Given up (silent), then the human acts again: the reason is gone and the count is zero.
  for (let i = 0; i < 80 && (await row(w, "T-1")).stateReason === null; i++) { await tick(w, MIN); if (sessionOf(w) === "working") w.session.status = "idle"; }
  assert.equal((await row(w, "T-1")).stateReason?.code, "pilot-silent");
  advance(w, 5);
  const gesture = await human(w, { op: "comment-ticket", id: "T-1", text: "Still waiting.", gesture: "g-1" });
  assert.equal(gesture.wake, true);
  assert.deepEqual([(await row(w, "T-1")).stateReason, (await row(w, "T-1")).pilot?.queued], [null, true]);
  // A relaunch of the Pilot does the same for a ticket given up after it.
  for (let i = 0; i < 80 && (await row(w, "T-1")).stateReason === null; i++) { await tick(w, MIN); if (sessionOf(w) === "working") w.session.status = "idle"; }
  assert.equal((await row(w, "T-1")).stateReason?.code, "pilot-silent");
  advance(w, 5);
  assert.deepEqual((await human(w, { op: "pilot-relaunched" })).reset, ["T-1"]);
  assert.deepEqual([(await row(w, "T-1")).stateReason, (await row(w, "T-1")).pilot?.queued], [null, true]);
});

for (const blocked of ["blocked", "unknown"] as const) {
  test(`a session ${blocked} for 30 minutes gives the head back, with its own reason, no line and no count; the next one waits its own delay; the restart of the orchestrator does not reset it`, async () => {
    const { w } = world();
    await setupTickets(w, 2);
    await human(w, { op: "prepare", id: "T-1" });
    await human(w, { op: "prepare", id: "T-2" });
    w.session.status = blocked;
    await tick(w, 0);
    for (let m = 1; m < 30; m++) {
      await tick(w, MIN);
      // The orchestrator restarts on the way: a fresh connector and host client, the same session and host files.
      if (m === 15) w.reopen();
    }
    assert.deepEqual([(await row(w, "T-1")).stateReason, (await row(w, "T-2")).stateReason, w.typed], [null, null, []]);
    const r = await tick(w, MIN);
    assert.deepEqual(r.gaveUp, { ticket: "T-1", code: "stuck" });
    // Only the head, in this pass; no line, no count.
    assert.deepEqual([(await row(w, "T-1")).stateReason, (await row(w, "T-2")).stateReason], [{ code: "pilot-stuck" }, null]);
    assert.deepEqual([w.typed, await asked(w, "T-1"), await asked(w, "T-2")], [[], ["[forge pilot] gave up stuck"], []]);
    // The next head starts from zero: nothing at 29 minutes, given back at 30.
    for (let m = 1; m < 30; m++) assert.equal((await tick(w, MIN)).gaveUp, undefined);
    assert.equal((await row(w, "T-2")).stateReason, null);
    assert.deepEqual((await tick(w, MIN)).gaveUp, { ticket: "T-2", code: "stuck" });
    assert.ok(STUCK_MS === 30 * MIN);
  });
}

test("a return to rest or to work, or an absent session, resets the delay of a stuck session", async () => {
  const { w } = world();
  await setupTickets(w, 1);
  await human(w, { op: "prepare", id: "T-1" });
  w.session.status = "blocked";
  await tick(w, 0);
  for (let m = 1; m <= 25; m++) await tick(w, MIN);
  w.session.status = "working";
  await tick(w, MIN);
  w.session.status = "blocked";
  await tick(w, 0);
  for (let m = 1; m <= 29; m++) assert.equal((await tick(w, MIN)).gaveUp, undefined);
  assert.equal((await row(w, "T-1")).stateReason, null);
  assert.deepEqual((await tick(w, MIN)).gaveUp, { ticket: "T-1", code: "stuck" });
});

test("a look with no ticket in the queue does not feed the stuck delay: a ticket approved after a long block gets the full delay", async () => {
  const { w } = world();
  await setupTickets(w, 1);
  w.session.status = "blocked";
  // Eight hours of looks, each within the watch's 5-minute gap, made with an empty queue (a drain of a pending notice): ticket null, nothing to type.
  for (let m = 0; m < 120; m++) { advance(w, 4 * MIN); await w.host.askPilot!({ ticket: null, type: false, minRestMs: 0 }); }
  await human(w, { op: "prepare", id: "T-1" });
  const r = await tick(w, MIN);
  assert.equal(r.gaveUp, undefined);
  assert.equal((await row(w, "T-1")).stateReason, null);
  for (let m = 1; m < 29; m++) assert.equal((await tick(w, MIN)).gaveUp, undefined);
  assert.deepEqual((await tick(w, 2 * MIN)).gaveUp, { ticket: "T-1", code: "stuck" });
});

test("the 23 December bug: two specs approved one after the other, two splits deposited in order, no turn interrupted", async () => {
  const { w } = world();
  await setupTickets(w, 2);
  for (const id of ["T-1", "T-2"]) {
    await human(w, { op: "prepare", id });
    advance(w, 5);
    await pilot(w, { op: "ask", id, questions: QUESTIONS });
    advance(w, 5);
    await human(w, { op: "answer", id, request: "1", accept: true, revision: 0 });
    advance(w, 5);
    await pilot(w, { op: "end-interview", id });
    advance(w, 5);
    await human(w, { op: "spec-request", id });
    advance(w, 5);
    await pilot(w, { op: "propose-spec", id, text: "# Spec\n", note: "n" });
  }
  w.typed.length = 0;
  w.session.status = "idle";
  advance(w, 5 * MIN);
  // The human approves both specs, at once (22:39).
  for (const id of ["T-1", "T-2"]) {
    advance(w, 5);
    const approved = await human(w, { op: "approve", id, file: "spec", revision: 1 });
    assert.deepEqual([approved.phase, approved.wake], ["splitting", true]);
    // The gesture's own immediate pass.
    await pilotPass(w.tickets, w.host);
  }
  assert.deepEqual(w.typed, [line("T-1")], "one line, for the head; the second waits, nothing typed in a turn");
  const split = { subtasks: [{ repository: "web", title: "The pager", text: "Add it.", covers: ["20 rows"] }], note: "One step." };
  // The Pilot deposits the first split, its turn ends, the second line comes after the guard.
  // The Pilot reads before it deposits, as its prompt says.
  advance(w, 5);
  await pilot(w, { op: "inbox", id: "T-1" });
  advance(w, 5);
  assert.equal((await pilot(w, { op: "propose-split", id: "T-1", ...split })).ok, true);
  w.session.status = "idle";
  assert.equal((await tick(w, 10_000)).asked?.told, false);
  assert.equal((await tick(w, 60_000)).asked?.told, true);
  assert.deepEqual(w.typed, [line("T-1"), line("T-2")]);
  advance(w, 5);
  await pilot(w, { op: "inbox", id: "T-2" });
  advance(w, 5);
  assert.equal((await pilot(w, { op: "propose-split", id: "T-2", ...split })).ok, true);
  assert.deepEqual([(await w.tickets.getPreparation({ ticket: "T-1" }))!.phase, (await w.tickets.getPreparation({ ticket: "T-2" }))!.phase], ["split-review", "split-review"]);
  assert.equal((await tick(w, 5 * MIN)).ticket, null);
});

test("a spent ticket whose Pilot session disappears does not hold the queue for ever: it is given back after the stuck delay and the next one is served", async () => {
  const { w } = world();
  await setupTickets(w, 2);
  await human(w, { op: "prepare", id: "T-1" });
  // Three lines typed to the head, no deposit, the session back to rest between them.
  for (let i = 0; i < 80 && (await asked(w, "T-1")).length < 3; i++) {
    await tick(w, MIN);
    if (sessionOf(w) === "working") w.session.status = "idle";
  }
  assert.equal((await asked(w, "T-1")).length, 3);
  w.session.status = "absent";
  let gave: { ticket: string; code: string } | undefined;
  for (let i = 0; i < 40 && gave === undefined; i++) gave = (await tick(w, 5 * MIN)).gaveUp;
  assert.deepEqual(gave, { ticket: "T-1", code: "stuck" });
  assert.equal((await row(w, "T-1")).stateReason?.code, "pilot-stuck");
  // The queue moves on: a ticket prepared afterwards is served, the absent session is started.
  await human(w, { op: "prepare", id: "T-2" });
  const before = w.started();
  await tick(w, MIN);
  assert.ok(w.started() > before);
  assert.ok(w.typed.includes(line("T-2")));
});
