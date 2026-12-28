// T-209.2: what a store reads again before a gesture is asked `fresh` of the engine (which then joins it to no read under way), and the background
// readings are not.
import assert from "node:assert/strict";
import { test } from "node:test";
import { detail, issue, make } from "./console-next-fixture.ts";

test("« À vous »: the reading before a gesture is fresh, the one of the row's detail is not", async () => {
  const m = make({
    "issues.list": () => [issue("T-1", "launch", 4)],
    "issues.show": () => detail("T-1", { offers: { approve: {}, change: {}, launch: true }, plan: { version: 3, tickets: [], found: [] } }),
    "plan.start": () => ({}),
    "notebook.read": () => ({ pending: [] }),
  });
  await m.shell.refresh();
  m.you.tick();
  await new Promise((r) => setImmediate(r));
  const shows = () => m.calls.filter((c) => c.action === "issues.show").map((c) => c.payload.fresh === true);
  assert.deepEqual(shows(), [false]);
  const row = m.you.rows().asked.concat(m.you.rows().held)[0]!;
  await m.you.gesture(row, "start");
  assert.equal(shows()[1], true, "the reading before the gesture");
  assert.ok(shows().slice(1).every(Boolean), "and each reading it does to see what the gesture did");
});

test("the page of a ticket: the readings of a gesture (before, read-back) are fresh, the page's own are not", async () => {
  const { FollowStore } = await import("../console/screen-next/store/follow-store.ts");
  const { TicketStore } = await import("../console/screen-next/store/ticket-store.ts");
  const t = make({
    "issues.list": () => [issue("T-41", "spec-approval", 1, { ticketStage: "development" })],
    "issues.show": () => detail("T-41", { gestures: { comment: true }, comments: [] }, { ticketStage: "development" }),
    "tickets.comment": () => ({}),
  } as any);
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, () => {});
  const follow = new FollowStore(ticket, t.now);
  await t.shell.refresh(); ticket.openTicket("a", "T-41"); await ticket.readDetail(true);
  const shows = () => t.calls.filter((c) => c.action === "issues.show").map((c) => c.payload.fresh === true);
  assert.deepEqual(shows(), [false]);
  await follow.comment("bonjour");
  assert.equal(shows()[1], true, "the reading before the gesture");
  assert.ok(shows().slice(1).every(Boolean));
});
