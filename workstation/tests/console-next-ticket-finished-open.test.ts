// T-192.1: a ticket the host leaves out of its default list (finished, cancelled) still opens on the page of a ticket: the page reads its summary from the
// detail when the frame's list lacks it. The engine is the real one, over a fake host: tickets.list is empty (as the host gives it without `all`),
// ticket.read answers for the ticket. « Introuvable » is the host's answer, any other failed read shows its cause.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { ticketPageModel } from "../console/screen-next/ticket/page-model.ts";
import { T0, make } from "./console-next-fixture.ts";
import { runtime, whole } from "./console-fixture.ts";

function setup(t: TestContext, listError = false) {
  const r = runtime(t);
  const real = async (action: string, payload: any) => {
    if (action === "issues.list" && listError) return { error: { code: "failed", message: "liste illisible" } };
    return r.action(action, payload);
  };
  const h = make({});
  const reader = (action: string, payload: unknown) => (action === "projects.list" ? Promise.resolve({ data: [{ host: "forge-dev", name: "A", reachable: true }] }) : real(action, payload));
  const shell = new (h.shell.constructor as any)(reader, () => T0, () => {}, null);
  const ticket = new TicketStore(shell, reader as any, reader as any, () => T0, () => {}, undefined, () => {}, () => {});
  return { r, shell, ticket };
}

for (const status of ["done", "cancelled"]) {
  test(`a ${status} ticket, absent from the list of the frame, opens from its detail`, async (t) => {
    const s = setup(t);
    s.r.put("ticket-T-3", whole(status));
    await s.shell.refresh();
    s.ticket.openTicket("forge-dev", "T-3");
    await s.ticket.readDetail(true);
    assert.equal(s.ticket.summary()?.key, "T-3");
    assert.equal(ticketPageModel(s.ticket).frame, "ready");
  });
}

test("a list that failed does not leave the page reading for ever once the detail answered", async (t) => {
  const s = setup(t, true);
  s.r.put("ticket-T-3", whole("done"));
  await s.shell.refresh();
  s.ticket.openTicket("forge-dev", "T-3");
  assert.equal(ticketPageModel(s.ticket).frame, "reading");
  await s.ticket.readDetail(true);
  assert.equal(ticketPageModel(s.ticket).frame, "ready");
});

test("« missing » only when the host says it does not know the ticket", async (t) => {
  const s = setup(t);
  await s.shell.refresh();
  s.ticket.openTicket("forge-dev", "T-77");
  await s.ticket.readDetail(true);
  assert.equal(ticketPageModel(s.ticket).frame, "missing");
});

test("any other failed read shows its cause, is not « missing », and is read again", async (t) => {
  const s = setup(t);
  s.r.put("ticket-T-3", { v: 1, ok: false, error: { code: "internal", message: "base verrouillée" } });
  await s.shell.refresh();
  s.ticket.openTicket("forge-dev", "T-3");
  await s.ticket.readDetail(true);
  const page = ticketPageModel(s.ticket);
  assert.deepEqual([page.frame, page.detail], ["reading", "failed"]);
  assert.ok(page.detailError);
  s.r.put("ticket-T-3", whole("done"));
  await s.ticket.readDetail(true);
  assert.equal(ticketPageModel(s.ticket).frame, "ready");
});
