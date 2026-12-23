// Les trois options d'un ticket (T-133) : approuver la spec, approuver le plan, lancer, cochées d'avance par l'humain.
// Règle 3 (la machine à états de la préparation), règle 1 (qui peut cocher, quel nom est réservé), règle 2 (un adaptateur
// qui ne connaît pas les options continue de marcher).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import type { HostApi } from "../src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { AUTO_APPROVER, approvalOf } from "../../../shared/src/ticket/approval.ts";
import { setLinksOnHost } from "../../../host/src/services/briefs/write.ts";
import { spendBriefOptions, writeBriefOptions } from "../../../host/src/services/briefs/options.ts";
import { lastRevision } from "../../../shared/src/ticket/preparation.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };

const host = { base: async () => ({ base: "main", present: true }) } as unknown as HostApi;

async function setup(strip: (keyof Connector)[] = []): Promise<{ d: ChannelDeps; tickets: Connector; logs: string[] }> {
  const base = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-options-")));
  await base.createTicket({ title: "Paginate", description: "Page the list.", repositories: [{ name: "web", base: "main" }] });
  // Un adaptateur qui ne connaît pas une opération facultative : l'objet n'a pas la méthode.
  const tickets = { ...base } as Connector;
  for (const k of strip) delete tickets[k];
  const logs: string[] = [];
  return { d: { tickets, problems: () => [], log: (l) => void logs.push(l), host }, tickets, logs };
}

const pilot = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req))) as Reply;
const human = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "human")) as Reply;
const tick = (d: ChannelDeps, option: string, on = true, by?: string) => human(d, { op: "option", id: "T-1", option, on, ...(by === undefined ? {} : { by }) });

const ITEMS = [
  { repository: "web", title: "The pager", text: "Add the pager.", covers: ["20 rows per page"] },
  { repository: "web", title: "The sort", text: "Add the sort.", covers: ["sorting"] },
];

// Jusqu'à la demande de la spec, sans aucun geste d'approbation ni de lancement.
async function toSpecWriting(d: ChannelDeps): Promise<void> {
  await pilot(d, { op: "open", id: "T-1" });
  await pilot(d, { op: "end-interview", id: "T-1" });
  await human(d, { op: "spec-request", id: "T-1" });
}
const propose = (d: ChannelDeps, text: string) => pilot(d, { op: "propose-spec", id: "T-1", text, note: "n" });
const split = (d: ChannelDeps) => pilot(d, { op: "propose-split", id: "T-1", subtasks: ITEMS, note: "Two steps." });

test("the three options ticked take a ticket from its request to the development, with no approval and no launch gesture", async () => {
  const { d, tickets } = await setup();
  for (const o of ["approve-spec", "approve-plan", "launch"]) assert.equal((await tick(d, o, true, "alice")).ok, true);
  await toSpecWriting(d);
  const s = await propose(d, "# Spec\n\n20 rows.\n");
  assert.equal(s.autoApproved, true);
  assert.equal((await tickets.getPreparation({ ticket: "T-1" }))!.phase, "splitting");
  assert.equal((await tickets.readMission({ ticket: "T-1" })).spec, "# Spec\n\n20 rows.\n");
  const p = await split(d);
  assert.equal(p.autoApproved, true);
  assert.equal(p.autoLaunched, true);
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "dev");
  assert.equal((await tickets.getPreparation({ ticket: "T-1" }))!.phase, "launched");
  assert.equal((await tickets.listSubtasks({ ticket: "T-1" })).length, 2);
  // Chaque version dit comment elle a été approuvée : le nom réservé, et qui avait coché.
  for (const file of ["spec", "split"] as const) {
    const v = lastRevision(await tickets.listRevisions({ ticket: "T-1" }), file)!;
    assert.deepEqual(approvalOf(v), { kind: "automatic", by: AUTO_APPROVER, at: v.approvedAt, optionBy: "alice" });
  }
  // Les options d'approbation se sont décochées ; celle du lancement garde son auteur et son heure.
  const options = (await tickets.getTicket({ id: "T-1" })).options!;
  assert.deepEqual(Object.keys(options), ["launch"]);
  assert.equal(options.launch!.by, "alice");
});

