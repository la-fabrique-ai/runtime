// Un brief changé (T-146, sous-tâche 3), règles 3 et 6 : à toute étape il ouvre un changement du ticket (la marque, fichier `brief`) au
// lieu de l'arrêter ; un ticket parti retient ses transitions sans arrêter de mission, un ticket pas encore parti ne joue rien
// d'automatique ; l'humain décide (continuer, demander une nouvelle version, annuler). Règle 2 : l'adaptateur sans la marque. Règle 1 :
// seul l'humain a les verbes. Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Connector } from "../src/tickets/connector.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { FakeHost, memCursor, setup, sub2, turn } from "./orchestrator-tick-helpers.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };
const as = (d: ChannelDeps, who: "human" | "pilot", req: object) => handleChannel(d, JSON.stringify(req), who) as Promise<Reply>;
const human = (d: ChannelDeps, req: object) => as(d, "human", req);
const channelOn = (tickets: Connector, host: FakeHost | null = null): ChannelDeps => ({ tickets, problems: () => [], log: () => {}, host } as ChannelDeps);
const CHANGED = (id: string, change = 1) => ({ op: "brief-changed", id, change, paths: ["shop/stories/s1.md"] });
const ITEMS = [{ repository: "web", title: "A step", text: "Do it.", covers: ["a point"] }];
const stops = (host: FakeHost) => host.calls.filter((c) => c.startsWith("stop"));

async function launched(tickets: Connector, id = "T-2") {
  await tickets.setPreparation({ ticket: id, phase: "launched" });
  await tickets.addRevision({ ticket: id, file: "spec", text: "# Spec\n\nv1\n", note: "n" });
  await tickets.approveRevision({ ticket: id, file: "spec", revision: 1, by: "alice" });
  await tickets.addRevision({ ticket: id, file: "split", items: ITEMS, note: "n" });
  await tickets.approveRevision({ ticket: id, file: "split", revision: 1, by: "alice" });
}
// A spec version exists (the change of a brief holds only from there on, T-188).
const drafted = (tickets: Connector, id: string) => tickets.addRevision({ ticket: id, file: "spec", text: "# Spec\n\nv1\n", note: "n" });
const markOf = async (tickets: Connector, id = "T-2") => { const c = (await tickets.getTicket({ id })).changing; return c === undefined ? null : [c.file, c.revision]; };

for (const status of ["dev", "qa", "human-review", "pr-review"] as const) {
  test(`a changed brief on a ${status} ticket opens a change: no request, no stop, the stage stays; sent again, nothing new`, async () => {
    const { tickets } = await setup();
    await launched(tickets);
    await tickets.setTicketStatus({ id: "T-2", status });
    const host = new FakeHost(["a"]);
    const d = channelOn(tickets, host);
    assert.deepEqual(await human(d, CHANGED("T-2")), { ok: true, outcome: "held" });
    assert.deepEqual(await markOf(tickets), ["brief", 1]);
    assert.equal((await tickets.getTicket({ id: "T-2" })).status, status);
    assert.equal((await tickets.listRequests({ ticket: "T-2", open: true })).length, 0);
    assert.deepEqual(stops(host), []);
    assert.deepEqual(await human(d, CHANGED("T-2")), { ok: true, outcome: "held" });
    const notes = (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.author === "orchestrator");
    assert.equal(notes.length, 1);
  });
}

test("a changed brief on a ticket not launched yet keeps its stage and holds it; a done or cancelled ticket is ignored", async () => {
  const { tickets } = await setup();
  const d = channelOn(tickets);
  const t = await tickets.createTicket({ title: "New", description: "d", repositories: [{ name: "web", base: "main" }] });
  await drafted(tickets, t.id);
  assert.deepEqual(await human(d, CHANGED(t.id)), { ok: true, outcome: "held" });
  assert.deepEqual([(await tickets.getTicket({ id: t.id })).status, await markOf(tickets, t.id)], [t.status, ["brief", 1]]);
  for (const status of ["done", "cancelled"] as const) {
    await tickets.setTicketStatus({ id: "T-2", status });
    assert.deepEqual(await human(d, CHANGED("T-2")), { ok: true, outcome: "ignored" }, status);
    assert.equal(await markOf(tickets), null, status);
  }
});

