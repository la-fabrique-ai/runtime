import { readLost, resetLost } from "../src/orchestrator/lost.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ConnectorError } from "../../../shared/src/ticket/model.ts";
import { HostError } from "../src/orchestrator/host-client.ts";
import {
  SILENT_SESSION_MS,
  STALLED_SESSION_MS,
  type Unreturned,
  type Problem,
  UNRETURNED_GRACE_MS,
  UNRETURNED_AFTER_MS,
  clearWaits,
  type ErrorRun,
  MAX_ERROR_RETRIES,
  ERROR_RETRY_DELAYS_MS,
  MAX_RELEASE_FAILURES,
  type IdleRun,
  tick,
  IDLE_SAMPLE_MS,
  IDLE_SESSION_MS,
  IDLE_RELEASE_AFTER_MS,
} from "../src/orchestrator/tick.ts";
import {
  FakeHost,
  inQa,
  memCursor,
  setup,
  status,
  texts,
  turn,
} from "./orchestrator-tick-helpers.ts";

test("une mission dont la session est blocked est signalée à chaque tour, sans reprise ni libération", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  host.executors[0].session = "blocked"; // a tient T-2.1
  host.calls = [];
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(r.problems.map((p) => [p.code, p.ticket]), [["session-blocked", "T-2"]]);
  assert.match(r.problems[0]!.text, /T-2\.1 on a:/);
  assert.deepEqual(r.recovered, []);
  assert.ok(!host.calls.some((c) => c.startsWith("release") || c.startsWith("assign")), host.calls.join("\n"));
  assert.equal(await status(tickets, "T-2.1"), "in-dev");
});

test("une mission dont la session n'annonce aucun état est signalée passé le délai, puis oubliée quand elle en annonce un", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  const silent = new Map<string, number>();
  let t = 0;
  const now = () => t;
  await turn({ tickets, host, cursor, silent, now });
  host.executors[0].session = "unknown";
  t = 1_000;
  assert.deepEqual(texts(await turn({ tickets, host, cursor, silent, now })), []);
  t = 1_000 + SILENT_SESSION_MS - 1;
  assert.deepEqual(texts(await turn({ tickets, host, cursor, silent, now })), []);
  t = 1_000 + SILENT_SESSION_MS;
  const late = (await turn({ tickets, host, cursor, silent, now })).problems;
  assert.deepEqual(late.map((p) => [p.code, p.ticket]), [["session-silent", "T-2"]]);
  assert.match(late[0]!.text, /T-2\.1 on a:/);
  assert.ok(!host.calls.some((c) => c.startsWith("release")));
  // Un état annoncé : le compte repart de zéro.
  host.executors[0].session = "working";
  await turn({ tickets, host, cursor, silent, now });
  host.executors[0].session = "unknown";
  t += 60_000;
  assert.deepEqual(texts(await turn({ tickets, host, cursor, silent, now })), []);
});

test("une session working qui ne change pas de sous-tâche est signalée passé le délai, une fois, puis oubliée quand elle change d'état ou rend sa mission", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  const working = new Map<string, number>();
  let t = 0;
  const now = () => t;
  const stalled = async () => (await turn({ tickets, host, cursor, working, now })).problems.filter((p) => p.code === "session-stalled");
  await turn({ tickets, host, cursor, working, now });
  host.executors[0].session = "working";
  t = 1_000;
  assert.deepEqual(await stalled(), []);
  t = 1_000 + STALLED_SESSION_MS - 1;
  assert.deepEqual(await stalled(), []);
  t = 1_000 + STALLED_SESSION_MS;
  const first = await stalled();
  assert.deepEqual(first.map((p) => [p.code, p.ticket]), [["session-stalled", "T-2"]]);
  // Une fois : le texte ne change pas d'un tour à l'autre.
  t += 10 * 60_000;
  assert.deepEqual((await stalled()).map((p) => p.text), first.map((p) => p.text));
  assert.ok(!host.calls.some((c) => c.startsWith("release")));
  // Elle avance (un autre état) : le signal disparaît et le compte repart de zéro.
  host.executors[0].session = "idle";
  assert.deepEqual(await stalled(), []);
  host.executors[0].session = "working";
  t += 60_000;
  assert.deepEqual(await stalled(), []);
  t += STALLED_SESSION_MS;
  assert.equal((await stalled()).length, 1);
  // Elle rend sa mission : plus de signal.
  host.executors[0].mission = null;
  assert.deepEqual(await stalled(), []);
  assert.equal(working.size, 0);
});

