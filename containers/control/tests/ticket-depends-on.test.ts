// Les tickets qu'un ticket attend (T-12, sous-tâche 1) : les refus à l'écriture
// (règle 7), la donnée dans les verbes qui lisent et écrivent un ticket (règle 2),
// et un adaptateur qui ne la connaît pas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execAdapter, serveLine } from "../src/tickets/adapter-protocol.ts";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import type { Connector } from "../src/tickets/connector.ts";
import { mergedText } from "../../../shared/src/ticket/merged.ts";
import { fakeContext } from "../../../tests/lib/fake-context.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };

async function setup(n = 3) {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-depends-")));
  for (let i = 0; i < n; i++) await tickets.createTicket({ title: `t${i + 1}`, description: "", repositories: [{ name: "web", base: "main" }] });
  const d = { tickets, problems: () => [], log: () => {} } as ChannelDeps;
  return { d, tickets };
}
const human = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "human")) as Reply;
const pilot = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "pilot")) as Reply;

test("a ticket keeps the tickets it waits for, and reads them back through the adapter protocol", async () => {
  const { d, tickets } = await setup();
  assert.deepEqual(await human(d, { op: "depends-add", id: "T-3", on: "T-1" }), { ok: true, already: false, phase: null, wake: false, dependsOn: ["T-1"] });
  assert.deepEqual(await human(d, { op: "depends-add", id: "T-3", on: "T-2" }), { ok: true, already: false, phase: null, wake: false, dependsOn: ["T-1", "T-2"] });
  assert.deepEqual((await tickets.getTicket({ id: "T-3" })).dependsOn, ["T-1", "T-2"]);
  // Un ticket qui n'attend rien ne porte pas la donnée.
  assert.equal("dependsOn" in (await tickets.getTicket({ id: "T-1" })), false);
  // Servi comme adaptateur, puis relu par le client : la même donnée.
  const ctx = fakeContext();
  ctx.exec = async (_a, o) => ({ code: 0, stdout: (await serveLine(tickets, o!.input!)) + "\n", stderr: "" });
  const c = execAdapter(ctx, { argv: ["adapter"] });
  assert.deepEqual((await c.getTicket({ id: "T-3" })).dependsOn, ["T-1", "T-2"]);
  assert.deepEqual((await c.setTicketDependsOn!({ id: "T-3", dependsOn: [] })).dependsOn, undefined);
  // Le ticket lu ne porte rien d'autre que ce qu'il portait, le statut compris.
  assert.equal((await tickets.getTicket({ id: "T-3" })).status, "todo");
});

test("removing a ticket it does not wait for answers already; removing one keeps the others", async () => {
  const { d, tickets } = await setup();
  await pilot(d, { op: "set-depends-on", id: "T-3", on: ["T-1", "T-2"] });
  assert.deepEqual(await human(d, { op: "depends-remove", id: "T-3", on: "T-1" }), { ok: true, already: false, phase: null, wake: false, dependsOn: ["T-2"] });
  const r = await human(d, { op: "depends-remove", id: "T-3", on: "T-1" });
  assert.deepEqual([r.ok, r.already, r.dependsOn], [true, true, ["T-2"]]);
  assert.deepEqual((await tickets.getTicket({ id: "T-3" })).dependsOn, ["T-2"]);
});

