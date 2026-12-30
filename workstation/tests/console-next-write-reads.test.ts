// T-247.2: the reads around a write gesture of the new console (rule 3, a state machine; rule 4, an irreversible gesture; rule 6, the bug of the slow writes).
// A write reads the ticket at most once before (the held reading when it is fresh) and once after (the engine's, taken from the reply); the two-step gesture
// reads between its writes only what the second needs; a priority does not wait for the lists; a refusal shows nothing as done; a double click sends once.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ChainStore } from "../console/screen-next/store/chain-store.ts";
import { FollowStore } from "../console/screen-next/store/follow-store.ts";
import { FRESH_MS, TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { detail, issue, make, refused, written } from "./console-next-fixture.ts";

/** The host as the page sees it, changed by the writes; `view()` is the ticket read, as `issues.show` gives it. */
function setup(over: Record<string, (p: any) => unknown> = {}) {
  const host = { spec: 3 as number | undefined, split: undefined as number | undefined, launch: false, comments: [] as { text: string }[], paused: false, priority: 1, answer: undefined as string | undefined };
  const view = () => detail("T-41", {
    gestures: { comment: true, answer: true, ...(host.spec === undefined ? {} : { approve: { spec: host.spec } }), ...(host.split === undefined ? {} : { approve: { split: host.split } }), ...(host.launch ? { launch: true } : {}) },
    comments: host.comments,
    questions: [{ id: "q1", text: "Q", context: "", proposals: [], replies: [], revision: 2, ...(host.answer === undefined ? {} : { answer: host.answer }) }],
  }, { ticketStage: "development", priority: host.priority });
  const t = make({
    "issues.list": () => [issue("T-41", "spec-approval", 1, { ticketStage: "development", priority: host.priority })], "issues.show": view,
    "tickets.comment": (p: any) => { host.comments.push({ text: p.text }); return written({}, view()); },
    "questions.reply": (p: any) => { host.answer = p.text; return written({}, view()); },
    "spec.validate": () => { host.spec = undefined; host.split = 2; return written({}, view()); },
    "plan.launch": () => { host.split = undefined; host.launch = true; return written({}, view()); },
    "plan.start": () => { host.launch = false; return written({}, view()); },
    "tickets.priority": (p: any) => { host.priority = p.priority; return null; },
    ...over,
  } as any);
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, () => {});
  const follow = new FollowStore(ticket, t.now);
  const chain = new ChainStore(ticket, follow);
  const open = async () => { await t.shell.refresh(); ticket.openTicket("a", "T-41"); await ticket.readDetail(true); t.calls.length = 0; };
  const shows = () => t.count("issues.show");
  /** What the page asks of the host for the ticket: the lists read behind a write are not counted. */
  const asked = () => t.calls.map((c) => c.action).filter((a) => a !== "projects.list" && a !== "issues.list");
  return { ...t, ticket, follow, chain, host, open, shows, asked, shown: () => (ticket.detail() as any).value };
}

test("a comment on a fresh reading reads nothing before and nothing after: the reply's reading is the page's", async () => {
  const s = setup();
  await s.open();
  assert.equal(await s.follow.comment("bonjour"), true);
  assert.equal(s.shows(), 0);
  assert.equal(s.count("tickets.comment"), 1);
  assert.deepEqual(s.shown().mission.comments.map((c: any) => c.text), ["bonjour"]);
});

test("a reading older than the fresh delay is read once before the gesture, and none after it", async () => {
  const s = setup();
  await s.open();
  s.advance(FRESH_MS + 1);
  await s.follow.comment("bonjour");
  assert.equal(s.shows(), 1);
  assert.equal(s.calls.filter((c) => c.action === "issues.show" || c.action === "tickets.comment").map((c) => c.action).join(), "issues.show,tickets.comment");
});

test("a reading started before the ticket's last write ended is not fresh", async () => {
  const s = setup();
  await s.open();
  await s.follow.comment("un");
  assert.equal(s.shows(), 0);
  // A reading of the page that began before the write ended says nothing of what the write did.
  const slow = s.ticket.readDetail(true);
  await slow;
  const before = s.shows();
  await s.follow.comment("deux");
  assert.equal(s.shows(), before, "the page's reading, started after the last write ended, is fresh");
});

test("an answer to a question: one write, no read before, none after", async () => {
  const s = setup();
  await s.open();
  const q = { kind: "question", id: "q1", revision: 2 } as any;
  assert.equal(await s.follow.answer(q, "Oui"), true);
  assert.equal(s.shows(), 0);
  assert.equal(s.count("questions.reply"), 1);
  assert.equal(s.shown().mission.questions[0].answer, "Oui");
});

test("approving the spec: at most one reading before, none after, and the page shows what the engine read", async () => {
  const s = setup();
  await s.open();
  s.advance(FRESH_MS + 1);
  assert.equal(await s.follow.approve("spec", 3), true);
  assert.equal(s.shows(), 1);
  assert.equal(s.shown().mission.gestures.approve.split, 2);
});

test("an old version is refused by the host and nothing is shown as approved", async () => {
  const s = setup({ "spec.validate": () => refused("stale", "Une version plus récente existe.") });
  await s.open();
  assert.equal(await s.follow.approve("spec", 3), false);
  assert.equal(s.shown().mission.gestures.approve.spec, 3, "the page still offers the spec: nothing approved");
  assert.equal(s.shown().mission.gestures.approve.split, undefined);
});

test("a second click while the first is under way sends once", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const s = setup({ "tickets.comment": async () => { await gate; return written({}, detail("T-41")); } });
  await s.open();
  const first = s.follow.comment("un");
  const second = await s.follow.comment("un");
  release();
  await first;
  assert.equal(second, false);
  assert.equal(s.count("tickets.comment"), 1);
});

test("the two-step gesture reads nothing between its writes: the first reply says the start is offered", async () => {
  const s = setup();
  s.host.spec = undefined; s.host.split = 2;
  await s.open();
  await s.chain.approveAndStart(2);
  assert.deepEqual(s.asked(), ["plan.launch", "plan.start"]);
  assert.equal(s.ticket.busy, null);
});

test("the two-step gesture on a held reading older than the fresh delay reads once, before the first write only", async () => {
  const s = setup();
  s.host.spec = undefined; s.host.split = 2;
  await s.open();
  s.advance(FRESH_MS + 1);
  await s.chain.approveAndStart(2);
  assert.deepEqual(s.asked(), ["issues.show", "plan.launch", "plan.start"]);
});

test("a priority does not wait for the lists: the line changes when the host said yes, the button is free, the lists are read behind", async () => {
  let release!: () => void;
  const slow = new Promise<void>((r) => { release = r; });
  let lists = 0;
  const s = setup({ "issues.list": async () => { if (lists++ > 0) await slow; return [issue("T-41", "spec-approval", 1, { ticketStage: "development", priority: s.host.priority })]; } });
  await s.open();
  await s.ticket.setPriority(3);
  assert.equal(s.ticket.busy, null, "the button is free while the list of the slow host is still read");
  assert.equal(s.ticket.summary()!.priority, 3);
  assert.equal(s.count("tickets.priority"), 1);
  release();
  await new Promise((r) => setImmediate(r));
  assert.equal(s.ticket.summary()!.priority, 3, "and the lists confirm it");
});

test("a priority the host refuses changes no line", async () => {
  const s = setup({ "tickets.priority": () => refused("refused", "Non.") });
  await s.open();
  await s.ticket.setPriority(4);
  assert.equal(s.ticket.summary()!.priority, 1);
  assert.equal(s.ticket.busy, null);
});
