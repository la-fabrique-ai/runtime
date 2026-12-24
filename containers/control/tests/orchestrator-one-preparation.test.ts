// Une seule préparation pour tout ticket (T-133.2) : le Pilote n'a ni verbe qui crée la pile, approuve ou lance, ni
// verbe qui répond pour l'humain, et n'écrit aucun fichier de mission avant le lancement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import type { HostApi } from "../src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };

const host = { base: async () => ({ base: "main", present: true }) } as unknown as HostApi;
const pilot = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req))) as Reply;
const human = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "human")) as Reply;

async function setup(): Promise<{ d: ChannelDeps; tickets: Connector }> {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-one-prep-")));
  await tickets.createTicket({ title: "Paginate", description: "Page the list.", repositories: [{ name: "web", base: "main" }] });
  return { d: { tickets, problems: () => [], log: () => {}, host }, tickets };
}

const noMission = { spec: null, answers: null, split: null };

// Règle 1, un cas par verbe : la sécurité de ce ticket tient dans ce que le canal du Pilote ne sait pas faire.
for (const req of [
  { op: "create-stack", id: "T-1", subtasks: [{ repository: "web", title: "A", text: "a" }] },
  { op: "answer-request", id: "T-1", request: "1", text: "50" },
  { op: "approve", id: "T-1", file: "spec", revision: 1 },
  { op: "launch", id: "T-1" },
]) {
  test(`the Pilot's channel has no ${req.op}, on a ticket in preparation or launched, and nothing changes`, async () => {
    const { d, tickets } = await setup();
    await pilot(d, { op: "open", id: "T-1" });
    await pilot(d, { op: "ask", id: "T-1", questions: [{ text: "How many?", context: "c", recommended: "20" }] });
    const r = await pilot(d, req);
    assert.deepEqual([r.ok, r.code], [false, "refused"]);
    assert.match(r.error!, /is not a verb of the channel/);
    // Lancé (un ticket en développement avec la demande d'un développeur), le verbe n'existe pas plus.
    await tickets.setPreparation({ ticket: "T-1", phase: "launched" });
    await tickets.setTicketStatus({ id: "T-1", status: "dev" });
    assert.match((await pilot(d, req)).error!, /is not a verb of the channel/);
    assert.equal((await tickets.listRequests({ ticket: "T-1" }))[0]!.answer, null);
    assert.deepEqual(await tickets.listSubtasks({ ticket: "T-1" }), []);
  });
}

test("write-mission and cancel-subtasks: the Pilot's channel has neither verb, at any stage, for any file (T-146.4)", async () => {
  const { d, tickets } = await setup();
  const attempt = async () => {
    for (const file of ["spec", "answers", "split"]) {
      const r = await pilot(d, { op: "write-mission", id: "T-1", file, text: "x" });
      assert.equal(r.ok, false, file);
      assert.match(r.error!, /is not a verb of the channel/, file);
    }
    const c = await pilot(d, { op: "cancel-subtasks", id: "T-1", subtasks: ["T-1.1"] });
    assert.equal(c.ok, false);
    assert.match(c.error!, /is not a verb of the channel/);
    assert.deepEqual((await pilot(d, { op: "mission", id: "T-1" })).mission, noMission);
  };
  await attempt(); // todo, sans préparation
  await pilot(d, { op: "open", id: "T-1" });
  for (const phase of ["interview", "spec-writing", "spec-review", "splitting", "split-review"] as const) {
    await tickets.setPreparation({ ticket: "T-1", phase });
    await attempt();
  }
  await tickets.setTicketStatus({ id: "T-1", status: "dev" });
  await tickets.setPreparation({ ticket: "T-1", phase: "launched" });
  await attempt();
  await tickets.setTicketStatus({ id: "T-1", status: "human-review" });
  await attempt();
  await tickets.setTicketStatus({ id: "T-1", status: "pr-review" });
  await attempt();
});

// Règle 3 : un ticket que l'humain ouvre dans le terminal du Pilote a une préparation, gardée sur le ticket, et le Pilote n'y écrit rien.
test("a ticket opened from the Pilot's terminal has a preparation, and the Pilot writes no file in it", async () => {
  const { d, tickets } = await setup();
  assert.equal(await tickets.getPreparation({ ticket: "T-1" }), null);
  assert.deepEqual(await pilot(d, { op: "open", id: "T-1" }), { ok: true });
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "spec");
  assert.equal((await tickets.getPreparation({ ticket: "T-1" }))!.phase, "interview");
  // Rejoué, rien ne change ; une préparation en cours n'est pas rouverte.
  await pilot(d, { op: "ask", id: "T-1", questions: [{ text: "How many rows?", context: "c", recommended: "20" }] });
  assert.deepEqual(await pilot(d, { op: "open", id: "T-1" }), { ok: true });
  assert.equal((await tickets.getPreparation({ ticket: "T-1" }))!.phase, "interview");
  assert.equal((await tickets.listRequests({ ticket: "T-1" })).length, 1);

  // La question est gardée sur le ticket ; l'humain y répond par son geste ; la spec et le plan sont des versions ; rien d'écrit par le Pilote.
  assert.equal((await human(d, { op: "answer", id: "T-1", request: "1", accept: true, revision: 0 })).ok, true);
  assert.equal((await pilot(d, { op: "end-interview", id: "T-1" })).ok, true);
  assert.equal((await human(d, { op: "spec-request", id: "T-1" })).ok, true);
  assert.equal((await pilot(d, { op: "propose-spec", id: "T-1", text: "# Spec\n", note: "n" })).ok, true);
  assert.equal(((await pilot(d, { op: "mission", id: "T-1" })).mission as { spec: string | null }).spec, null, "the spec is not a file before it is approved");
  assert.equal(((await pilot(d, { op: "mission", id: "T-1" })).mission as { split: string | null }).split, null);
  assert.equal((await human(d, { op: "approve", id: "T-1", file: "spec", revision: 1 })).ok, true);
  assert.equal((await pilot(d, { op: "propose-split", id: "T-1", subtasks: [{ repository: "web", title: "The pager", text: "Add it.", covers: ["20 rows"] }], note: "n" })).ok, true);
  assert.equal((await human(d, { op: "approve", id: "T-1", file: "split", revision: 1 })).ok, true);
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "spec", "approving the plan starts nothing");
  assert.equal((await human(d, { op: "launch", id: "T-1" })).ok, true);
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "dev");
});

test("a ticket in spec without a preparation (opened before this change) gets one at its next open", async () => {
  const { d, tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "spec" });
  assert.equal((await pilot(d, { op: "ask", id: "T-1", questions: [] })).ok, false);
  assert.deepEqual(await pilot(d, { op: "open", id: "T-1" }), { ok: true });
  assert.equal((await tickets.getPreparation({ ticket: "T-1" }))!.phase, "interview");
  assert.equal((await pilot(d, { op: "ask", id: "T-1", questions: [] })).ok, true);
});