test("the writes refuse an unknown ticket, itself, a loop (direct or through several tickets) and a cancelled one", async () => {
  const { d, tickets } = await setup(4);
  await tickets.setTicketStatus({ id: "T-4", status: "cancelled" });
  const refused = async (id: string, on: string[]) => {
    const r = await pilot(d, { op: "set-depends-on", id, on });
    assert.equal(r.ok, false, `${id} on ${on}`);
    assert.equal(r.code, "refused");
    return r.error!;
  };
  assert.match(await refused("T-1", ["T-99"]), /not found/);
  assert.match(await refused("T-1", ["T-1"]), /itself/);
  assert.match(await refused("T-1", ["T-4"]), /cancelled/);
  // T-2 attend T-1 ; T-1 attendre T-2 est une boucle directe.
  await pilot(d, { op: "set-depends-on", id: "T-2", on: ["T-1"] });
  assert.match(await refused("T-1", ["T-2"]), /already waits/);
  // T-3 attend T-2 : T-1 attendre T-3 boucle par deux tickets.
  await pilot(d, { op: "set-depends-on", id: "T-3", on: ["T-2"] });
  assert.match(await refused("T-1", ["T-3"]), /already waits/);
  // Rien n'a été écrit par un refus.
  assert.equal((await tickets.getTicket({ id: "T-1" })).dependsOn, undefined);
});

test("what a ticket waits for changes only before it is launched", async () => {
  const { d, tickets } = await setup();
  await tickets.createSubtask({ ticket: "T-3", repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });
  await tickets.setTicketStatus({ id: "T-3", status: "dev" });
  // Préparé et retenu (rien de confié) : l'attente se change encore.
  assert.equal((await human(d, { op: "depends-add", id: "T-3", on: "T-1" })).ok, true);
  // Une sous-tâche confiée : le ticket est lancé, l'attente ne bouge plus.
  await tickets.setSubtaskStatus({ id: "T-3.1", status: "in-dev" });
  const r = await human(d, { op: "depends-add", id: "T-3", on: "T-2" });
  assert.deepEqual([r.ok, r.code], [false, "refused"]);
  assert.deepEqual((await tickets.getTicket({ id: "T-3" })).dependsOn, ["T-1"]);
});

test("the Pilot creates a ticket that waits; a refused wait creates no ticket", async () => {
  const { d, tickets } = await setup(1);
  const ok = await pilot(d, { op: "create-ticket", from: "T-1", title: "after", text: "x\n", on: ["T-1"] });
  assert.equal(ok.ok, true);
  assert.deepEqual((await tickets.getTicket({ id: ok.id as string })).dependsOn, ["T-1"]);
  const before = (await tickets.listTickets({})).tickets.length;
  const bad = await pilot(d, { op: "create-ticket", from: "T-1", title: "never", text: "x\n", on: ["T-77"] });
  assert.deepEqual([bad.ok, bad.code], [false, "refused"]);
  assert.equal((await tickets.listTickets({})).tickets.length, before);
});

test("an adapter that does not know the data: nothing waits, and a wait is refused with a message that says so", async () => {
  const { tickets } = await setup(2);
  // Un adaptateur sans l'opération : la requête reçoit `unknown op`, comme pour briefWritten.
  const ctx = fakeContext();
  ctx.exec = async () => ({ code: 0, stdout: '{"ok":false,"error":"unknown op \\"setTicketDependsOn\\""}\n', stderr: "" });
  const bare = execAdapter(ctx, { argv: ["adapter"] });
  const connector = { ...tickets, setTicketDependsOn: bare.setTicketDependsOn } as Connector;
  const d = { tickets: connector, problems: () => [], log: () => {} } as ChannelDeps;
  const r = await human(d, { op: "depends-add", id: "T-2", on: "T-1" });
  assert.deepEqual([r.ok, r.code], [false, "refused"]);
  assert.match(r.error!, /does not keep what a ticket waits for/);
  // Un connecteur qui n'a pas la méthode du tout : le même refus.
  const none = { ...tickets, setTicketDependsOn: undefined } as Connector;
  const r2 = await pilot({ ...d, tickets: none }, { op: "set-depends-on", id: "T-2", on: ["T-1"] });
  assert.match(r2.error!, /does not keep what a ticket waits for/);
  // Sans rien à attendre, tout continue comme avant : un ticket se lit, sans la donnée.
  assert.equal((await none.getTicket({ id: "T-2" })).dependsOn, undefined);
  // Et la liste vide n'est pas une écriture.
  assert.deepEqual(await pilot({ ...d, tickets: none }, { op: "set-depends-on", id: "T-2", on: [] }), { ok: true });
});