test("une session none ne déclenche pas de reprise ; un exécuteur unknown n'est ni libre ni libéré", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  host.executors[0].mission = { kind: "dev", ticket: "T-2", subtask: "T-2.1", repository: "web", branch: "agent/T-2.1", base: "origin/main" };
  host.executors[0].session = "none";
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "in-dev" });
  host.executors[1].mission = { kind: "dev", ticket: "T-1", subtask: "T-1.1", repository: "web", branch: "agent/T-1.1", base: "origin/main" };
  host.executors[1].session = "unknown";
  await tickets.setSubtaskStatus({ id: "T-1.1", status: "in-dev" });
  host.executors[2].session = "unknown"; // c : sans mission, mais injoignable
  // T-3.1 est prête : seul c pourrait la prendre.
  const t3 = await tickets.createTicket({ title: "t3", description: "d", priority: 3, repositories: [{ name: "web", base: "main" }] });
  await tickets.setTicketStatus({ id: t3.id, status: "dev" });
  await tickets.createSubtask({ ticket: t3.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });
  const r = await turn({ tickets, host, cursor: memCursor() });
  assert.deepEqual(r.recovered, []);
  assert.deepEqual(r.assigned, []);
  assert.ok(!host.calls.some((c) => c.startsWith("release") || c.startsWith("assign")));
});

test("une session perdue sur un ticket qui attend l'humain : libérée, pas relancée", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  // T-2.1 sur a ; une demande de T-2 attend l'humain.
  await tickets.openRequest({ ticket: "T-2", subtask: "T-2.1", text: "Which limit?" });
  host.executors.find((e) => e.name === "a")!.session = "lost";
  host.calls = [];
  await turn({ tickets, host, cursor });
  assert.ok(host.calls.includes("release a"));
  assert.ok(!host.calls.some((c) => c.startsWith("assign") && c.includes("T-2.")), host.calls.join(","));
  assert.equal(await status(tickets, "T-2.1"), "ready");
});

test("a free executor whose state is unknown is a problem line at each turn", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  host.executors[2].session = "unknown";
  for (let i = 0; i < 2; i++) {
    const r = await turn({ tickets, host, cursor: memCursor() });
    assert.ok(texts(r).some((p) => p.startsWith("c: free but its state is unknown")), texts(r).join("\n"));
  }
});

test("tour : une QA tenue n'est pas libérée tant que le ticket est en qa, puis l'est ; une QA perdue repart en QA", async () => {
  const { tickets, host, cursor } = await inQa();
  await turn({ tickets, host, cursor });
  assert.ok(!host.calls.includes("release a"));
  await tickets.setTicketStatus({ id: "T-2", status: "human-review" });
  await turn({ tickets, host, cursor });
  assert.ok(host.calls.includes("release a"));

  const lost = await inQa();
  lost.host.executors[0].session = "exited";
  const r = await turn(lost);
  assert.deepEqual(texts(r), []);
  const [m] = lost.host.assigned;
  assert.deepEqual([m.to, m.mission.kind, m.mission.subtask], ["a", "qa", "T-2.2"]);
});