test("on a ticket not launched yet, a version the Pilot deposits is not approved by the option while the changed brief waits, and is once the human has decided", async () => {
  const { tickets } = await setup();
  const d = channelOn(tickets);
  const t = await tickets.createTicket({ title: "New", description: "d", repositories: [{ name: "web", base: "main" }] });
  await tickets.setTicketStatus({ id: t.id, status: "spec" });
  await tickets.setPreparation({ ticket: t.id, phase: "spec-writing" });
  assert.equal((await human(d, { op: "option", id: t.id, option: "approve-spec", on: true })).ok, true);
  await drafted(tickets, t.id);
  await human(d, CHANGED(t.id));
  const first = await as(d, "pilot", { op: "propose-spec", id: t.id, text: "# Spec\n", note: "n" });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.autoApproved, undefined, JSON.stringify(first));
  assert.equal((await tickets.listRevisions({ ticket: t.id })).at(-1)!.approvedAt, null);
  // Decided: nothing else is held, the option plays on the next version.
  assert.equal((await human(d, { op: "decide-brief", id: t.id, decision: "continue" })).ok, true);
  await tickets.setPreparation({ ticket: t.id, phase: "spec-writing" });
  const second = await as(d, "pilot", { op: "propose-spec", id: t.id, text: "# Spec 2\n", note: "n" });
  assert.equal(second.autoApproved, true, JSON.stringify(second));
});

test("a changed brief stops no mission, before or after the human decided it has no effect; the transitions resume", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  await drafted(tickets, "T-2");
  host.executors[0]!.mission = { kind: "dev", ticket: "T-2", subtask: "T-2.1", repository: "web", branch: "agent/T-2.1", base: "origin/main" };
  host.executors[0]!.session = "working";
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "in-dev" });
  const d = channelOn(tickets, host);
  assert.deepEqual(await human(d, CHANGED("T-2")), { ok: true, outcome: "held" });
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  assert.deepEqual(stops(host), []);
  assert.equal(host.executors[0]!.mission?.subtask, "T-2.1");
  host.finish("a");
  await turn({ tickets, host, cursor });
  assert.equal((await sub2(tickets, "T-2.1")).status, "done");
  // Held: the next sub-task does not start.
  assert.equal((await sub2(tickets, "T-2.2")).status, "ready");
  assert.equal(host.assigned.some((x) => x.mission.subtask === "T-2.2"), false);
  // The human decides: no effect. The next sub-task goes, and nothing was ever stopped.
  host.executors[0]!.mission = null;
  host.executors[0]!.session = "idle";
  assert.equal((await human(d, { op: "decide-brief", id: "T-2", decision: "continue" })).ok, true);
  await turn({ tickets, host, cursor });
  assert.ok(host.assigned.some((x) => x.mission.subtask === "T-2.2"));
  assert.deepEqual(stops(host), []);
});

test("decide continue: the mark is lifted, the transitions resume, nothing else changes; sent again, already; another kind of change is not lifted by it", async () => {
  const { tickets } = await setup();
  await launched(tickets);
  const d = channelOn(tickets);
  await human(d, CHANGED("T-2"));
  const before = (await tickets.getTicket({ id: "T-2" })).status;
  const r = await human(d, { op: "decide-brief", id: "T-2", decision: "continue", by: "alice" });
  assert.deepEqual([r.ok, r.already, r.changing], [true, false, null]);
  assert.deepEqual([await markOf(tickets), (await tickets.getTicket({ id: "T-2" })).status], [null, before]);
  assert.equal((await human(d, { op: "decide-brief", id: "T-2", decision: "continue" })).already, true);
  // A change asked on the spec stays open: `continue` is about a changed brief only.
  await human(d, { op: "request-change", id: "T-2", file: "spec", revision: 1, text: "Say 25.", gesture: "g-1" });
  const refused = await human(d, { op: "decide-brief", id: "T-2", decision: "continue" });
  assert.deepEqual([refused.ok, refused.code], [false, "phase"]);
  assert.deepEqual(await markOf(tickets), ["spec", 1]);
});

test("decide change on a launched ticket: the changed brief becomes the request for a new version, the transitions stay held, the Pilot is woken; a replay is the same", async () => {
  const { tickets } = await setup();
  await launched(tickets);
  const d = channelOn(tickets);
  await human(d, CHANGED("T-2"));
  const req = { op: "decide-brief", id: "T-2", decision: "change", file: "split", revision: 1, text: "Add a step.", gesture: "g-9", by: "alice" };
  const r = await human(d, req);
  assert.deepEqual([r.ok, r.already, r.wake], [true, false, true]);
  assert.deepEqual(await markOf(tickets), ["split", 1]);
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.kind === "change-request").length, 1);
  assert.equal((await human(d, req)).already, true);
  assert.deepEqual(await markOf(tickets), ["split", 1]);
  // The ordinary request-change does the same thing on a changed brief.
  const { tickets: other } = await setup();
  await launched(other);
  await human(channelOn(other), CHANGED("T-2"));
  assert.equal((await human(channelOn(other), { op: "request-change", id: "T-2", file: "spec", revision: 1, text: "x", gesture: "g-1" })).ok, true);
  assert.deepEqual(await markOf(other), ["spec", 1]);
});

