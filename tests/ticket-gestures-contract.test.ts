// Les trois gestes de T-160 (enchaîner, faire passer, fermer), joués par le vrai code de l'hôte contre le vrai canal et une vraie base de
// tickets (règles 1 et 4) : la lecture n'écrit rien, un oui écrit, fermer relit les branches sur l'hôte et refuse celle qui n'est pas
// dans le socle sans rien changer, et un ticket fini refuse les deux autres (`phase`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../containers/control/src/tickets/markdown-base.ts";
import { handleChannel, type ChannelDeps } from "../containers/control/src/orchestrator/channel.ts";
import type { HostApi } from "../containers/control/src/orchestrator/host-client.ts";
import { HANDLERS } from "../host/src/workstation-api/handlers.ts";
import { HUMAN_CLIENT } from "../host/src/services/project/provision.ts";
import { VERBS, type VerbName } from "../shared/src/workstation-api/verbs.ts";
import { fakeContext } from "./lib/fake-context.ts";
import type { ProjectConfig } from "../shared/src/config/project-config.ts";

async function world() {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-gestures-contract-")));
  for (const title of ["one", "two"]) await tickets.createTicket({ title, description: "d", repositories: [{ name: "web", base: "main" }] });
  await tickets.createSubtask({ ticket: "T-1", repository: "web", position: 1, rank: 1, kind: "implementation", title: "The pager", text: "Add it." });
  await tickets.setTicketStatus({ id: "T-1", status: "dev" });
  let inBase = "current";
  const host = { base: async () => ({ base: "main", present: true }), inBase: async () => ({ kind: inBase, onto: "a".repeat(40) }), status: async () => [], release: async () => {} } as unknown as HostApi;
  const d: ChannelDeps = { tickets, problems: () => [], log: () => {}, host, retry: () => 0 };
  const ctx = fakeContext();
  ctx.exec = async (argv, o) => {
    if (argv.includes(HUMAN_CLIENT)) {
      const reply = await handleChannel(d, o!.input!, "human") as { ok: boolean };
      return { code: reply.ok ? 0 : 1, stdout: JSON.stringify(reply) + "\n", stderr: reply.ok ? "" : `${(reply as { error?: string }).error}\n` };
    }
    if (argv.includes("list")) return { code: 0, stdout: "[]", stderr: "" };
    if (argv.includes("-u") || argv.includes("-g")) return { code: 0, stdout: "1001\n", stderr: "" };
    return { code: 1, stdout: "", stderr: "" };
  };
  const project = { repositories: { web: {} } } as unknown as ProjectConfig;
  const send = async (verb: VerbName, params: Record<string, unknown>) => {
    assert.equal(VERBS[verb].params.safeParse(params).success, true, verb);
    return await HANDLERS[verb]!(ctx, project, params as never, "Ada", Date.now() + 120_000) as Record<string, unknown>;
  };
  return { tickets, send, setInBase: (k: string) => { inBase = k; } };
}
const code = (c: string) => (e: { code?: string }) => e.code === c;

test("chain and pass: the read writes nothing, the confirm writes, the answer carries the ticket", async () => {
  const w = await world();
  const read = await w.send("ticket.chain", { id: "T-1", on: true });
  assert.equal(read.ticket, "T-1");
  assert.equal(read.confirmed, false);
  assert.equal((await w.tickets.getTicket({ id: "T-1" })).chain, undefined);
  const done = await w.send("ticket.chain", { id: "T-1", on: true, confirm: true });
  assert.equal(done.confirmed, true);
  assert.notEqual((await w.tickets.getTicket({ id: "T-1" })).chain, undefined);
  assert.equal((await w.send("ticket.chain", { id: "T-1", on: true, confirm: true })).already, true);

  const pass = await w.send("ticket.pass", { id: "T-1", on: true });
  assert.equal(pass.confirmed, false);
  assert.equal((await w.tickets.getTicket({ id: "T-1" })).pass, undefined);
  await w.send("ticket.pass", { id: "T-1", on: true, confirm: true });
  assert.notEqual((await w.tickets.getTicket({ id: "T-1" })).pass, undefined);
});

test("closing as merged refuses a branch that is not in the base, and changes nothing", async () => {
  const w = await world();
  for (const params of [{ id: "T-1" }, { id: "T-1", confirm: true }]) {
    await assert.rejects(() => w.send("ticket.merged", params), code("refused"));
  }
  assert.equal((await w.tickets.getTicket({ id: "T-1" })).status, "dev");
});

test("closing as merged: the host's reading says what it undoes, the confirm closes the ticket", async () => {
  const w = await world();
  w.setInBase("no-object");
  const read = await w.send("ticket.merged", { id: "T-1" });
  assert.deepEqual([read.ticket, read.confirmed, read.merged], ["T-1", false, ["T-1.1"]]);
  assert.equal((await w.tickets.getTicket({ id: "T-1" })).status, "dev");
  assert.equal((await w.send("ticket.merged", { id: "T-1", confirm: true })).confirmed, true);
  assert.equal((await w.tickets.getTicket({ id: "T-1" })).status, "done");
  assert.equal((await w.send("ticket.merged", { id: "T-1", confirm: true })).already, true);
});

test("a ticket that is done refuses to be chained or passed; a ticket not begun refuses to be closed", async () => {
  const w = await world();
  await w.tickets.setTicketStatus({ id: "T-2", status: "cancelled" });
  await assert.rejects(() => w.send("ticket.chain", { id: "T-2", on: true }), code("phase"));
  await assert.rejects(() => w.send("ticket.pass", { id: "T-2", on: true }), code("phase"));
  await assert.rejects(() => w.send("ticket.merged", { id: "T-2" }), code("phase"));
});
