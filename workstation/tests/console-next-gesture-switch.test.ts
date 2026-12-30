// T-171.9: a gesture is bound to the ticket the screen showed when it started (the security rule of the page): if another ticket (or the list) is shown
// while the ticket is read again, nothing is sent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { FollowStore } from "../console/screen-next/store/follow-store.ts";
import { FRESH_MS, TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { detail, issue, make } from "./console-next-fixture.ts";

function setup(onShow: (key: string) => void) {
  const t = make({
    "issues.list": () => [issue("T-5", "spec-approval", 1, { ticketStage: "development" }), issue("T-9", "spec-approval", 1, { ticketStage: "development" })],
    "issues.show": (p: any) => { onShow(p.issueKey); return detail(p.issueKey, { gestures: { approve: { spec: 2 }, pause: true } }, { ticketStage: "development" }); },
    "spec.validate": () => null, "tickets.pause": () => null,
  } as any);
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, () => {});
  return { ...t, ticket, follow: new FollowStore(ticket, t.now) };
}

for (const away of ["another ticket", "the list"]) {
  test(`a gesture started on T-5 is not sent when ${away} is shown during the read`, async () => {
    let armed = false;
    const s = setup(() => { if (armed) { armed = false; if (away === "the list") s.ticket.close(); else s.ticket.openTicket("a", "T-9"); } });
    await s.shell.refresh(); s.ticket.openTicket("a", "T-5"); await s.ticket.readDetail(true);
    armed = true;
    s.advance(FRESH_MS + 1);
    assert.equal(await s.follow.approve("spec", 2), false);
    s.ticket.openTicket("a", "T-5"); await s.ticket.readDetail(true);
    armed = true;
    s.advance(FRESH_MS + 1);
    await s.ticket.send("pause", {});
    assert.equal(s.count("spec.validate") + s.count("tickets.pause"), 0);
  });
}