test("while a changed brief waits, no version is approved after the launch and the Pilot deposits none; with the decision to change, it can", async () => {
  const { tickets } = await setup();
  await launched(tickets);
  const d = channelOn(tickets);
  await human(d, CHANGED("T-2"));
  assert.equal((await as(d, "pilot", { op: "propose-spec", id: "T-2", text: "# Spec\n\nv2\n", note: "n" })).ok, false);
  assert.equal((await human(d, { op: "approve", id: "T-2", file: "spec", revision: 1 })).ok, false);
  await human(d, { op: "decide-brief", id: "T-2", decision: "change", file: "spec", revision: 1, text: "Change.", gesture: "g-1" });
  assert.equal((await as(d, "pilot", { op: "propose-spec", id: "T-2", text: "# Spec\n\nv2\n", note: "n" })).ok, true);
});

test("decide change before the launch: the request goes back to the writing as usual and the mark is lifted", async () => {
  const { tickets } = await setup();
  const d = channelOn(tickets);
  const t = await tickets.createTicket({ title: "New", description: "d", repositories: [{ name: "web", base: "main" }] });
  await tickets.setTicketStatus({ id: t.id, status: "spec" });
  await tickets.setPreparation({ ticket: t.id, phase: "spec-review" });
  await tickets.addRevision({ ticket: t.id, file: "spec", text: "# Spec\n", note: "n" });
  await human(d, CHANGED(t.id));
  const r = await human(d, { op: "decide-brief", id: t.id, decision: "change", file: "spec", revision: 1, text: "Redo.", gesture: "g-1" });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(await markOf(tickets, t.id), null);
  assert.equal((await tickets.getPreparation({ ticket: t.id }))!.phase, "spec-writing");
});

test("decide cancel: the ticket is cancelled, its sub-tasks and commits are not touched", async () => {
  const { tickets } = await setup();
  await launched(tickets);
  const host = new FakeHost(["a"]);
  const d = channelOn(tickets, host);
  await human(d, CHANGED("T-2"));
  const subs = (await tickets.listSubtasks({ ticket: "T-2" })).map((s) => [s.id, s.status]);
  const r = await human(d, { op: "decide-brief", id: "T-2", decision: "cancel" });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "cancelled");
  assert.deepEqual((await tickets.listSubtasks({ ticket: "T-2" })).map((s) => [s.id, s.status]), subs);
});

test("a decision that carries what only a change takes, or names no decision, is refused", async () => {
  const { tickets } = await setup();
  const d = channelOn(tickets);
  await drafted(tickets, "T-2");
  await human(d, CHANGED("T-2"));
  assert.equal((await human(d, { op: "decide-brief", id: "T-2", decision: "continue", text: "x" })).ok, false);
  assert.equal((await human(d, { op: "decide-brief", id: "T-2", decision: "maybe" })).ok, false);
  assert.equal(await markOf(tickets) === null, false);
});

test("the Pilot's channel has neither the changed brief nor its decision (règle 1)", async () => {
  const { tickets } = await setup();
  const d = channelOn(tickets);
  for (const req of [CHANGED("T-2"), { op: "decide-brief", id: "T-2", decision: "continue" }]) assert.equal((await as(d, "pilot", req)).ok, false);
  assert.equal(await markOf(tickets), null);
});

test("an adapter that does not keep the mark holds nothing: the note alone, as before, and no request", async () => {
  const { tickets } = await setup();
  const bare = { ...tickets, setTicketChanging: async () => undefined } as unknown as Connector;
  const d = channelOn(bare);
  assert.deepEqual(await human(d, CHANGED("T-2")), { ok: true, outcome: "noted" });
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.length, 1);
  assert.equal((await tickets.listRequests({ ticket: "T-2", open: true })).length, 0);
  assert.equal(await markOf(tickets), null);
});

// T-188 : « continuer » comme la boucle l'envoie (avec `gesture`) passe ; « changer » sans `gesture` reste refusé.
test("decide continue and cancel ignore a gesture a loop sends; change still needs it", async () => {
  const { tickets } = await setup();
  await launched(tickets);
  const d = channelOn(tickets);
  await human(d, CHANGED("T-2"));
  const kept = await human(d, { op: "decide-brief", id: "T-2", decision: "continue", gesture: "g-1" });
  assert.deepEqual([kept.ok, kept.already, kept.changing], [true, false, null]);
  await human(d, CHANGED("T-2", 2));
  const bare = await human(d, { op: "decide-brief", id: "T-2", decision: "change", file: "spec", revision: 1, text: "Say 25." });
  assert.equal(bare.ok, false);
  assert.deepEqual(await markOf(tickets), ["brief", 2]);
  const gone = await human(d, { op: "decide-brief", id: "T-2", decision: "cancel", gesture: "g-2" });
  assert.equal(gone.ok, true, JSON.stringify(gone));
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "cancelled");
});