test("the tickets and ticket reads say what a ticket waits for, which wait is satisfied, and whether it is held back", async () => {
  const { d, tickets } = await setup(3);
  await pilot(d, { op: "set-depends-on", id: "T-3", on: ["T-1", "T-2"] });
  // Prêt (`dev`, ses sous-tâches créées, rien de confié) : retenu par T-1 et T-2, qui ne sont pas `done`.
  await tickets.setTicketStatus({ id: "T-3", status: "dev" });
  await tickets.createSubtask({ ticket: "T-3", repository: "web", position: 1, rank: 1, kind: "implementation", title: "s", text: "s" });
  await tickets.setTicketStatus({ id: "T-1", status: "done" });
  const list = (await pilot(d, { op: "tickets", status: ["dev"] })).tickets as { id: string; dependsOn: unknown; retained: boolean }[];
  assert.deepEqual(list.map((t) => [t.id, t.retained]), [["T-3", true]]);
  // T-1 est hors de la sélection par statut, et se lit tout de même.
  assert.deepEqual(list[0]!.dependsOn, [{ id: "T-1", status: "done", satisfied: true }, { id: "T-2", status: "todo", satisfied: false }]);
  const one = await pilot(d, { op: "ticket", id: "T-3" });
  assert.equal(one.retained, true);
  assert.deepEqual(one.dependsOn, list[0]!.dependsOn);
  // Tout `done` : plus retenu ; un ticket qui n'attend rien n'est jamais retenu.
  await tickets.setTicketStatus({ id: "T-2", status: "done" });
  assert.equal((await pilot(d, { op: "ticket", id: "T-3" })).retained, false);
  const none = await pilot(d, { op: "ticket", id: "T-1" });
  assert.deepEqual([none.dependsOn, none.retained], [[], false]);
});

// T-23 : un ticket commencé dont le ticket attendu est annulé choisit, dans toute phase (règle 3).
async function startedOnCancelled(phase: "dev" | "qa" | "human-review" | "pr-review") {
  const { d, tickets } = await setup();
  for (const id of ["T-1", "T-2", "T-3"]) {
    await tickets.createSubtask({ ticket: id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "S", text: "s" });
  }
  for (const id of ["T-1", "T-2", "T-3"]) await tickets.setTicketStatus({ id, status: "dev" });
  await tickets.setTicketDependsOn!({ id: "T-3", dependsOn: ["T-1"] });
  await tickets.setSubtaskStatus({ id: "T-3.1", status: "done" });
  await tickets.setTicketStatus({ id: "T-3", status: phase });
  await tickets.setTicketStatus({ id: "T-1", status: "cancelled" });
  return { d, tickets };
}

test("a started ticket whose awaited ticket is cancelled starts from the default branch: replaced, in every phase", async () => {
  for (const phase of ["dev", "qa", "human-review", "pr-review"] as const) {
    const { d, tickets } = await startedOnCancelled(phase);
    assert.deepEqual(await human(d, { op: "depends-remove", id: "T-3", on: "T-1" }), { ok: true, already: false, dependsOn: [], phase: null, wake: false });
    const s = (await tickets.listSubtasks({ ticket: "T-3" }))[0]!;
    assert.deepEqual([s.status, s.reason], ["ready", "rebase"], phase);
    assert.equal((await tickets.getTicket({ id: "T-3" })).status, "dev", phase);
  }
});

