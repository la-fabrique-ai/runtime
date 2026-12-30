// T-247.3: what the page shows at the return of a write (rule 6, the bug of the slow writes; rule 3, a state machine; rule 4, an irreversible gesture).
// A result that is certain once the host said yes is shown when the write returns, without waiting for the reading; that reading runs behind and greys
// nothing; a refusal leaves the page as it was and says why. The host is a stand-in, the clock is given: no real delay.
import assert from "node:assert/strict";
import { test } from "node:test";
import { FollowStore } from "../console/screen-next/store/follow-store.ts";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { detail, issue, make, refused, written } from "./console-next-fixture.ts";

function setup(over: Record<string, (p: any) => unknown> = {}) {
  const view = () => detail("T-41", {
    gestures: { comment: true, answer: true, pause: true },
    comments: [],
    questions: [{ id: "q1", text: "Q", context: "", proposals: [], replies: [], revision: 2 }],
  }, { ticketStage: "development" });
  const notices: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let slow = false;
  const t = make({
    "issues.list": () => [issue("T-41", "spec-approval", 1, { ticketStage: "development" })],
    "issues.show": async () => { if (slow) await gate; return view(); },
    // The host says yes and the reply is the engine's quick one (`data: null`, no reading): the page has only the certain result until the reading comes.
    "tickets.comment": () => written(null, undefined),
    "tickets.pause": () => written(null, undefined),
    "questions.reply": () => written(null, undefined),
    ...over,
  } as any);
  const draws = { n: 0 };
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => { draws.n++; }, undefined, () => {}, (text) => { notices.push(text); });
  const follow = new FollowStore(ticket, t.now);
  const open = async () => { await t.shell.refresh(); ticket.openTicket("a", "T-41"); await ticket.readDetail(true); t.calls.length = 0; slow = true; };
  return { ...t, ticket, follow, open, notices, release, draws, shown: () => (ticket.detail() as any).value };
}

test("a comment is on the page when the write returns, before the reading that follows, and the button is free", async () => {
  const s = setup();
  await s.open();
  assert.equal(await s.follow.comment("bonjour"), true);
  assert.deepEqual(s.shown().mission.comments.map((c: any) => c.text), ["bonjour"], "shown without the reading, which is still under way");
  assert.equal(s.ticket.busy, null);
  assert.equal(s.ticket.detail().phase, "ready", "the page does not go back to reading while it confirms");
  s.release();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(s.shown().mission.comments, [], "the reading behind corrects what the page showed, without a notice");
  assert.equal(s.notices.filter((n) => n !== "").length, 1, "only the gesture's own line");
});

test("an answer is on the page when the write returns", async () => {
  const s = setup();
  await s.open();
  assert.equal(await s.follow.answer({ kind: "question", id: "q1", revision: 2 } as any, "Oui"), true);
  assert.equal(s.shown().mission.questions[0].answer, "Oui");
  assert.equal(s.ticket.busy, null);
});

test("a pause shows the paused ticket when the write returns", async () => {
  const s = setup();
  await s.open();
  await s.ticket.send("pause", {});
  assert.equal(s.shown().ticketState, "paused");
  assert.equal(s.shown().mission.gestures.resume, true);
  assert.equal(s.shown().mission.gestures.pause, undefined);
  assert.equal(s.ticket.busy, null);
});

test("a result the page showed is not the base of the next gesture: the next one reads the ticket", async () => {
  const s = setup();
  await s.open();
  await s.follow.comment("un");
  assert.equal(s.ticket.held("a", "T-41"), null);
});

test("a refusal of the host leaves the page as it was, says why, and shows nothing as done", async () => {
  const s = setup({ "tickets.comment": () => refused("refused", "Le fil est fermé.") });
  await s.open();
  const before = JSON.stringify(s.shown());
  assert.equal(await s.follow.comment("bonjour"), false);
  assert.equal(JSON.stringify(s.shown()), before);
  assert.ok(s.notices.some((n) => n.includes("Le fil est fermé.")));
  assert.equal(s.ticket.busy, null);
});

test("the gestures that show a certain result ask the engine quick, so it replies at the host's yes", async () => {
  const s = setup();
  await s.open();
  s.release();
  await s.follow.comment("un");
  await s.ticket.send("pause", {});
  assert.ok(s.calls.filter((c: any) => c.action === "tickets.comment" || c.action === "tickets.pause").every((c: any) => c.payload.quick === true));
});

test("a double click on a comment sends once", async () => {
  const s = setup();
  await s.open();
  const [a, b] = await Promise.all([s.follow.comment("un"), s.follow.comment("un")]);
  assert.deepEqual([a, b].sort(), [false, true]);
  assert.equal(s.count("tickets.comment"), 1);
});