// T-48.3, les deux cas du 17 décembre (une session `done`, la mission tenue, ni `done` ni `ask`
// ni sans-objet venus) : sans la relance et le retrait, la mission restait tenue sans fin.
test("T-48: a turn ended without handing in is nudged once, then the mission is released and given again once, then set aside with a problem", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  const unreturned = new Map<string, Unreturned>();
  const refusals = new Map<string, number>();
  const why = new Map<string, Problem>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, unreturned, refusals, why, now: () => t });
  await go();
  assert.equal(host.executors[0].mission?.subtask, "T-2.1");
  for (let round = 1; round <= 2; round++) {
    host.executors[0].session = "done";
    t += 1_000;
    await go();
    t += UNRETURNED_GRACE_MS - 1;
    await go();
    assert.equal(host.notices.length, round - 1, "not before the grace period");
    t += 1;
    await go();
    assert.deepEqual(host.notices.at(-1), { to: "a", what: "unreturned", ticket: "T-2", subtasks: [] });
    // Une seule ligne, tant que le tour reste fini ; le problème se montre dès la relance, mission tenue (T-55).
    t += UNRETURNED_AFTER_MS - 1;
    assert.deepEqual((await go()).problems.filter((p) => p.code === "agent-silent").map((p) => p.subtask), ["T-2.1"]);
    assert.equal(host.notices.length, round);
    assert.equal(host.executors[0].mission?.subtask, "T-2.1");
    t += 1;
    const r = await go();
    const p = r.problems.find((x) => x.code === (round === 1 ? "agent-silent" : "mission-lost-twice"));
    assert.deepEqual([p?.ticket, p?.subtask], ["T-2", "T-2.1"], JSON.stringify(r.problems));
    assert.match(p?.text ?? "", /agent-executor|\ba\b/);
    const notes = (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.includes("ended without handing in"));
    assert.equal(notes.length, round);
    // Le retrait copie d'abord le travail commité non rendu : il n'est jamais perdu avec le clone.
    assert.equal(host.calls.filter((c) => c === "release a publish").length, round);
    if (round === 1) {
      // La sous-tâche est redonnée, à une session neuve.
      assert.equal(host.assigned.filter((x) => x.mission.subtask === "T-2.1").length, 2);
      assert.equal(host.executors[0].mission?.subtask, "T-2.1");
    }
  }
  // Seconde fois : libérée, T-2.1 n'est plus donnée, et le problème se redit à chaque tour.
  assert.equal(host.executors[0].mission, null);
  assert.equal(host.assigned.filter((x) => x.mission.subtask === "T-2.1").length, 2);
  for (let i = 0; i < 3; i++) {
    t += UNRETURNED_AFTER_MS * 10;
    const r = await go();
    assert.deepEqual(r.problems.filter((x) => x.code === "mission-lost-twice").map((x) => x.subtask), ["T-2.1"]);
    assert.equal(host.notices.length, 2);
    assert.equal(host.assigned.filter((x) => x.mission.subtask === "T-2.1").length, 2);
  }
  // Retry what is stuck : la sous-tâche est redonnée.
  // Le geste de l'humain : le compte du ticket, puis les attentes en mémoire.
  await resetLost(tickets, "T-2");
  assert.ok(clearWaits(refusals, why, "T-2", unreturned) >= 1);
  await go();
  assert.equal(host.assigned.filter((x) => x.mission.subtask === "T-2.1").length, 3);
});

// T-78 : une session arrêtée sur une erreur (18 décembre : « Connection lost mid-response », dix heures
// d'exécuteur pris) est relancée trois fois, espacées, sur la même mission ; passé ce nombre elle est
// libérée par le chemin de l'agent silencieux.
test("T-78: a session stopped on an error is relaunched on the same mission after growing delays, then released like a silent agent", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  const errors = new Map<string, ErrorRun>();
  const unreturned = new Map<string, Unreturned>();
  const refusals = new Map<string, number>();
  const why = new Map<string, Problem>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, errors, unreturned, refusals, why, now: () => t });
  await go();
  const assigns = () => host.assigned.filter((x) => x.mission.subtask === "T-2.1").length;
  assert.equal(assigns(), 1);
  for (let n = 0; n < MAX_ERROR_RETRIES; n++) {
    host.executors[0].session = "error";
    t += 1_000;
    const first = await go();
    // L'état se lit au problème : depuis quand, et le nombre de relances faites.
    const shown = first.problems.find((p) => p.code === "agent-silent");
    assert.deepEqual([shown?.ticket, shown?.subtask], ["T-2", "T-2.1"], JSON.stringify(first.problems));
    assert.ok(shown?.text.includes(`${n} of ${MAX_ERROR_RETRIES}`), shown?.text);
    t += ERROR_RETRY_DELAYS_MS[n]! - 1;
    await go();
    assert.equal(assigns(), 1 + n, "not before the delay");
    t += 1;
    await go();
    assert.equal(assigns(), 2 + n, "relaunched once the delay is over");
    assert.equal(host.executors[0].mission?.subtask, "T-2.1", "the same mission");
    assert.equal(host.executors[0].session, "working");
    assert.deepEqual(host.calls.filter((c) => c.startsWith("release")), [], "a relaunch frees nothing");
  }
  // Une erreur de plus : la mission revient, l'exécuteur est libéré, le travail copié, une note au ticket.
  host.executors[0].session = "error";
  t += 1_000;
  const r = await go();
  assert.equal(host.calls.filter((c) => c === "release a publish").length, 1);
  const notes = (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.includes("stopped on an error"));
  assert.equal(notes.length, 1);
  assert.ok(r.problems.some((p) => p.code === "agent-silent" && p.subtask === "T-2.1"), JSON.stringify(r.problems));
  // La sous-tâche est redonnée une fois ; une seconde série d'erreurs la met de côté, comme l'agent silencieux.
  assert.equal(assigns(), 2 + MAX_ERROR_RETRIES);
  assert.equal(errors.size, 0, "the count goes with the mission");
});