test("a started ticket whose awaited ticket is cancelled waits for another ticket only once it passed its QA", async () => {
  const { d, tickets } = await startedOnCancelled("human-review");
  const early = await human(d, { op: "depends-add", id: "T-3", on: "T-2" });
  assert.deepEqual([early.ok, early.code], [false, "refused"]);
  await tickets.setTicketStatus({ id: "T-2", status: "human-review" });
  assert.equal((await human(d, { op: "depends-add", id: "T-3", on: "T-2" })).ok, true);
  // Le ticket annulé reste attendu : rien n'est replacé encore.
  assert.equal((await tickets.listSubtasks({ ticket: "T-3" }))[0]!.status, "done");
  assert.deepEqual(await human(d, { op: "depends-remove", id: "T-3", on: "T-1" }), { ok: true, already: false, dependsOn: ["T-2"], phase: null, wake: false });
  assert.equal((await tickets.listSubtasks({ ticket: "T-3" }))[0]!.reason, "rebase");
});

test("a started ticket whose awaited ticket is cancelled cannot wait for a ticket of another repository", async () => {
  const { d, tickets } = await startedOnCancelled("human-review");
  const other = await tickets.createTicket({ title: "other", description: "", repositories: [{ name: "api", base: "main" }] });
  await tickets.setTicketStatus({ id: other.id, status: "human-review" });
  const r = await human(d, { op: "depends-add", id: "T-3", on: other.id });
  assert.deepEqual([r.ok, r.code], [false, "refused"]);
  assert.match(String(r.error), /own repository/);
  assert.deepEqual((await tickets.getTicket({ id: "T-3" })).dependsOn, ["T-1"]);
});

test("a started ticket whose awaited ticket is not cancelled keeps what it waits for", async () => {
  const { d, tickets } = await startedOnCancelled("qa");
  await tickets.setTicketStatus({ id: "T-1", status: "human-review" });
  const r = await human(d, { op: "depends-remove", id: "T-3", on: "T-1" });
  assert.deepEqual([r.ok, r.code], [false, "refused"]);
});

test("the Pilot cannot change what a started ticket waits for, even when the awaited ticket is cancelled", async () => {
  const { d, tickets } = await startedOnCancelled("human-review");
  const r = await pilot(d, { op: "set-depends-on", id: "T-3", on: [] });
  assert.deepEqual([r.ok, r.code], [false, "refused"]);
  assert.deepEqual((await tickets.getTicket({ id: "T-3" })).dependsOn, ["T-1"]);
});

// `ticket.read` annonce la branche du ticket attendu comme candidate (`startsFrom`, règle 2) tant que ce ticket
// existe : pile fusionnée, ticket replacé sur la base, ticket attendu réécrit ou terminé n'y changent rien ;
// la machine de l'humain décide de la limite. Elle est le sommet de la pile ENTIÈRE.
test("ticket read always says the waited ticket's top as the candidate, whatever the state of its stack", async () => {
  const { d, tickets } = await setup(2);
  const sub = await tickets.createSubtask({ ticket: "T-1", repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });
  const top = await tickets.createSubtask({ ticket: "T-1", repository: "web", position: 2, rank: 1, kind: "implementation", title: "A top", text: "s" });
  await tickets.createSubtask({ ticket: "T-2", repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });
  await pilot(d, { op: "set-depends-on", id: "T-2", on: ["T-1"] });
  const read = async (id = "T-2") => (await pilot(d, { op: "ticket", id })).startsFrom;
  await tickets.setTicketStatus({ id: "T-1", status: "human-review" });
  assert.deepEqual(await read(), { ticket: "T-1", branch: `agent/${top.id}` });
  // T-2 commencé (replacé sur la base, par exemple) : la candidate est la même.
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "in-dev" });
  assert.deepEqual(await read(), { ticket: "T-1", branch: `agent/${top.id}` });
  // Une partie de la pile attendue fusionnée, puis toute la pile, le ticket attendu terminé : la candidate reste le sommet.
  await tickets.addComment({ ticket: "T-1", author: "orchestrator", kind: "note", subtask: sub.id, text: mergedText([sub.id]) });
  assert.deepEqual(await read(), { ticket: "T-1", branch: `agent/${top.id}` });
  await tickets.addComment({ ticket: "T-1", author: "orchestrator", kind: "note", subtask: top.id, text: mergedText([top.id]) });
  await tickets.setTicketStatus({ id: "T-1", status: "done" });
  assert.deepEqual(await read(), { ticket: "T-1", branch: `agent/${top.id}` });
  // Un ticket attendu réécrit par un correctif : le sommet de la pile est toujours une sous-tâche d'implémentation.
  await tickets.createSubtask({ ticket: "T-1", repository: "web", position: 2, rank: 2, kind: "fix", fixes: top.id, title: "A fix", text: "s" });
  assert.deepEqual(await read(), { ticket: "T-1", branch: `agent/${top.id}` });
  // Un ticket qui n'attend rien ne part de rien.
  assert.equal(await read("T-1"), null);
});

