// T-171.12: a late reply of the read behind « Faire passer maintenant » or « enchaîner » is for the ticket it was asked for: it never fills the panel of another ticket
// (rule 1: a gesture is bound to the ticket the screen shows).
import assert from "node:assert/strict";
import { test } from "node:test";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { detail, issue, make } from "./console-next-fixture.ts";

function setup() {
  const held: Record<string, (effect: string) => void> = {};
  const hold = (action: string) => (p: any) => new Promise((resolve) => { held[`${action}:${p.issueKey}`] = (effect) => resolve({ effect }); });
  const t = make({
    "issues.list": () => [issue("T-5", null, null, { ticketStage: "development" }), issue("T-9", null, null, { ticketStage: "development" })],
    "issues.show": (p: any) => detail(p.issueKey, { gestures: { pass: { on: true }, chain: { on: true }, cancel: true } }, { ticketStage: "development" }),
    "tickets.pass": hold("pass"), "tickets.chain": hold("chain"),
  } as any);
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, () => {});
  return { ...t, ticket, held };
}
const settle = () => new Promise((r) => setImmediate(r));
const openTicket = async (s: ReturnType<typeof setup>, key: string) => { s.ticket.openTicket("a", key); await s.ticket.readDetail(true); };

const entries = {
  pass: { ask: (s: ReturnType<typeof setup>) => s.ticket.choose("pass"), kind: "pass" },
  chain: { ask: (s: ReturnType<typeof setup>) => s.ticket.askChain(true), kind: "chain" },
} as const;

for (const [name, entry] of Object.entries(entries)) {
  test(`${name}: the late reply of T-5 does not fill the panel of T-9, which stays reading and sends nothing`, async () => {
    const s = setup();
    await s.shell.refresh();
    await openTicket(s, "T-5");
    entry.ask(s);
    await openTicket(s, "T-9");
    entry.ask(s);
    await settle();
    s.held[`${name}:T-5`]!("effet de T-5");
    await settle();
    assert.deepEqual([s.ticket.panel?.kind, s.ticket.panel?.phase, s.ticket.panel?.lines.includes("effet de T-5")], [entry.kind, "reading", false]);
    await s.ticket.yes("");
    assert.equal(s.calls.filter((c) => c.action === `tickets.${name}` && c.payload.confirm === true).length, 0);
  });

  test(`${name}: the reply for the ticket still open is taken`, async () => {
    const s = setup();
    await s.shell.refresh();
    await openTicket(s, "T-5");
    entry.ask(s);
    await openTicket(s, "T-9");
    entry.ask(s);
    await settle();
    s.held[`${name}:T-9`]!("effet de T-9");
    await settle();
    assert.deepEqual([s.ticket.panel?.phase, s.ticket.panel?.lines], ["asking", ["effet de T-9"]]);
  });
}