test("T-78: a session that is back before the delay is not relaunched, and a paused executor is never relaunched", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  const errors = new Map<string, ErrorRun>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, errors, now: () => t });
  await go();
  host.executors[0].session = "error";
  await go();
  t += ERROR_RETRY_DELAYS_MS[0]! - 1;
  host.executors[0].session = "working"; // l'erreur était passagère
  await go();
  t += ERROR_RETRY_DELAYS_MS[0]! * 10;
  await go();
  assert.equal(host.assigned.filter((x) => x.mission.subtask === "T-2.1").length, 1);
  // En pause : sa session n'est pas `error` ; ni relance ni libération, quel que soit le temps passé.
  host.executors[0].session = "error";
  await go();
  host.executors[0].session = "paused";
  for (let i = 0; i < 4; i++) {
    t += ERROR_RETRY_DELAYS_MS[2]!;
    await go();
  }
  assert.equal(host.assigned.filter((x) => x.mission.subtask === "T-2.1").length, 1);
  assert.deepEqual(host.calls.filter((c) => c.startsWith("release")), []);
  assert.equal(host.executors[0].mission?.subtask, "T-2.1");
});

test("T-78: a refused relaunch is not counted, and Retry what is stuck forgets the count", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  const errors = new Map<string, ErrorRun>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, errors, now: () => t });
  await go();
  host.executors[0].session = "error";
  await go();
  t += ERROR_RETRY_DELAYS_MS[0]!;
  host.failAssign = () => new HostError("refused");
  await go();
  assert.equal(errors.get("T-2.1")?.retries, 0, "a refusal is not a relaunch");
  host.failAssign = null;
  await go();
  assert.equal(errors.get("T-2.1")?.retries, 1);
  assert.ok(clearWaits(new Map(), new Map(), "T-2", new Map(), errors) >= 1);
  assert.equal(errors.size, 0);
});

// T-78, un QA n'a rien à reprendre : après le premier délai d'erreur, sa mission est libérée (le ticket la relance).
test("T-78: a QA whose session stopped on an error is released after the first delay, never relaunched in place", async () => {
  const { tickets, host, cursor } = await inQa();
  const e = host.executors[0];
  e.session = "error";
  let t = 0;
  const errors = new Map<string, ErrorRun>();
  const go = () => turn({ tickets, host, cursor, errors, now: () => t });
  await go();
  assert.deepEqual(host.calls.filter((x) => x.startsWith("release")), []);
  t += ERROR_RETRY_DELAYS_MS[0]!;
  await go();
  assert.equal(host.calls.filter((x) => x.startsWith("release")).length, 1);
});

test("T-48: a line that was not typed is no nudge: tried again next turn, the mission is never released without one", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  const unreturned = new Map<string, Unreturned>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, unreturned, now: () => t });
  await go();
  host.executors[0].session = "done";
  host.typed = false;
  t += 1_000;
  await go();
  // Bien au-delà du délai de retrait : sans relance faite, la mission reste tenue.
  for (let i = 0; i < 3; i++) {
    t += UNRETURNED_GRACE_MS + UNRETURNED_AFTER_MS;
    const r = await go();
    assert.deepEqual(r.problems.filter((p) => p.code === "agent-silent"), []);
    assert.equal(host.executors[0].mission?.subtask, "T-2.1");
  }
  assert.equal(host.notices.length, 3, "tried again each turn");
  assert.equal(unreturned.get("T-2.1")?.nudgedAt, null);
  // Une fois tapée, la relance compte, et le retrait suit après le délai.
  host.typed = true;
  t += 1_000;
  await go();
  assert.equal(host.notices.length, 4);
  assert.equal(host.executors[0].mission?.subtask, "T-2.1");
  t += UNRETURNED_AFTER_MS;
  const r = await go();
  assert.ok(r.problems.some((p) => p.code === "agent-silent"));
});