// Contrat (règle 2) : ce que les lectures disent d'un ticket qui n'attend qu'un ticket du même dépôt.
test("the reads say which ticket a ticket starts from once that ticket passed its QA, and then it is not held back", async () => {
  const { d, tickets } = await setup(2);
  await pilot(d, { op: "set-depends-on", id: "T-2", on: ["T-1"] });
  await tickets.setTicketChain!({ id: "T-2", chain: { by: "human", at: "2026-12-23T10:00:00.000Z" } });
  await tickets.setTicketStatus({ id: "T-1", status: "dev" });
  await tickets.createSubtask({ ticket: "T-1", repository: "web", position: 1, rank: 1, kind: "implementation", title: "s", text: "s" });
  await tickets.setTicketStatus({ id: "T-2", status: "dev" });
  await tickets.createSubtask({ ticket: "T-2", repository: "web", position: 1, rank: 1, kind: "implementation", title: "s", text: "s" });
  const read = async () => {
    const list = (await pilot(d, { op: "tickets", status: ["dev"] })).tickets as { id: string; retained: boolean; startsFrom: unknown }[];
    const line = list.find((t) => t.id === "T-2")!;
    const one = await pilot(d, { op: "ticket", id: "T-2" });
    assert.deepEqual([one.retained, one.startsFrom], [line.retained, line.startsFrom]);
    return [line.retained, line.startsFrom];
  };
  // Le ticket attendu en développement : retenu (la candidate est annoncée, le tick ne le lance pas).
  assert.deepEqual(await read(), [true, { ticket: "T-1", branch: "agent/T-1.1" }]);
  // Passé sa QA : il part du sommet de sa pile, et n'est plus retenu.
  await tickets.setTicketStatus({ id: "T-1", status: "human-review" });
  assert.deepEqual(await read(), [false, { ticket: "T-1", branch: "agent/T-1.1" }]);
});

// T-28.8 (règle 3) : `tickets` et `ticket` disent la même chose d'une retenue par le miroir : le dernier tour
// peut dater d'avant le lancement ; un ticket commencé, ou qui n'est plus `dev`, n'est plus retenu.
test("a mirror wait of the last turn holds only a ticket in dev not begun, in tickets as in ticket", async () => {
  const { d, tickets } = await setup(2);
  await tickets.setTicketStatus({ id: "T-2", status: "dev" });
  await tickets.createSubtask({ ticket: "T-2", repository: "web", position: 1, rank: 1, kind: "implementation", title: "s", text: "s" });
  const dd = { ...d, mirrorWaits: () => new Map([["T-2", "its mirror is late"]]) } as ChannelDeps;
  const read = async () => {
    const [one] = (await pilot(dd, { op: "tickets", status: ["dev"] })).tickets as { retained: boolean; mirrorWait: string | null }[];
    const t = await pilot(dd, { op: "ticket", id: "T-2" });
    return [[one!.retained, one!.mirrorWait], [t.retained, t.mirrorWait]];
  };
  assert.deepEqual(await read(), [[true, "its mirror is late"], [true, "its mirror is late"]]);
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "in-dev" });
  assert.deepEqual(await read(), [[false, null], [false, null]]);
});