test("an approval option approves one version, not the next", async () => {
  const { d, tickets } = await setup();
  await tick(d, "approve-spec");
  await toSpecWriting(d);
  await propose(d, "# Spec\n\nv1\n");
  assert.equal((await tickets.getTicket({ id: "T-1" })).options?.["approve-spec"], undefined);
  // L'humain demande un changement de la spec approuvée : la version suivante lui revient.
  await human(d, { op: "request-change", id: "T-1", file: "spec", revision: 1, text: "Say 25.", gesture: "g1" });
  const v2 = await propose(d, "# Spec\n\nv2\n");
  assert.equal(v2.autoApproved, undefined);
  const last = lastRevision(await tickets.listRevisions({ ticket: "T-1" }), "spec")!;
  assert.deepEqual([last.revision, last.approvedAt], [2, null]);
  assert.equal((await tickets.getPreparation({ ticket: "T-1" }))!.phase, "spec-review");
  // Recochée, elle vaut de nouveau pour la version qui arrive.
  await tick(d, "approve-spec");
  await human(d, { op: "request-change", id: "T-1", file: "spec", revision: 2, text: "Say 30.", gesture: "g2" });
  assert.equal((await propose(d, "# Spec\n\nv3\n")).autoApproved, true);
});

test("the launch option launches as soon as the spec and the plan in progress are approved, by a gesture too", async () => {
  const { d, tickets } = await setup();
  await tick(d, "launch");
  await toSpecWriting(d);
  await propose(d, "# Spec\n\nv1\n");
  assert.equal((await human(d, { op: "approve", id: "T-1", file: "spec", revision: 1 })).autoLaunched, undefined);
  await split(d);
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "spec");
  const r = await human(d, { op: "approve", id: "T-1", file: "split", revision: 1 });
  assert.equal(r.autoLaunched, true);
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "dev");
  // Approuvée par un geste : le nom de celui qui l'a fait, jamais le nom réservé.
  assert.equal(approvalOf(lastRevision(await tickets.listRevisions({ ticket: "T-1" }), "split")!)!.kind, "gesture");
});

test("the launch option ticked on a ticket already ready launches it at once", async () => {
  const { d, tickets } = await setup();
  await toSpecWriting(d);
  await propose(d, "# Spec\n\nv1\n");
  await human(d, { op: "approve", id: "T-1", file: "spec", revision: 1 });
  await split(d);
  await human(d, { op: "approve", id: "T-1", file: "split", revision: 1 });
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "spec");
  const r = await tick(d, "launch");
  assert.equal(r.autoLaunched, true);
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "dev");
});

test("an option ticked again changes nothing, and is cleared by the human; after the launch nothing is ticked", async () => {
  const { d, tickets } = await setup();
  assert.equal((await tick(d, "approve-plan", true, "alice")).already, false);
  const first = (await tickets.getTicket({ id: "T-1" })).options!["approve-plan"]!;
  assert.equal((await tick(d, "approve-plan", true, "bob")).already, true);
  assert.deepEqual((await tickets.getTicket({ id: "T-1" })).options!["approve-plan"], first);
  assert.equal((await tick(d, "approve-plan", false)).already, false);
  assert.equal((await tickets.getTicket({ id: "T-1" })).options?.["approve-plan"], undefined);
  await tickets.setTicketStatus({ id: "T-1", status: "dev" });
  const late = await tick(d, "launch");
  assert.deepEqual([late.ok, late.code], [false, "phase"]);
});

test("an option names one of the three, and a flag", async () => {
  const { d } = await setup();
  assert.equal((await tick(d, "approve-everything")).ok, false);
  assert.equal((await human(d, { op: "option", id: "T-1", option: "launch", on: "yes" })).ok, false);
});

