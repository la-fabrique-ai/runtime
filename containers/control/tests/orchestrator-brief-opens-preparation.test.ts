// T-217 : un ticket que `create-tickets` crée ou reprend s'ouvre à sa création (spec, interview, ouvert par l'orchestrateur).
// Règle 3 (machine à états : l'ouverture, le rejeu après coupure), règle 1 (un ticket sans lien ni geste de l'humain ne s'ouvre jamais seul).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import type { HostApi } from "../src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { setLinksOnHost } from "../../../host/src/services/briefs/write.ts";
import { spendBriefOptions, writeBriefOptions } from "../../../host/src/services/briefs/options.ts";

type Reply = { ok: boolean; [k: string]: unknown };
type Pilot = { rank?: number; queued?: true } | null;

function setup(): { d: ChannelDeps; tickets: Connector; store: string } {
  const store = mkdtempSync(join(tmpdir(), "forge-opens-"));
  mkdirSync(join(store, "shop"), { recursive: true });
  writeFileSync(join(store, "shop", "s1.md"), "story 1\n");
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-opens-base-")));
  const host = {
    base: async () => ({ base: "main", present: true }),
    setLinks: async (t: string, b: string[]) => setLinksOnHost(store, t, b), spendOptions: async (e: unknown) => spendBriefOptions(store, e),
  } as unknown as HostApi;
  return { d: { tickets, problems: () => [], log: () => {}, host, briefs: store }, tickets, store };
}
const pilot = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req))) as Reply;
const human = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "human")) as Reply;
const item = (title: string, text = "Text.") => ({ title, text, repository: "web", briefs: ["shop/s1.md"] });
const repositories = [{ name: "web", base: "main" }];

test("create-tickets opens every ticket of the call, in order, with no prepare: spec, interview, opened by the orchestrator", async () => {
  const { d, tickets } = setup();
  const r = await pilot(d, { op: "create-tickets", tickets: [item("A"), item("B", "Other."), item("C", "Third.")] });
  const ids = r.tickets as string[];
  assert.equal(ids.length, 3);
  for (const id of ids) {
    assert.equal((await tickets.getTicket({ id })).status, "spec");
    const p = (await tickets.getPreparation({ ticket: id }))!;
    assert.equal(p.phase, "interview");
    assert.equal(p.openedBy, "orchestrator");
  }
  // The queue keeps all three, one rank each, in the order of the list.
  const list = new Map(((await pilot(d, { op: "tickets" })).tickets as { id: string; pilot: Pilot }[]).map((t) => [t.id, t.pilot]));
  assert.deepEqual(ids.map((id) => list.get(id)!.rank), [1, 2, 3]);
});

test("a replay after a cut opens what was left in todo: after the creation, and after the links", async () => {
  const { d, tickets, store } = setup();
  // Cut after the creation: no link yet (the orphan rule), then cut after the links: linked, still todo.
  const a = await tickets.createTicket({ title: "A", description: "Text.", repositories });
  const b = await tickets.createTicket({ title: "B", description: "Text.", repositories });
  setLinksOnHost(store, b.id, ["shop/s1.md"]);
  const r = await pilot(d, { op: "create-tickets", tickets: [item("A"), item("B")] });
  assert.deepEqual(r.tickets, [a.id, b.id]);
  for (const id of [a.id, b.id]) {
    assert.equal((await tickets.getTicket({ id })).status, "spec");
    assert.equal((await tickets.getPreparation({ ticket: id }))!.openedBy, "orchestrator");
  }
  // A replay changes nothing more.
  const again = await pilot(d, { op: "create-tickets", tickets: [item("A"), item("B")] });
  assert.deepEqual(again.tickets, [a.id, b.id]);
});

test("a ticket from ticket.new or create-ticket stays todo, and a replay does not open a todo ticket without links", async () => {
  const { d, tickets } = setup();
  const from = await tickets.createTicket({ title: "Source", description: "Source.", repositories });
  assert.equal((await human(d, { op: "new", gesture: "g-1", title: "By hand", text: "Hand.", repository: "web" })).ok, true);
  const note = await pilot(d, { op: "create-ticket", from: from.id, title: "From a note", text: "Note." });
  assert.equal(note.ok, true);
  await pilot(d, { op: "create-tickets", tickets: [item("A")] });
  for (const t of (await tickets.listTickets({})).tickets) {
    if (t.title === "A") assert.equal(t.status, "spec");
    else assert.equal(t.status, "todo", t.title);
  }
});

test("a ticket of another title with the same text and no link is not taken for an orphan after a gesture: it stays todo", async () => {
  const { d, tickets } = setup();
  const g = await tickets.createTicket({ title: "A", description: "Text.", repositories, gesture: "g-9" } as never);
  await pilot(d, { op: "create-tickets", tickets: [item("A")] });
  assert.equal((await tickets.getTicket({ id: g.id })).status, "todo");
});

test("the options of the brief are applied before the opening, and openedBy is never the reserved automatic name", async () => {
  const { d, tickets, store } = setup();
  writeBriefOptions(store, "shop", ["s1.md"], { by: "alice", options: ["launch"] });
  const r = await pilot(d, { op: "create-tickets", tickets: [item("A")] });
  const id = (r.tickets as string[])[0]!;
  const t = await tickets.getTicket({ id });
  assert.equal(t.status, "spec");
  assert.ok(t.options?.launch !== undefined);
  assert.notEqual((await tickets.getPreparation({ ticket: id }))!.openedBy, "forge-auto");
});
