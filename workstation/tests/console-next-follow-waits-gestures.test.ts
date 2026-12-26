// T-171.3: the gestures of the waits block (rule 4): the cross asks first and a « non » sends nothing; stopping goes only where the host accepts it (a ticket
// not launched, or a wait for a cancelled ticket) and the ticket is read again first; the « enchaîner » option reads what the host would do before it
// is sent, and is sent with the confirmation only for the state the screen named.
import assert from "node:assert/strict";
import { test } from "node:test";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { detail, issue, make } from "./console-next-fixture.ts";

const dep = [{ key: "T-41", status: "x", satisfied: false }];
function setup(extra: Record<string, unknown>, gestures: Record<string, unknown>, handlers: Record<string, (p: any) => unknown> = {}) {
  const t = make({
    "issues.list": () => [issue("T-47", null, null, { ticketStage: "ready", ticketState: "waiting", dependsOn: dep, startsFrom: "T-41", ...extra }), issue("T-41", null, null, { ticketStage: "development" })],
    "issues.show": () => detail("T-47", { gestures: { cancel: true, ...gestures } }, { ticketStage: "ready", dependsOn: dep, ...extra }), ...handlers,
  } as any);
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, () => {});
  return { ...t, ticket };
}
const open = async (s: ReturnType<typeof setup>) => { await s.shell.refresh(); s.ticket.openTicket("a", "T-47"); await s.ticket.readDetail(true); };

test("the cross asks first: « Non » sends nothing, « Oui » stops that one wait", async () => {
  const s = setup({}, {}, { "tickets.undepend": () => null });
  await open(s);
  s.ticket.askUnwait("T-41");
  assert.equal(s.ticket.panel?.kind, "unwait");
  s.ticket.no();
  assert.equal(s.count("tickets.undepend"), 0);
  s.ticket.askUnwait("T-41");
  await s.ticket.yes("");
  assert.deepEqual(s.calls.filter((c) => c.action === "tickets.undepend").map((c) => c.payload), [{ host: "a", issueKey: "T-47", on: "T-41" }]);
});

test("on a launched ticket the host refuses to stop a wait: nothing is sent, unless the awaited ticket is cancelled", async () => {
  const launched = { ticketStage: "development", subtasks: { ready: 1, inDev: 0, done: 0 } };
  const s = setup(launched, {}, { "tickets.undepend": () => null });
  await open(s);
  s.ticket.askUnwait("T-41");
  await s.ticket.yes("");
  assert.equal(s.count("tickets.undepend"), 0);
});

test("« enchaîner » reads what the host would do, then goes with the confirmation for the state named; « Non » after the read sends nothing", async () => {
  const handlers = { "tickets.chain": (p: any) => (p.confirm === true ? { ticket: "T-47" } : { effect: "Part dès la QA de T-41." }) };
  const s = setup({}, { chain: { on: true } }, handlers);
  await open(s);
  s.ticket.askChain(true);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual([s.ticket.panel?.phase, s.ticket.panel?.lines], ["asking", ["Part dès la QA de T-41."]]);
  s.ticket.no();
  assert.deepEqual(s.calls.filter((c) => c.action === "tickets.chain").map((c) => c.payload.confirm), [undefined]);
  s.ticket.askChain(true);
  await new Promise((r) => setImmediate(r));
  await s.ticket.yes("");
  assert.deepEqual(s.calls.filter((c) => c.action === "tickets.chain").map((c) => [c.payload.on, c.payload.confirm]), [[true, undefined], [true, undefined], [true, true]]);
});

test("« enchaîner » is not asked when the host does not offer it", async () => {
  const s = setup({}, {}, { "tickets.chain": () => ({}) });
  await open(s);
  s.ticket.askChain(true);
  assert.equal(s.ticket.panel, null);
  assert.equal(s.count("tickets.chain"), 0);
});