test("T-48: an agent that works after the nudge, or that hands in, is left alone; its next finished turn is not nudged again", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  const unreturned = new Map<string, Unreturned>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, unreturned, now: () => t });
  await go();
  host.executors[0].session = "done";
  await go();
  t += UNRETURNED_GRACE_MS;
  const first = await go();
  assert.equal(host.notices.length, 1);
  assert.deepEqual(first.problems.filter((p) => p.code === "agent-silent").map((p) => p.subtask), ["T-2.1"], "shown on the turn the reminder is typed");
  // Il se remet au travail, puis finit encore : le délai repart de cette fin.
  host.executors[0].session = "working";
  t += UNRETURNED_AFTER_MS * 5;
  await go();
  host.executors[0].session = "done";
  await go();
  t += UNRETURNED_AFTER_MS - 1;
  const r = await go();
  assert.equal(host.notices.length, 1);
  assert.equal(host.executors[0].mission?.subtask, "T-2.1");
  // Il rend : rien n'est retiré, le compte s'oublie.
  host.finish("a");
  await go();
  assert.equal(await status(tickets, "T-2.1"), "done");
  assert.equal(unreturned.has("T-2.1"), false);
});

// T-48.10 : une libération refusée (la copie du travail commité a échoué) laisse la mission tenue, sans note ni problème « released ».
test("T-48: a refused release of a silent mission keeps it held and writes no note", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  const unreturned = new Map<string, Unreturned>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, unreturned, now: () => t });
  await go();
  host.executors[0].session = "done";
  host.failRelease = true;
  t += 1_000;
  await go();
  t += UNRETURNED_GRACE_MS;
  await go();
  assert.equal(host.notices.length, 1);
  t += UNRETURNED_AFTER_MS;
  for (let i = 0; i < 2; i++) {
    const r = await go();
    assert.equal(r.problems.filter((p) => p.code === "agent-silent").length, 1, "the silent mission is shown while its release is refused");
    t += 1_000;
  }
  assert.equal(host.executors[0].mission?.subtask, "T-2.1");
  assert.equal(host.calls.filter((c) => c === "release a publish").length, 2, "the refusal is retried each turn");
  const notes = (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.includes("mission released"));
  assert.equal(notes.length, 0);
  host.failRelease = false;
  await go();
  assert.equal(host.calls.filter((c) => c === "release a publish").length, 3);
  const after = (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.includes("mission released"));
  assert.equal(after.length, 1);
});

// T-55, règle 3 : une libération qui échoue de suite ne se retente pas sans fin.
test("T-55: a release refused MAX_RELEASE_FAILURES times in a row is no longer tried, and says so; Retry what is stuck tries again", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  const unreturned = new Map<string, Unreturned>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, unreturned, now: () => t });
  await go();
  host.executors[0].session = "done";
  host.failRelease = true;
  t += 1_000;
  await go();
  t += UNRETURNED_GRACE_MS;
  await go();
  t += UNRETURNED_AFTER_MS;
  for (let i = 0; i < MAX_RELEASE_FAILURES + 3; i++) {
    await go();
    t += 1_000;
  }
  assert.equal(host.calls.filter((c) => c === "release a publish").length, MAX_RELEASE_FAILURES);
  const r = await go();
  assert.ok(r.problems.some((p) => p.code === "agent-silent" && p.text.includes("failed")), JSON.stringify(r.problems));
  assert.equal(host.executors[0].mission?.subtask, "T-2.1");
  clearWaits(new Map(), new Map(), "T-2", unreturned);
  host.failRelease = false;
  // The count is forgotten: a new reminder first, then the release goes through.
  t += 1_000;
  await go();
  t += UNRETURNED_GRACE_MS;
  await go();
  t += UNRETURNED_AFTER_MS;
  await go();
  assert.equal(host.calls.filter((c) => c === "release a publish").length, MAX_RELEASE_FAILURES + 1);
});