// T-188 règle 3 : sans version de la spec, un brief renvoyé ne retient rien et le Pilote est prévenu.
test("a changed brief on a ticket with no spec version holds nothing and leaves a note", async () => {
  const { tickets } = await setup();
  const d = channelOn(tickets);
  const t = await tickets.createTicket({ title: "New", description: "d", repositories: [{ name: "web", base: "main" }] });
  assert.deepEqual(await human(d, CHANGED(t.id)), { ok: true, outcome: "noted" });
  assert.equal(await markOf(tickets, t.id), null);
  assert.deepEqual(await human(d, CHANGED(t.id)), { ok: true, outcome: "noted" });
  const notes = (await tickets.listComments({ ticket: t.id })).comments.filter((c) => c.author === "orchestrator");
  assert.equal(notes.length, 1);
});

// T-188, règles 4 et 5 : un changement du brief sans objet se lève au tour suivant.
const later = () => new Promise((r) => setTimeout(r, 3));
async function writeAndApprove(tickets: Connector, by = "alice", optionBy?: string) {
  await later();
  const spec = await tickets.addRevision({ ticket: "T-2", file: "spec", text: "# Spec\n\nnew\n", note: "n" });
  await tickets.approveRevision({ ticket: "T-2", file: "spec", revision: spec.revision, by, ...(optionBy ? { optionBy } : {}) });
  const split = await tickets.addRevision({ ticket: "T-2", file: "split", items: ITEMS, note: "n" });
  await tickets.approveRevision({ ticket: "T-2", file: "split", revision: split.revision, by, ...(optionBy ? { optionBy } : {}) });
}
async function aTurn(tickets: Connector) { await turn({ tickets, host: new FakeHost(["a"]), cursor: memCursor() }); }
const liftNotes = async (tickets: Connector) => (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.author === "orchestrator" && c.text.startsWith("[forge change] settled"));

test("a held brief change lifts at the next turn once the spec and the plan written after it are approved by a person; a note says so", async () => {
  const { tickets } = await setup();
  const d = channelOn(tickets);
  await drafted(tickets, "T-2");
  await human(d, CHANGED("T-2"));
  await aTurn(tickets);
  assert.deepEqual(await markOf(tickets), ["brief", 1]);
  await writeAndApprove(tickets);
  await aTurn(tickets);
  assert.equal(await markOf(tickets), null);
  assert.equal((await liftNotes(tickets)).length, 1);
  await aTurn(tickets);
  assert.equal((await liftNotes(tickets)).length, 1);
});

test("an approval by an option lifts nothing; neither does work begun before the change; neither do versions older than it", async () => {
  const { tickets } = await setup();
  const d = channelOn(tickets);
  await drafted(tickets, "T-2");
  await writeAndApprove(tickets);
  await later();
  await human(d, CHANGED("T-2"));
  await aTurn(tickets);
  assert.deepEqual(await markOf(tickets), ["brief", 1], "approved before the change");
  await writeAndApprove(tickets, "forge-auto", "alice");
  await aTurn(tickets);
  assert.deepEqual(await markOf(tickets), ["brief", 1], "approved by an option");
  await writeAndApprove(tickets);
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "in-dev" });
  await aTurn(tickets);
  assert.deepEqual(await markOf(tickets), ["brief", 1], "a sub-task had started");
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "ready" });
  await aTurn(tickets);
  assert.equal(await markOf(tickets), null);
});

test("a brief sent twice is compared with its last sending: a version written between the two does not lift the change", async () => {
  const { tickets } = await setup();
  const d = channelOn(tickets);
  await drafted(tickets, "T-2");
  await human(d, CHANGED("T-2", 1));
  await writeAndApprove(tickets);
  await later();
  assert.deepEqual(await human(d, CHANGED("T-2", 2)), { ok: true, outcome: "held" });
  assert.deepEqual(await markOf(tickets), ["brief", 2]);
  await aTurn(tickets);
  assert.deepEqual(await markOf(tickets), ["brief", 2]);
  await writeAndApprove(tickets);
  await aTurn(tickets);
  assert.equal(await markOf(tickets), null);
});