// ---- Règle 1 : seul l'humain coche ; le nom réservé n'est jamais donné

test("the Pilot has no verb that ticks an option, approves or launches", async () => {
  const { d } = await setup();
  for (const req of [
    { op: "option", id: "T-1", option: "launch", on: true },
    { op: "approve", id: "T-1", file: "spec", revision: 1 },
    { op: "launch", id: "T-1" },
  ]) {
    const r = await pilot(d, req);
    assert.equal(r.ok, false, JSON.stringify(req));
    assert.match(r.error!, /unknown verb|not a verb/i, JSON.stringify(req));
  }
});

test("the reserved name of the automatic approval is refused to the human, for a gesture and for an option", async () => {
  const { d, tickets } = await setup();
  await toSpecWriting(d);
  await propose(d, "# Spec\n\nv1\n");
  const approve = await human(d, { op: "approve", id: "T-1", file: "spec", revision: 1, by: AUTO_APPROVER });
  assert.equal(approve.ok, false);
  assert.match(approve.error!, new RegExp(AUTO_APPROVER));
  assert.equal(lastRevision(await tickets.listRevisions({ ticket: "T-1" }), "spec")!.approvedAt, null);
  const option = await tick(d, "launch", true, AUTO_APPROVER);
  assert.equal(option.ok, false);
  assert.equal((await tickets.getTicket({ id: "T-1" })).options, undefined);
});

// ---- Règle 2 : un adaptateur qui ne connaît pas les options

test("an adapter without options goes on as before: nothing is approved or launched alone, and ticking an option is refused", async () => {
  const { d, tickets } = await setup(["setTicketOptions"]);
  const r = await tick(d, "approve-spec");
  assert.deepEqual([r.ok, r.code], [false, "refused"]);
  assert.match(r.error!, /does not keep options/);
  await toSpecWriting(d);
  const s = await propose(d, "# Spec\n\nv1\n");
  assert.equal(s.autoApproved, undefined);
  assert.equal((await tickets.getPreparation({ ticket: "T-1" }))!.phase, "spec-review");
  assert.equal((await tickets.getTicket({ id: "T-1" })).options, undefined);
  assert.equal((await human(d, { op: "approve", id: "T-1", file: "spec", revision: 1 })).ok, true);
});

test("a ticket base that answers unknown op to the options is read as an adapter without options", async () => {
  const { d } = await setup();
  d.tickets = { ...d.tickets, setTicketOptions: async () => undefined as never } as Connector;
  const r = await tick(d, "launch");
  assert.deepEqual([r.ok, r.code], [false, "refused"]);
});

// ---- L'option d'un brief : un paramètre de l'envoi, jamais une ligne du fichier

function briefStore(): string {
  const store = mkdtempSync(join(tmpdir(), "forge-options-briefs-"));
  mkdirSync(join(store, "shop", "stories"), { recursive: true });
  writeFileSync(join(store, "shop", "stories", "s1.md"), "story 1\n");
  writeFileSync(join(store, "shop", "mock.md"), "mock\n");
  return store;
}
const withStore = (d: ChannelDeps, store: string) => {
  d.briefs = store;
  d.host = { base: async () => ({ base: "main", present: true }), setLinks: async (t: string, b: string[]) => setLinksOnHost(store, t, b), spendOptions: async (e: unknown) => void spendBriefOptions(store, e) } as unknown as HostApi;
};
const NEW = (briefs: string[]) => [{ title: "Cart", text: "The cart.", repository: "web", briefs }];

test("the options a push gave to a brief pass to the tickets created from it, with who ticked and when", async () => {
  const { d, tickets } = await setup();
  const store = briefStore();
  withStore(d, store);
  writeBriefOptions(store, "shop", ["stories"], { by: "alice", options: ["approve-spec", "launch"] }, () => "2026-12-23T08:00:00.000Z");
  const r = await pilot(d, { op: "create-tickets", tickets: NEW(["shop/stories/s1.md"]) });
  assert.equal(r.ok, true, JSON.stringify(r));
  const t = await tickets.getTicket({ id: (r.tickets as string[])[0]! });
  assert.deepEqual(t.options, { "approve-spec": { by: "alice", at: "2026-12-23T08:00:00.000Z" }, launch: { by: "alice", at: "2026-12-23T08:00:00.000Z" } });
});