test("T-55: a release the host applied but whose answer came too late counts as a handover: the second time the sub-task is set aside, not given again for ever", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  const unreturned = new Map<string, Unreturned>();
  const refusals = new Map<string, number>();
  const why = new Map<string, Problem>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, unreturned, refusals, why, now: () => t });
  await go();
  const given = () => host.assigned.filter((x) => x.mission.subtask === "T-2.1").length;
  for (let round = 1; round <= 2; round++) {
    const holder = host.executors.find((e) => e.mission?.subtask === "T-2.1")!;
    holder.session = "done";
    host.slowRelease = true;
    t += 1_000;
    await go();
    t += UNRETURNED_GRACE_MS;
    await go();
    t += UNRETURNED_AFTER_MS;
    await go();
    host.slowRelease = false;
    t += 1_000;
    await go();
    assert.equal(given(), round === 1 ? 2 : 2, `round ${round}`);
  }
  // Never given a third time, the problem is shown.
  for (let i = 0; i < 3; i++) {
    t += UNRETURNED_AFTER_MS;
    const r = await go();
    assert.equal(given(), 2);
    assert.ok(r.problems.some((p) => p.code === "mission-lost-twice" && p.subtask === "T-2.1"), JSON.stringify(r.problems));
  }
});

test("T-55: the QA of a ticket whose agent ended its turn without handing in is nudged, released and given again once, then set aside", async () => {
  const { tickets } = await setup();
  await tickets.setSubtaskStatus({ id: "T-1.1", status: "done" });
  // Only the QA is to do: T-2 does not take the one executor.
  await tickets.setTicketStatus({ id: "T-2", status: "cancelled" });
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  const unreturned = new Map<string, Unreturned>();
  const refusals = new Map<string, number>();
  const why = new Map<string, Problem>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, unreturned, refusals, why, now: () => t });
  await go();
  const qas = () => host.assigned.filter((x) => x.mission.kind === "qa").length;
  assert.equal(qas(), 1);
  for (let round = 1; round <= 2; round++) {
    host.executors[0].session = "done";
    t += 1_000;
    await go();
    t += UNRETURNED_GRACE_MS;
    const nudged = await go();
    assert.deepEqual(host.notices.at(-1), { to: "a", what: "unreturned", ticket: "T-1", subtasks: [] });
    assert.ok(nudged.problems.some((p) => p.code === "agent-silent" && p.ticket === "T-1"));
    t += UNRETURNED_AFTER_MS;
    await go();
    assert.equal(host.calls.filter((c) => c === "release a").length, round, "a QA has nothing to copy");
  }
  assert.equal(qas(), 2);
  for (let i = 0; i < 3; i++) {
    t += UNRETURNED_AFTER_MS;
    const r = await go();
    assert.equal(qas(), 2);
    assert.ok(r.problems.some((p) => p.code === "mission-lost-twice" && p.ticket === "T-1"));
  }
  await resetLost(tickets, "T-1");
  assert.ok(clearWaits(refusals, why, "T-1", unreturned) >= 1);
  await go();
  assert.equal(qas(), 3);
});

test("T-55: an executor that holds the fix of a cancelled sub-task is stopped, every turn while it holds it", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "done" });
  const fix = await tickets.createSubtask({ ticket: "T-2", repository: "web", position: 1, rank: 9, kind: "fix", fixes: "T-2.1", title: "A fix", text: "f" });
  await tickets.setSubtaskStatus({ id: fix.id, status: "in-dev" });
  host.executors[0].mission = { kind: "dev", ticket: "T-2", subtask: fix.id, repository: "web", branch: "agent/T-2.1", base: "origin/main" };
  host.executors[0].session = "working";
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "cancelled" });
  host.failStop = true;
  const r = await turn({ tickets, host, cursor });
  assert.ok(r.problems.some((p) => p.text.includes(fix.id)), JSON.stringify(r.problems));
  assert.equal(host.executors[0].mission?.subtask, fix.id);
  host.failStop = false;
  await turn({ tickets, host, cursor });
  assert.ok(host.calls.includes("stop a cancelled"));
  host.stopped("a", "This mission was interrupted by forge.", false, "cancelled");
  await turn({ tickets, host, cursor });
  assert.notEqual(host.executors[0].mission?.subtask, fix.id);
});

