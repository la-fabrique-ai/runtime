// T-248.2: the page's one line when a gesture is written and the Pilot could not be told: it comes from the reply's `pilot-not-told` warning, it is
// a warning and never a failure of the gesture, and a Pilot told, or still being woken ("pending", no warning), shows nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { FollowStore } from "../console/screen-next/store/follow-store.ts";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { ticketPageModel } from "../console/screen-next/ticket/page-model.ts";
import { detail, issue, make } from "./console-next-fixture.ts";

const untold = { __reply: { data: null, warnings: [{ code: "pilot-not-told", message: "m" }] } };

async function setup(comment: () => unknown) {
  const t = make({
    "issues.list": () => [issue("T-41", "spec-approval", 1, { ticketStage: "development" })],
    "issues.show": () => detail("T-41", { gestures: { comment: true } }, { ticketStage: "development" }),
    "tickets.comment": comment,
  } as any);
  const notes: { text: string; tone: string }[] = [];
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, (text, tone) => notes.push({ text, tone }));
  const follow = new FollowStore(ticket, t.now);
  await t.shell.refresh(); ticket.openTicket("a", "T-41"); await ticket.readDetail(true);
  return { ticket, follow, notes };
}

test("a gesture written with the Pilot not told: the line is there, the gesture is done and is not said to have failed", async () => {
  const s = await setup(() => untold);
  assert.equal(await s.follow.comment("hello"), true);
  assert.equal(ticketPageModel(s.ticket).pilotUntold, true);
  assert.equal(s.notes.some((n) => n.tone === "warning"), false);
});

test("a Pilot told, or still being woken, shows no line; a later gesture with the Pilot told takes the line off", async () => {
  let answer: unknown = null;
  const s = await setup(() => answer);
  assert.equal(await s.follow.comment("one"), true);
  assert.equal(ticketPageModel(s.ticket).pilotUntold, false);
  answer = untold;
  await s.follow.comment("two");
  assert.equal(ticketPageModel(s.ticket).pilotUntold, true);
  answer = null;
  await s.follow.comment("three");
  assert.equal(ticketPageModel(s.ticket).pilotUntold, false);
});

test("going to the Pilot takes the line off", async () => {
  const s = await setup(() => untold);
  await s.follow.comment("hello");
  s.ticket.dismissUntold();
  assert.equal(ticketPageModel(s.ticket).pilotUntold, false);
});