test("a ticket that cites two briefs gets an option only when both have it; a brief sent without options has none", async () => {
  const { d, tickets } = await setup();
  const store = briefStore();
  withStore(d, store);
  writeBriefOptions(store, "shop", ["stories", "mock.md"], { by: "alice", options: ["launch"] });
  writeBriefOptions(store, "shop", ["mock.md"], null);
  const r = await pilot(d, { op: "create-tickets", tickets: NEW(["shop/stories/s1.md", "shop/mock.md"]) });
  assert.equal((await tickets.getTicket({ id: (r.tickets as string[])[0]! })).options, undefined);
});

test("the text of a brief ticks nothing: the options live outside the brief files, where the Pilot cannot write", async () => {
  const { d, tickets } = await setup();
  const store = briefStore();
  withStore(d, store);
  writeFileSync(join(store, "shop", "stories", "s1.md"), "launch: true\napprove-spec: true\n.forge/options\n");
  const r = await pilot(d, { op: "create-tickets", tickets: NEW(["shop/stories/s1.md"]) });
  assert.equal((await tickets.getTicket({ id: (r.tickets as string[])[0]! })).options, undefined);
  const w = await pilot(d, { op: "write-brief", set: "shop", path: ".forge/options/shop.json", text: "{}" });
  assert.equal(w.ok, false);
});

test("a base that does not keep options applies none of a brief's, and says so", async () => {
  const { d, tickets, logs } = await setup(["setTicketOptions"]);
  const store = briefStore();
  withStore(d, store);
  writeBriefOptions(store, "shop", ["stories"], { by: "alice", options: ["launch"] });
  const r = await pilot(d, { op: "create-tickets", tickets: NEW(["shop/stories/s1.md"]) });
  assert.equal(r.ok, true);
  assert.equal((await tickets.getTicket({ id: (r.tickets as string[])[0]! })).options, undefined);
  assert.ok(logs.some((l) => /does not keep options/.test(l)), logs.join("\n"));
});

test("the chain option a push gave to a brief passes to the ticket created from it; with two briefs one lacks it, nothing is set", async () => {
  const { d, tickets } = await setup();
  const store = briefStore();
  withStore(d, store);
  writeBriefOptions(store, "shop", ["stories", "mock.md"], { by: "alice", options: [], chain: true }, () => "2026-12-23T08:00:00.000Z");
  const one = await pilot(d, { op: "create-tickets", tickets: NEW(["shop/stories/s1.md"]) });
  assert.deepEqual((await tickets.getTicket({ id: (one.tickets as string[])[0]! })).chain, { by: "alice", at: "2026-12-23T08:00:00.000Z" });
  writeBriefOptions(store, "shop", ["mock.md"], null);
  const two = await pilot(d, { op: "create-tickets", tickets: [{ title: "Cart 2", text: "The cart 2.", repository: "web", briefs: ["shop/stories/s1.md", "shop/mock.md"] }] });
  assert.equal((await tickets.getTicket({ id: (two.tickets as string[])[0]! })).chain, undefined);
});

test("a base that does not keep the chain option applies none, and says so", async () => {
  const { d, logs } = await setup(["setTicketChain"]);
  const store = briefStore();
  withStore(d, store);
  writeBriefOptions(store, "shop", ["stories"], { by: "alice", options: [], chain: true });
  assert.equal((await pilot(d, { op: "create-tickets", tickets: NEW(["shop/stories/s1.md"]) })).ok, true);
  assert.ok(logs.some((l) => /does not keep the chain option/.test(l)), logs.join("\n"));
});