// T-55.2 (a), règle 3 : une mise de côté jusqu'au geste de l'humain survit à un tour où la sous-tâche n'est plus candidate.
test("T-55.2: a sub-task set aside until the human's gesture is not given again because a question held its ticket for a turn", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  const unreturned = new Map<string, Unreturned>();
  const refusals = new Map<string, number>();
  const why = new Map<string, Problem>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, unreturned, refusals, why, now: () => t });
  const given = () => host.assigned.filter((x) => x.mission.subtask === "T-2.1").length;
  await go();
  for (let round = 1; round <= 2; round++) {
    host.executors.find((e) => e.mission?.subtask === "T-2.1")!.session = "done";
    t += 1_000;
    await go();
    t += UNRETURNED_GRACE_MS;
    await go();
    t += UNRETURNED_AFTER_MS;
    await go();
  }
  assert.equal(refusals.get("T-2.1"), Number.POSITIVE_INFINITY);
  await tickets.openRequest({ ticket: "T-2", subtask: "T-2.1", text: "Which limit?" });
  t += 1_000;
  await go();
  assert.equal(refusals.get("T-2.1"), Number.POSITIVE_INFINITY, "still set aside after the turn the ticket waited");
  assert.equal(given(), 2);
});

// T-55.2 (b), règle 3 : un ticket qui se met à attendre après une libération refusée garde sa mission : ce n'est pas un passage.
test("T-55.2: a ticket that starts waiting after a refused release still holds its mission: no handover is counted", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  const unreturned = new Map<string, Unreturned>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, unreturned, now: () => t });
  await go();
  host.executors[0].session = "done";
  host.failRelease = true;
  t += 1_000;
  await go();
  t += UNRETURNED_GRACE_MS;
  await go();
  t += UNRETURNED_AFTER_MS;
  await go();
  assert.equal(unreturned.get("T-2.1")?.failures, 1);
  await tickets.openRequest({ ticket: "T-2", subtask: "T-2.1", text: "Which limit?" });
  t += 1_000;
  await go();
  assert.equal(host.executors[0].mission?.subtask, "T-2.1");
  assert.equal((await readLost(tickets, "T-2")).length, 0);
});

// T-55.2 (b), règle 3 : une erreur de la base, la mission une fois libérée, n'est pas une libération ratée.
test("T-55.2: a ticket base error after the release is no failed release, and never stops forge with a text that blames the copy", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  const unreturned = new Map<string, Unreturned>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, unreturned, now: () => t });
  await go();
  const add = tickets.addComment.bind(tickets);
  tickets.addComment = async (a) => {
    if (a.text.includes("mission released")) throw new ConnectorError("base unavailable");
    return add(a);
  };
  host.executors[0].session = "done";
  t += 1_000;
  await go();
  t += UNRETURNED_GRACE_MS;
  await go();
  t += UNRETURNED_AFTER_MS;
  const r = await go();
  assert.equal(host.calls.filter((c) => c === "release a publish").length, 1);
  assert.equal(unreturned.get("T-2.1")?.failures ?? 0, 0);
  assert.equal((await readLost(tickets, "T-2")).length, 1);
  assert.ok(r.problems.some((p) => p.code === "base-error"), JSON.stringify(r.problems));
  assert.ok(!r.problems.some((p) => p.text.includes("copy of its commits")));
});

// T-109 : une session `working` dont la consommation ne bouge pas (règle 3, machine à états).
async function idleSetup() {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  const idle = new Map<string, IdleRun>();
  const unreturned = new Map<string, Unreturned>();
  const refusals = new Map<string, number>();
  const why = new Map<string, Problem>();
  let t = 0;
  const go = () => turn({ tickets, host, cursor, idle, unreturned, refusals, why, now: () => t });
  host.consumed = 100;
  await go();
  host.executors[0].session = "working";
  const idleNotices = () => host.notices.filter((n) => n.what === "idle").length;
  const releases = () => host.calls.filter((c) => c.startsWith("release a")).length;
  return { host, go, idleNotices, releases, tick: (ms: number) => { t += ms; return go(); }, tickets, unreturned, refusals };
}

test("T-109: no movement for IDLE_SESSION_MS gets one line, and no release before IDLE_RELEASE_AFTER_MS", async () => {
  const { host, go, idleNotices, releases, tick } = await idleSetup();
  await go();
  await tick(IDLE_SAMPLE_MS);
  for (let i = 0; i < IDLE_SESSION_MS / IDLE_SAMPLE_MS - 2; i++) await tick(IDLE_SAMPLE_MS);
  assert.equal(idleNotices(), 0);
  await tick(IDLE_SAMPLE_MS);
  assert.equal(idleNotices(), 1);
  assert.deepEqual(host.notices.at(-1), { to: "a", what: "idle", ticket: "T-2", subtasks: [] });
  for (let i = 0; i < IDLE_RELEASE_AFTER_MS / IDLE_SAMPLE_MS - 1; i++) await tick(IDLE_SAMPLE_MS);
  assert.equal(idleNotices(), 1, "one line per episode");
  assert.equal(releases(), 0);
});

