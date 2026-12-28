// T-216.2: the page keeps one menu open (a state machine, rule 3): the approval menu closes when « Plus » or the priority menu opens, and when the ticket changes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ChainStore } from "../console/screen-next/store/chain-store.ts";
import { FollowStore } from "../console/screen-next/store/follow-store.ts";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { issue, make } from "./console-next-fixture.ts";

function setup() {
  const t = make({ "issues.list": () => [issue("T-41", "spec-approval", 1, { ticketStage: "development" }), issue("T-42", "spec-approval", 1, { ticketStage: "development" })] } as any);
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, () => {});
  const chain = new ChainStore(ticket, new FollowStore(ticket, t.now));
  return { t, ticket, chain };
}

test("opening « Plus » or the priority menu closes the approval menu", () => {
  const { ticket, chain } = setup();
  chain.toggleMenu();
  assert.equal(chain.menuOpen, true);
  ticket.togglePlus();
  assert.equal(chain.menuOpen, false);
  chain.toggleMenu();
  assert.equal(ticket.plusOpen, false, "opening the approval menu closes « Plus »");
  ticket.togglePriority(null);
  assert.equal(chain.menuOpen, false);
});

test("the approval menu is closed when another ticket is opened", async () => {
  const { t, ticket, chain } = setup();
  await t.shell.refresh();
  ticket.openTicket("a", "T-41");
  chain.toggleMenu();
  ticket.openTicket("a", "T-42");
  assert.equal(chain.menuOpen, false);
});