test("T-109: still nothing IDLE_RELEASE_AFTER_MS after the line: published release, problem line, the sub-task given again; the second time it is set aside", async () => {
  const { host, go, idleNotices, releases, tick, tickets, refusals } = await idleSetup();
  const given = () => host.assigned.filter((x) => x.mission.subtask === "T-2.1").length;
  for (let round = 1; round <= 2; round++) {
    await go();
    host.executors[0].session = "working";
    let released = false;
    for (let i = 0; i < 40 && !released; i++) {
      const r = await tick(IDLE_SAMPLE_MS);
      released = releases() === round;
      if (released) assert.ok(r.problems.some((p) => p.ticket === "T-2" && p.code === (round === 1 ? "session-idle" : "mission-lost-twice")), JSON.stringify(r.problems));
    }
    assert.ok(released, `round ${round}`);
    assert.ok(host.calls.includes("release a publish"), "the committed work is published");
    assert.equal(idleNotices(), round);
    const r = await tick(IDLE_SAMPLE_MS);
    void r;
    if (round === 1) assert.equal(given(), 2, "given again once");
  }
  assert.equal(given(), 2);
  assert.equal(refusals.get("T-2.1"), Number.POSITIVE_INFINITY);
  void tickets;
});

test("T-109: consumption that moves between the line and the release closes the episode, and a new one starts from zero", async () => {
  const { host, go, idleNotices, releases, tick } = await idleSetup();
  await go();
  for (let i = 0; i < IDLE_SESSION_MS / IDLE_SAMPLE_MS + 1; i++) await tick(IDLE_SAMPLE_MS);
  assert.equal(idleNotices(), 1);
  host.consumed = 500;
  for (let i = 0; i < 2 * IDLE_RELEASE_AFTER_MS / IDLE_SAMPLE_MS; i++) await tick(IDLE_SAMPLE_MS);
  assert.equal(releases(), 0);
  assert.equal(idleNotices(), 1, "a new episode needs its own IDLE_SESSION_MS");
  for (let i = 0; i < IDLE_SESSION_MS / IDLE_SAMPLE_MS; i++) await tick(IDLE_SAMPLE_MS);
  assert.equal(idleNotices(), 2);
});

test("T-109: consumption is read at most every IDLE_SAMPLE_MS per executor", async () => {
  const { host, go, tick } = await idleSetup();
  await go();
  const before = host.usageReads;
  await tick(60_000);
  await tick(60_000);
  await tick(60_000);
  assert.equal(host.usageReads, before);
  await tick(IDLE_SAMPLE_MS);
  assert.equal(host.usageReads, before + 1);
});

test("T-109: a paused or errored session is outside the rule, and a session that stops working forgets the episode", async () => {
  const { host, go, idleNotices, releases, tick } = await idleSetup();
  for (const session of ["paused", "error"] as const) {
    host.executors[0].session = session;
    const reads = host.usageReads;
    for (let i = 0; i < 2 * IDLE_SESSION_MS / IDLE_SAMPLE_MS; i++) await tick(IDLE_SAMPLE_MS);
    assert.equal(host.usageReads, reads);
    assert.equal(idleNotices(), 0);
  }
  assert.equal(releases(), 0);
  // Elle quitte `working` : l'épisode est oublié, le suivant repart de zéro.
  host.executors[0].session = "working";
  for (let i = 0; i < IDLE_SESSION_MS / IDLE_SAMPLE_MS - 1; i++) await tick(IDLE_SAMPLE_MS);
  host.executors[0].session = "idle";
  await go();
  host.executors[0].session = "working";
  for (let i = 0; i < IDLE_SESSION_MS / IDLE_SAMPLE_MS - 1; i++) await tick(IDLE_SAMPLE_MS);
  assert.equal(idleNotices(), 0);
});

test("T-109: a session whose consumption cannot be read is never warned nor released", async () => {
  const { host, go, idleNotices, releases, tick } = await idleSetup();
  host.consumed = null;
  await go();
  for (let i = 0; i < 3 * IDLE_SESSION_MS / IDLE_SAMPLE_MS; i++) await tick(IDLE_SAMPLE_MS);
  assert.equal(idleNotices(), 0);
  assert.equal(releases(), 0);
});
